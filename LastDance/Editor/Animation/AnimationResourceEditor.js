/**
 * AnimationResourceEditor：原地动画与 Root Motion 资源编辑器。
 *
 * 继承自 `ResourceEditor`：
 * - 进入时原场景节点自动隐藏，本类在原节点同位置创建临时 `GPUAnimInstance` 与 `Lines3D` 轨迹预览；
 * - 支持编辑单动画 `extras.rootMotion`（enabled / mode / rootBone / useGravity），修改后实时重烘焙预览；
 * - 支持原地播放 vs Root Motion 驱动位移预览，并通过 `glb-codec.js` 无损回写 `.glb`；
 * - 退出时彻底销毁临时预览体与轨迹线，恢复原场景节点可见性，零场景污染。
 */

import { ResourceEditor } from '../Core/ResourceEditor.js';
import { FileIO } from '../Core/FileIO.js';
import { INVALID_ID } from '../../src/scene/LevelPageAllocator.js';
import { Lines3D } from '../../src/scene/Lines3D.js';
import { Quat } from '../../src/math/Math.js';
import { getAnimSidecarPath, normalizeSyncMarkers } from '../../src/resource/AnimationResourceStore.js';
import { detectFootSyncMarkers } from './FootSyncDetector.js';
import {
  renderAnimLeftPanel,
  renderAnimRightPanel,
  renderAnimBottomTimeline,
} from './AnimationPanels.js';

function rotateVec3ByQuat(out, q, vx, vy, vz) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

export const MODEL_SIDECAR_SUFFIX = '.model.json';

export const DEFAULT_SPRING_BONE_CONFIG = Object.freeze({
  enabled: true,
  weight: 1.0,
  stiffness: 0.35,
  drag: 0.25,
  gravityScale: 1.0,
  windScale: 0.5,
  maxAngleDeg: 60,
  tailEndOffset: 0.15,
  radius: 0.05,
});

export function getModelSidecarPath(glbPath) {
  if (!glbPath || typeof glbPath !== 'string') return '';
  if (/\.(glb|gltf)$/i.test(glbPath)) {
    return glbPath.replace(/\.(glb|gltf)$/i, MODEL_SIDECAR_SUFFIX);
  }
  return `${glbPath}${MODEL_SIDECAR_SUFFIX}`;
}

export function normalizeSpringBoneConfig(raw = {}) {
  const clamp = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    enabled: raw.enabled !== false,
    weight: clamp(raw.weight, 0, 1, DEFAULT_SPRING_BONE_CONFIG.weight),
    stiffness: clamp(raw.stiffness, 0, 1, DEFAULT_SPRING_BONE_CONFIG.stiffness),
    drag: clamp(raw.drag, 0, 1, DEFAULT_SPRING_BONE_CONFIG.drag),
    gravityScale: clamp(raw.gravityScale, -5, 5, DEFAULT_SPRING_BONE_CONFIG.gravityScale),
    windScale: clamp(raw.windScale, 0, 5, DEFAULT_SPRING_BONE_CONFIG.windScale),
    maxAngleDeg: clamp(raw.maxAngleDeg, 0, 180, DEFAULT_SPRING_BONE_CONFIG.maxAngleDeg),
    tailEndOffset: clamp(raw.tailEndOffset, 0, 2, DEFAULT_SPRING_BONE_CONFIG.tailEndOffset),
    radius: clamp(raw.radius, 0, 1, DEFAULT_SPRING_BONE_CONFIG.radius),
  };
}

export class AnimationResourceEditor extends ResourceEditor {
  constructor(app) {
    super(app, { id: 'animation', title: 'Model Editor' });
    this.glbAsset = null;
    this.previewAnim = null;
    this.trajectoryLines = null;

    this.allClipNames = [];
    this.searchQuery = '';
    this.selectedClipName = null;
    this.currentGlbAnim = null;
    this.leftTab = 'clips';
    this.boneSearchQuery = '';
    this.selectedBoneIndex = null;
    this.collapsedBones = new Set();
    /** @type {Map<number, object>} boneIndex -> normalized spring bone chain config */
    this.springBoneChains = new Map();
    this._springDirty = false;
    this.meshSearchQuery = '';
    this.selectedSubMeshKey = null;
    this._previewStaticNodeId = INVALID_ID;
    this._showAnimTabs = true;

    this.applyRootMotionPreview = true;
    this.showTrajectory = true;
    this.loop = true;
    this.speed = 1.0;

    // 临时预览对象实时变换（不影响原场景节点）
    this.previewPos = new Float32Array(3);
    this.previewYaw = 0;
    this._anchorYaw = 0;
    this._tmpVel = new Float32Array(3);
    this._tmpQuat = new Float32Array(4);
    this._tmpVec = new Float32Array(3);

    /** @type {Map<string, Map<string, { rootMotion?: object, syncMarkers?: Array<{at: number, name: string}> }>>} */
    this.modifiedBySource = new Map();
    this._leftListView = null;
    this._timelineControls = null;
  }

