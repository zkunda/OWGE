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

export class AnimationResourceEditor extends ResourceEditor {
  constructor(app) {
    super(app, { id: 'animation', title: 'Animation & Root Motion' });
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

  async onEnter(context, anchor) {
    const obj = context.targetObject;
    this.glbAsset = context.glbAsset || obj?.glbAsset || null;
    if (!this.glbAsset || !this.glbAsset.skeletons?.length) {
      this.app.setStatus('Selected object has no skeleton/animations');
      await this.app.closeResourceEditor();
      return;
    }

    this.allClipNames = this.glbAsset.allAnimationNames?.length > 0
      ? [...this.glbAsset.allAnimationNames]
      : (this.glbAsset.animations || []).map((a, i) => a?.name || `anim_${i}`);
    this.searchQuery = '';
    this.boneSearchQuery = '';
    this.selectedBoneIndex = null;
    this.collapsedBones.clear();
    this.modifiedBySource.clear();

    // 记录锚点初始位置与偏航角
    this.previewPos.set(anchor.pos);
    const q = anchor.rot;
    this._anchorYaw = Math.atan2(2 * (q[3] * q[1] + q[0] * q[2]), 1 - 2 * (q[1] * q[1] + q[2] * q[2]));
    this.previewYaw = this._anchorYaw;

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

    // Root Motion 3D 轨迹线（Lines3D）
    this.trajectoryLines = await new Lines3D(this.app.gpu, {
      label: 'AnimEditor_RootMotionTrajectory',
      depthTest: false,
    }).init();
    this.scene.addForwardRenderable(this.trajectoryLines);

    // 聚焦相机到临时预览体
    this.app.cameraCtrl.focusOn([anchor.pos[0], anchor.pos[1] + 0.9, anchor.pos[2]], 5.5);

    // 默认选中初始动作
    const initialClip = obj?.animInst?.currentClip?.label
      || this.allClipNames.find((n) => n.startsWith('Move_'))
      || this.allClipNames[0]
      || null;
    if (initialClip) {
      await this.selectClip(initialClip);
    } else {
      this.refreshUI();
    }

    this.app.setStatus(`Editing Animation: ${obj?.name || this.glbAsset.path}`);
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
   * 将本轮修改过的所有动画配置写入对应 `.glb` 同目录的纯文本 `*.anim.json` 侧车文件
   * （避免重写大体积二进制 `.glb`，方便 Git Diff、AI 直接读写与美术重导保留配置）。
   */
  async save({ overwriteVfs = false } = {}) {
    if (this.modifiedBySource.size === 0) {
      this.app.setStatus('No unsaved Root Motion changes');
      return;
    }

    let savedFiles = 0;
    for (const [sourcePath, clipPatchMap] of this.modifiedBySource.entries()) {
      const isLocal = sourcePath === '__local__';
      const sidecarPath = isLocal ? null : getAnimSidecarPath(sourcePath);

      let doc = { version: 1, type: 'anim', clips: {} };
      if (sidecarPath && this.app.resources.vfs.exists(sidecarPath)) {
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
        this.app.setStatus(`Saved ${patchedCount} clip(s) -> ${res.path}`);
      }
    }

    if (savedFiles > 0) {
      this.dirty = false;
      this.modifiedBySource.clear();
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
    this.app.dom.bottomPanelEl.classList.remove('ed-hidden');
    this._timelineControls = renderAnimBottomTimeline(this.app.dom.bottomPanelEl, this);
  }

  async onExit() {
    this._leftListView?.dispose();
    this._leftListView = null;
    if (this.previewAnim) {
      this.previewAnim.dispose();
      this.previewAnim = null;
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