  hasAnimationTabs() {
    return Boolean(this._showAnimTabs);
  }

  async onEnter(context, anchor) {
    const obj = context.targetObject;
    this.glbAsset = context.glbAsset || obj?.glbAsset || null;
    const hasMeshes = Boolean(this.glbAsset?.meshes?.length > 0);
    const hasSkeleton = Boolean(this.glbAsset?.skeletons?.length > 0);
    if (!this.glbAsset || (!hasSkeleton && !hasMeshes)) {
      this.app.setStatus('Selected object has no model or animation asset');
      await this.app.closeResourceEditor();
      return;
    }

    this.allClipNames = this.glbAsset.allAnimationNames?.length > 0
      ? [...this.glbAsset.allAnimationNames]
      : (this.glbAsset.animations || []).map((a, i) => a?.name || `anim_${i}`);
    const hasAnim = context.hasAnimation !== undefined
      ? (Boolean(context.hasAnimation) && hasSkeleton)
      : hasSkeleton;
    this._showAnimTabs = hasAnim;
    this.leftTab = hasAnim ? 'clips' : 'mesh';

    this.searchQuery = '';
    this.boneSearchQuery = '';
    this.selectedBoneIndex = null;
    this.collapsedBones.clear();
    this.springBoneChains.clear();
    this._springDirty = false;
    this.meshSearchQuery = '';
    this.selectedSubMeshKey = null;
    this.modifiedBySource.clear();
    await this._loadModelSidecar();

    // 记录锚点初始位置与偏航角
    this.previewPos.set(anchor.pos);
    const q = anchor.rot;
    this._anchorYaw = Math.atan2(2 * (q[3] * q[1] + q[0] * q[2]), 1 - 2 * (q[1] * q[1] + q[2] * q[2]));
    this.previewYaw = this._anchorYaw;

    if (hasSkeleton) {
      // 在原节点同位置创建独立临时预览 GPUAnimInstance
      this.previewAnim = this.scene.animations.instantiateGLB(this.glbAsset, {
        pos: [...anchor.pos],
        rot: [...anchor.rot],
        scale: [...anchor.scale],
        animIndex: 0,
        loop: this.loop,
        speed: this.speed,
        castShadow: true,
        fallbackMaterial: this.app.sceneWorkspace?.defaultMat || null,
      });
      this._syncPreviewSpringBones();

      // Root Motion 3D 轨迹线（Lines3D）
      this.trajectoryLines = await new Lines3D(this.app.gpu, {
        label: 'AnimEditor_RootMotionTrajectory',
        depthTest: false,
      }).init();
      this.scene.addForwardRenderable(this.trajectoryLines);
    } else if (hasMeshes) {
      // 纯静态 GLB 模型：创建临时 Mesh 预览节点以支持 Model Editor Mesh 视图
      const fallbackMat = this.app.sceneWorkspace?.defaultMat || null;
      const validMeshes = this.glbAsset.meshes.filter((m) => m && (m.mesh || m.primitives?.length > 0));
      if (validMeshes.length === 1 && validMeshes[0].mesh) {
        const mDef = validMeshes[0];
        const mats = (mDef.materials?.length ? mDef.materials : (mDef.primitives || []).map((p) => p.material))
          .map((m) => m || fallbackMat)
          .filter(Boolean);
        this._previewStaticNodeId = this.scene.createMeshNode({
          mesh: mDef.mesh,
          materials: mats,
          pos: [...anchor.pos],
          rot: [...anchor.rot],
          scale: [...anchor.scale],
          castShadow: true,
        });
      } else if (validMeshes.length > 1) {
        const rootId = this.scene.createNode({
          pos: [...anchor.pos],
          rot: [...anchor.rot],
          scale: [...anchor.scale],
        });
        for (const mDef of validMeshes) {
          if (mDef.mesh) {
            const mats = (mDef.materials?.length ? mDef.materials : (mDef.primitives || []).map((p) => p.material))
              .map((m) => m || fallbackMat)
              .filter(Boolean);
            this.scene.createMeshNode({ mesh: mDef.mesh, materials: mats, parentId: rootId, castShadow: true });
          }
        }
        this._previewStaticNodeId = rootId;
      }
    }

    // 聚焦相机到临时预览体
    this.app.cameraCtrl.focusOn([anchor.pos[0], anchor.pos[1] + 0.9, anchor.pos[2]], 5.5);

    if (hasAnim) {
      const initialClip = obj?.animInst?.currentClip?.label
        || this.allClipNames.find((n) => n.startsWith('Move_'))
        || this.allClipNames[0]
        || null;
      if (initialClip) {
        await this.selectClip(initialClip);
      } else {
        this.refreshUI();
      }
    } else {
      this.refreshUI();
    }

    this.app.setStatus(`Editing Model: ${obj?.name || this.glbAsset.path}`);
  }

  async _loadModelSidecar() {
    const sourcePath = this.targetObject?.vfsPath || this.glbAsset?.path || null;
    const vfs = this.app.resources?.vfs;
    if (!sourcePath || !vfs?.existsAsync) return;
    const sidecarPath = getModelSidecarPath(sourcePath);
    if (!sidecarPath || !await vfs.existsAsync(sidecarPath)) return;
    try {
      const text = await vfs.readText(sidecarPath);
      const doc = JSON.parse(text);
      const skel = this.glbAsset?.skeletons?.[0];
      if (!skel || !Array.isArray(doc?.springBoneChains)) return;
      for (const entry of doc.springBoneChains) {
        if (!entry || typeof entry !== 'object') continue;
        let idx = -1;
        if (typeof entry.boneName === 'string' && skel.jointNameMap?.has(entry.boneName)) {
          idx = skel.jointNameMap.get(entry.boneName);
        } else if (Number.isInteger(entry.boneIndex) && entry.boneIndex >= 0 && entry.boneIndex < skel.boneCount) {
          idx = entry.boneIndex;
        }
        if (idx >= 0) {
          this.springBoneChains.set(idx, normalizeSpringBoneConfig({ ...entry, enabled: true }));
        }
      }
    } catch (err) {
      console.warn(`[ModelEditor] Failed to load sidecar "${sidecarPath}":`, err);
    }
  }

  getSpringBoneChain(boneIndex) {
    if (boneIndex == null) return null;
    return this.springBoneChains.get(boneIndex) || null;
  }

  setSpringBoneChain(boneIndex, nextCfg, { refreshRight = false } = {}) {
    if (!Number.isInteger(boneIndex) || boneIndex < 0) return;
    if (!nextCfg || nextCfg.enabled === false) {
      if (!this.springBoneChains.delete(boneIndex)) return;
    } else {
      this.springBoneChains.set(boneIndex, normalizeSpringBoneConfig({ ...nextCfg, enabled: true }));
    }
    this._springDirty = true;
    this.dirty = true;
    this._syncPreviewSpringBones();
    this._leftListView?.refreshVisible?.();
    if (refreshRight) {
      renderAnimRightPanel(this.app.dom.rightPanelEl, this);
    }
    this.app._updateHeaderUI();
  }

  _buildRuntimeSpringChains() {
    const skel = this.glbAsset?.skeletons?.[0];
    return Array.from(this.springBoneChains.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([boneIndex, cfg]) => ({
        boneIndex,
        boneName: skel?.jointNames?.[boneIndex] || `Bone_${boneIndex}`,
        weight: cfg.weight,
        stiffness: cfg.stiffness,
        drag: cfg.drag,
        gravityScale: cfg.gravityScale,
        windScale: cfg.windScale,
        maxAngleDeg: cfg.maxAngleDeg,
        tailEndOffset: cfg.tailEndOffset,
        radius: cfg.radius,
      }));
  }

  _syncPreviewSpringBones() {
    if (!this.previewAnim?.setSpringBoneChains) return;
    this.previewAnim.setSpringBoneChains(this._buildRuntimeSpringChains());
  }

  getBoneSpringRole(boneIndex) {
    if (this.springBoneChains.size === 0 || !Number.isInteger(boneIndex)) return null;
    if (this.springBoneChains.has(boneIndex)) return 'root';
    const skel = this.glbAsset?.skeletons?.[0];
    const parents = skel?.parentIndices;
    if (!parents) return null;
    const boneCount = skel.boneCount ?? parents.length;
    const visited = new Set([boneIndex]);
    let p = parents[boneIndex];
    while (p != null && p >= 0 && p !== 0xFFFFFFFF && p < boneCount && !visited.has(p)) {
      if (this.springBoneChains.has(p)) return 'member';
      visited.add(p);
      p = parents[p];
    }
    return null;
  }

  getSpringChainDescendantIndices(boneIndex) {
    const skel = this.glbAsset?.skeletons?.[0];
    const parents = skel?.parentIndices;
    const boneCount = skel?.boneCount ?? parents?.length ?? 0;
    if (!parents || !Number.isInteger(boneIndex) || boneIndex < 0 || boneIndex >= boneCount) {
      return [];
    }
    const children = new Map();
    for (let i = 0; i < boneCount; i++) {
      const p = parents[i];
      if (p == null || p < 0 || p === 0xFFFFFFFF || p >= boneCount || p === i) continue;
      let list = children.get(p);
      if (!list) {
        list = [];
        children.set(p, list);
      }
      list.push(i);
    }
    const out = [];
    const visited = new Set();
    const stack = [boneIndex];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (visited.has(cur)) continue;
      visited.add(cur);
      out.push(cur);
      const list = children.get(cur);
      if (list) {
        for (let k = list.length - 1; k >= 0; k--) {
          stack.push(list[k]);
        }
      }
    }
    return out;
  }

  selectBone(boneIndex) {
    this.selectedBoneIndex = boneIndex;
    this._leftListView?.refreshVisible?.();
    renderAnimRightPanel(this.app.dom.rightPanelEl, this);
  }

  selectSubMesh(subMeshKey) {
    this.selectedSubMeshKey = subMeshKey;
    this._leftListView?.refreshVisible?.();
    renderAnimRightPanel(this.app.dom.rightPanelEl, this);
  }

  setLeftTab(tab) {
    let next = (tab === 'skeleton' || tab === 'mesh') ? tab : 'clips';
    if (!this._showAnimTabs && (next === 'clips' || next === 'skeleton')) {
      next = 'mesh';
    }
    this.leftTab = next;
    renderAnimRightPanel(this.app.dom.rightPanelEl, this);
  }

  getPendingSaveFiles() {
    const files = [];
    const seen = new Set();
    const pushUnique = (path) => {
      if (path && !seen.has(path)) {
        seen.add(path);
        files.push(path);
      }
    };
    for (const sourcePath of this.modifiedBySource.keys()) {
      const p = sourcePath === '__local__'
        ? getAnimSidecarPath(this.targetObject?.name || 'edited.glb')
        : getAnimSidecarPath(sourcePath);
      pushUnique(p);
    }
    if (this._springDirty) {
      const sourcePath = this.targetObject?.vfsPath || this.glbAsset?.path || null;
      const p = sourcePath
        ? getModelSidecarPath(sourcePath)
        : getModelSidecarPath(this.targetObject?.name || 'edited.glb');
      pushUnique(p);
    }
    return files;
  }

  resetPreviewTransform() {
    this.previewPos.set(this.anchorTransform.pos);
    this.previewYaw = this._anchorYaw;
    if (this.previewAnim) {
      this.scene.setLocalTransform(this.previewAnim.rootNodeId, {
        pos: [this.previewPos[0], this.previewPos[1], this.previewPos[2]],
        rot: Quat.fromEulerXYZ(this._tmpQuat, 0, this.previewYaw, 0),
      });
    }
  }

  _findRawGlbAnim(clipName) {
    if (!this.glbAsset || !clipName) return null;
    const idx = this.glbAsset.animationNameMap?.get(clipName);
    if (idx !== undefined) return this.glbAsset.animations[idx] || null;
    return this.glbAsset.animations?.find((a) => a?.name === clipName) || null;
  }

  getCurrentRootMotionConfig() {
    const raw = this.currentGlbAnim?.extras?.rootMotion || null;
    const skel = this.glbAsset?.skeletons?.[0];
    const defaultBone = skel?.jointNames?.[0] || 0;
    const enabled = Boolean(
      raw && raw.enabled !== false && raw.usage !== 'OFF' && (raw.mode ? raw.mode !== 'NONE' : Boolean(raw.enabled))
    );
    return {
      enabled,
      mode: raw?.mode && raw.mode !== 'NONE' ? raw.mode : 'FULL_3D',
      rootBone: raw?.rootBone ?? defaultBone,
      useGravity: raw?.useGravity !== undefined ? Boolean(raw.useGravity) : true,
      bakeRootRotToChildren: Boolean(raw?.bakeRootRotToChildren),
    };
  }

  async selectClip(clipName) {
    if (!this.previewAnim || !clipName) return;
    this.selectedClipName = clipName;
    this.resetPreviewTransform();

    // 异步确保动作已加载并烘焙（按其 extras.rootMotion 自动解析）
    await this.previewAnim.setClipAsync(clipName, {
      time: 0,
      loop: this.loop,
      speed: this.speed,
      rootMotionMode: null,
      rootBone: null,
    });
    this.currentGlbAnim = this._findRawGlbAnim(clipName);
    this._rebuildTrajectoryLines();
    this.refreshUI();
  }

  /**
   * 修改当前动作的 Root Motion 配置：立即写入内存 `glbAnim.extras.rootMotion`、重烘焙 GPU Clip 并刷新轨迹线。
   */
  applyRootMotionConfig(nextCfg) {
    if (!this.currentGlbAnim || !this.previewAnim || !this.selectedClipName) return;

    const enabled = Boolean(nextCfg.enabled);
    const normalized = {
      enabled,
      mode: enabled ? (nextCfg.mode && nextCfg.mode !== 'NONE' ? nextCfg.mode : 'FULL_3D') : 'NONE',
      rootBone: nextCfg.rootBone ?? 0,
      useGravity: nextCfg.useGravity !== undefined ? Boolean(nextCfg.useGravity) : true,
      ...(nextCfg.bakeRootRotToChildren ? { bakeRootRotToChildren: true } : {}),
    };

    const prevExtras = (this.currentGlbAnim.extras && typeof this.currentGlbAnim.extras === 'object')
      ? this.currentGlbAnim.extras
      : {};
    this.currentGlbAnim.extras = { ...prevExtras, rootMotion: normalized };

    // 记录待保存的源文件路径
    this._recordClipPatch(this.selectedClipName, { rootMotion: normalized });

    // 立即按新配置重烘焙（不保留旧时间位以清晰看到 frame0 起点）
    const curTime = this.previewAnim.clipATime || 0;
    this.previewAnim.setClip(this.selectedClipName, {
      time: curTime,
      loop: this.loop,
      speed: this.speed,
      rootMotionMode: normalized.enabled ? normalized.mode : 'NONE',
      rootBone: normalized.rootBone,
    });

    this.resetPreviewTransform();
    this._rebuildTrajectoryLines();
    this.refreshUI();
    this.app._updateHeaderUI();
  }

  _recordClipPatch(clipName, patch) {
    if (!this.currentGlbAnim || !clipName) return;
    const sourcePath = this.currentGlbAnim._sourcePath
      || this.targetObject?.vfsPath
      || '__local__';
    if (!this.modifiedBySource.has(sourcePath)) {
      this.modifiedBySource.set(sourcePath, new Map());
    }
    const map = this.modifiedBySource.get(sourcePath);
    const prev = map.get(clipName) || {};
    map.set(clipName, { ...prev, ...patch });
    this.dirty = true;
  }

  getCurrentSyncMarkers() {
    const raw = this.currentGlbAnim?.extras?.syncMarkers ?? this.previewAnim?.currentClip?.syncMarkers ?? null;
    return normalizeSyncMarkers(raw) || [];
  }

  applySyncMarkers(nextMarkers) {
    if (!this.currentGlbAnim || !this.selectedClipName) return;
    const normalized = normalizeSyncMarkers(nextMarkers) || [];
    const prevExtras = (this.currentGlbAnim.extras && typeof this.currentGlbAnim.extras === 'object')
      ? this.currentGlbAnim.extras
      : {};
    this.currentGlbAnim.extras = { ...prevExtras, syncMarkers: normalized };
    if (this.previewAnim?.currentClip) {
      this.previewAnim.currentClip.syncMarkers = normalized.length > 0 ? normalized : null;
    }
    this._recordClipPatch(this.selectedClipName, { syncMarkers: normalized });
    this.refreshUI();
    this.app._updateHeaderUI();
  }

  addSyncMarkerAtCurrentTime(name) {
    if (!this.previewAnim?.currentClip || !name) return;
    const dur = this.previewAnim.currentClip.duration || 0;
    if (!(dur > 1e-5)) return;
    const raw = this.previewAnim.clipATime / dur;
    const norm = raw - Math.floor(raw);
    const list = [...this.getCurrentSyncMarkers(), { at: Number(norm.toFixed(4)), name }];
    this.applySyncMarkers(list);
  }

  removeSyncMarker(index) {
    const list = this.getCurrentSyncMarkers().filter((_, i) => i !== index);
    this.applySyncMarkers(list);
  }

  autoDetectFootSyncMarkers() {
    const skel = this.glbAsset?.skeletons?.[0];
    if (!skel || !this.currentGlbAnim) return;
    const detected = detectFootSyncMarkers(skel, this.currentGlbAnim, {
      sourceNodes: this.currentGlbAnim._sourceNodes ?? null,
    });
    if (detected.length === 0) {
      this.app.setStatus('Auto-detect: could not find left/right foot bones');
      return;
    }
    this.applySyncMarkers(detected);
    this.app.setStatus(`Detected sync markers: ${detected.map((m) => `${m.name}@${m.at}`).join(', ')}`);
  }

  seekToNormalizedTime(norm) {
    if (!this.previewAnim?.currentClip) return;
    const dur = this.previewAnim.currentClip.duration || 0;
    if (!(dur > 1e-5)) return;
    this.previewAnim.playing = false;
    this.previewAnim.clipATime = Math.max(0, Math.min(dur, norm * dur));
    this._timelineControls?.syncTime(this.previewAnim);
  }

  _rebuildTrajectoryLines() {
    if (!this.trajectoryLines) return;
    this.trajectoryLines.clear();

    const track = this.previewAnim?.currentClip?.rootMotionTrack;
    if (!this.showTrajectory || !track || track.frameCount < 2) {
      this.trajectoryLines.visible = false;
      return;
    }

    this.trajectoryLines.visible = true;
    const anchor = this.anchorTransform;
    const sx = anchor.scale[0], sy = anchor.scale[1], sz = anchor.scale[2];
    const pArr = track.pos;
    const prevW = [0, 0, 0];
    const currW = [0, 0, 0];

    for (let f = 0; f < track.frameCount; f++) {
      rotateVec3ByQuat(this._tmpVec, anchor.rot, pArr[f * 3] * sx, pArr[f * 3 + 1] * sy, pArr[f * 3 + 2] * sz);
      currW[0] = anchor.pos[0] + this._tmpVec[0];
      currW[1] = anchor.pos[1] + this._tmpVec[1] + 0.03;
      currW[2] = anchor.pos[2] + this._tmpVec[2];

      if (f > 0) {
        const t = f / (track.frameCount - 1);
        this.trajectoryLines.addLine(prevW, currW, [0.15 + 0.85 * t, 0.95 - 0.35 * t, 0.35]);
      }
      prevW[0] = currW[0]; prevW[1] = currW[1]; prevW[2] = currW[2];
    }

    // 起点与终点竖直标杆
    this.trajectoryLines.addLine(
      [anchor.pos[0], anchor.pos[1], anchor.pos[2]],
      [anchor.pos[0], anchor.pos[1] + 0.35, anchor.pos[2]],
      [0.2, 1.0, 0.4]
    );
    this.trajectoryLines.addLine(
      [currW[0], currW[1] - 0.03, currW[2]],
      [currW[0], currW[1] + 0.35, currW[2]],
      [1.0, 0.45, 0.2]
    );
    this.trajectoryLines.upload();
  }

  onUpdate(dt) {
    if (!this.previewAnim) return;

    this.previewAnim.advance(dt);
    const rm = this.previewAnim.getRootMotionDelta();

    if (this.applyRootMotionPreview && rm.active && this.previewAnim.computeRootMotionVelocity(this._tmpVel)) {
      this.previewPos[0] += this._tmpVel[0] * dt;
      this.previewPos[1] += this._tmpVel[1] * dt;
      this.previewPos[2] += this._tmpVel[2] * dt;
      this.previewYaw += rm.yaw;

      // 离锚点过远（例如循环跑很远）自动回锚点，方便持续观察
      const dx = this.previewPos[0] - this.anchorTransform.pos[0];
      const dz = this.previewPos[2] - this.anchorTransform.pos[2];
      if (dx * dx + dz * dz > 144) {
        this.resetPreviewTransform();
      } else {
        this.scene.setLocalTransform(this.previewAnim.rootNodeId, {
          pos: [this.previewPos[0], this.previewPos[1], this.previewPos[2]],
          rot: Quat.fromEulerXYZ(this._tmpQuat, 0, this.previewYaw, 0),
        });
      }
    }

    this._timelineControls?.syncTime(this.previewAnim);
  }

  /**
   * 将本轮修改过的所有动画 / 模型配置写入对应 `.glb` 同目录的纯文本 `*.anim.json` / `*.model.json` sidecar 文件
   * （避免重写大体积二进制 `.glb`，方便 Git Diff、AI 直接读写与美术重导保留配置）。
   */
  async save({ overwriteVfs = true } = {}) {
    if (this.modifiedBySource.size === 0 && !this._springDirty) {
      this.app.setStatus('No unsaved Model / Animation changes');
      return;
    }

    let savedFiles = 0;
    let savedAnimFiles = 0;
    for (const [sourcePath, clipPatchMap] of this.modifiedBySource.entries()) {
      const isLocal = sourcePath === '__local__';
      const sidecarPath = isLocal ? null : getAnimSidecarPath(sourcePath);

      let doc = { version: 1, type: 'anim', clips: {} };
      if (sidecarPath && await this.app.resources.vfs.existsAsync(sidecarPath)) {
        try {
          const prevText = await this.app.resources.vfs.readText(sidecarPath);
          const parsed = JSON.parse(prevText);
          if (parsed && typeof parsed === 'object') {
            doc = {
              version: parsed.version || 1,
              type: 'anim',
              clips: (parsed.clips && typeof parsed.clips === 'object') ? { ...parsed.clips } : {},
            };
          }
        } catch {
          // ignore malformed existing sidecar
        }
      }

      let patchedCount = 0;
      for (const [clipName, clipPatch] of clipPatchMap.entries()) {
        const prevClip = (doc.clips[clipName] && typeof doc.clips[clipName] === 'object')
          ? { ...doc.clips[clipName] }
          : {};
        if (clipPatch.rootMotion) {
          const rmCfg = clipPatch.rootMotion;
          prevClip.rootMotion = {
            enabled: Boolean(rmCfg.enabled),
            mode: rmCfg.enabled ? (rmCfg.mode && rmCfg.mode !== 'NONE' ? rmCfg.mode : 'FULL_3D') : 'NONE',
            rootBone: rmCfg.rootBone ?? 0,
            useGravity: rmCfg.useGravity !== undefined ? Boolean(rmCfg.useGravity) : true,
            ...(rmCfg.bakeRootRotToChildren ? { bakeRootRotToChildren: true } : {}),
          };
        }
        if (clipPatch.syncMarkers !== undefined) {
          if (Array.isArray(clipPatch.syncMarkers) && clipPatch.syncMarkers.length > 0) {
            prevClip.syncMarkers = clipPatch.syncMarkers;
          } else {
            delete prevClip.syncMarkers;
          }
        }
        doc.clips[clipName] = prevClip;
        patchedCount++;
      }

      const defaultName = isLocal
        ? getAnimSidecarPath(this.targetObject?.name || 'edited.glb')
        : sidecarPath.split('/').pop();

      const res = await FileIO.saveTextFile(`${JSON.stringify(doc, null, 2)}\n`, {
        defaultName,
        vfsLogicalPath: sidecarPath,
        overwriteVfs,
      });

      if (res.saved) {
        savedFiles++;
        savedAnimFiles++;
        this.app.setStatus(`Saved ${patchedCount} clip(s) -> ${res.path}`);
      }
    }

    let savedModel = false;
    if (this._springDirty) {
      const sourcePath = this.targetObject?.vfsPath || this.glbAsset?.path || null;
      const isLocal = !sourcePath;
      const sidecarPath = isLocal ? null : getModelSidecarPath(sourcePath);
      const skel = this.glbAsset?.skeletons?.[0];
      const springBoneChains = Array.from(this.springBoneChains.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([boneIndex, cfg]) => ({
          boneIndex,
          boneName: skel?.jointNames?.[boneIndex] || `Bone_${boneIndex}`,
          weight: cfg.weight,
          stiffness: cfg.stiffness,
          drag: cfg.drag,
          gravityScale: cfg.gravityScale,
          windScale: cfg.windScale,
          maxAngleDeg: cfg.maxAngleDeg,
          tailEndOffset: cfg.tailEndOffset,
          radius: cfg.radius,
        }));
      const modelDoc = {
        version: 1,
        type: 'model',
        springBoneChains,
      };
      const defaultName = isLocal
        ? getModelSidecarPath(this.targetObject?.name || 'edited.glb')
        : sidecarPath.split('/').pop();
      const res = await FileIO.saveTextFile(`${JSON.stringify(modelDoc, null, 2)}\n`, {
        defaultName,
        vfsLogicalPath: sidecarPath,
        overwriteVfs,
      });
      if (res.saved) {
        savedFiles++;
        savedModel = true;
        this._springDirty = false;
        if (this.glbAsset) {
          this.glbAsset.modelConfig = modelDoc;
        }
        // 同步刷新原场景实例的 SpringBone（无需重载场景）
        const tgt = this.targetObject;
        if (tgt?.animInst?.glbAsset === this.glbAsset) {
          tgt.animInst.setSpringBoneChains?.(springBoneChains);
        }
        if (Array.isArray(tgt?.prefabChildAnims)) {
          for (const a of tgt.prefabChildAnims) {
            if (a?.glbAsset === this.glbAsset) {
              a.setSpringBoneChains?.(springBoneChains);
            }
          }
        }
        this.app.setStatus(`Saved ${springBoneChains.length} spring chain(s) -> ${res.path}`);
      }
    }

    if (savedFiles > 0) {
      if (savedAnimFiles > 0) {
        this.modifiedBySource.clear();
      }
      this.dirty = this.modifiedBySource.size > 0 || this._springDirty;
      this.refreshUI();
      this.app._updateHeaderUI();
    }
  }

  refreshUI() {
    if (this._leftListView?.isMounted()) {
      this._leftListView.refreshVisible();
    } else {
      this._leftListView?.dispose();
      this._leftListView = renderAnimLeftPanel(this.app.dom.leftPanelEl, this);
    }
    renderAnimRightPanel(this.app.dom.rightPanelEl, this);
    if (this._showAnimTabs && this.previewAnim) {
      this.app.dom.bottomPanelEl.classList.remove('ed-hidden');
      this._timelineControls = renderAnimBottomTimeline(this.app.dom.bottomPanelEl, this);
    } else {
      this.app.dom.bottomPanelEl.innerHTML = '';
      this.app.dom.bottomPanelEl.classList.add('ed-hidden');
      this._timelineControls = null;
    }
  }

  async onExit() {
    this._leftListView?.dispose();
    this._leftListView = null;
    if (this.previewAnim) {
      this.previewAnim.dispose();
      this.previewAnim = null;
    }
    if (this._previewStaticNodeId !== INVALID_ID) {
      this.scene?.destroyNode?.(this._previewStaticNodeId);
      this._previewStaticNodeId = INVALID_ID;
    }
    if (this.trajectoryLines) {
      this.scene?.removeForwardRenderable?.(this.trajectoryLines);
      this.trajectoryLines.dispose();
      this.trajectoryLines = null;
    }
    this._timelineControls = null;
    this.glbAsset = null;
    this.currentGlbAnim = null;
  }
}
