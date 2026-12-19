/**
 * AnimSMResourceEditor：原地动画状态机（`*.animSM.js`）调试台。
 *
 * 继承自 `ResourceEditor`：
 * - 隐藏真实场景节点，在同位置创建独立 `GPUAnimInstance` + `AnimSM` 调试实例；
 * - 支持手动驱动 Parameters、强切状态、断点暂停、单帧步进、因果 Callstack 回溯与热重载。
 */

import { ResourceEditor } from '../Core/ResourceEditor.js';
import { FileIO } from '../Core/FileIO.js';
import { AnimSM } from '../../src/anim/AnimSM.js';
import { importAnimSMFromSource } from '../../src/anim/AnimSMLoader.js';
import { exportClipCatalog } from '../../src/anim/ClipCatalog.js';
import { createBlackboard } from '../../src/scene/EntityBlackboard.js';
import { Quat } from '../../src/math/Math.js';
import {
  renderAnimSMLeftPanel,
  renderAnimSMRightPanel,
  renderAnimSMBottomCallstack,
} from './AnimSMPanels.js';

function collectBlueprintClipNames(BlueprintClass, smInstance) {
  const names = new Set();
  const states = smInstance?.script?.states || {};
  for (const sDef of Object.values(states)) {
    if (sDef?.clip) names.add(sDef.clip);
    if (Array.isArray(sDef?.clips)) {
      for (const c of sDef.clips) {
        if (c) names.add(c);
      }
    }
    if (Array.isArray(sDef?.samples)) {
      for (const sample of sDef.samples) {
        const c = Array.isArray(sample) ? sample[1] : sample?.clip;
        if (c) names.add(c);
      }
    }
  }
  for (const ly of smInstance?.script?.layers || []) {
    if (ly?.clip) names.add(ly.clip);
  }
  return Array.from(names);
}

export class AnimSMResourceEditor extends ResourceEditor {
  constructor(app) {
    super(app, { id: 'animsm', title: 'AnimSM Debugger' });
    this.glbAsset = null;
    this.previewAnim = null;
    this.animSM = null;
    this.blackboard = null;
    this.animSMPath = null;
    this.allClipNames = [];
    this.lastBreakpointEntry = null;

    this._leftCtrl = null;
    this._rightCtrl = null;
    this._bottomCtrl = null;
    this._uiSyncAccum = 0;

    this.applyRootMotionPreview = true;
    this.previewPos = new Float32Array(3);
    this.previewYaw = 0;
    this._anchorYaw = 0;
    this._tmpVel = new Float32Array(3);
    this._tmpQuat = new Float32Array(4);
  }

  async onEnter(context, anchor) {
    const obj = context.targetObject;
    this.glbAsset = context.glbAsset || obj?.glbAsset || null;
    if (!this.glbAsset || !this.glbAsset.skeletons?.length) {
      this.app.setStatus('Selected object has no skeleton/animations');
      await this.app.closeResourceEditor();
      return;
    }

    // 严格从显式配置（Prefab components.animation.animSM 或外部 context）读取，不再使用同目录同名潜规则
    let animSMPath = context.animSMPath || obj?.animSMPath || null;
    let inlineSource = null;
    if (!animSMPath) {
      const picked = await FileIO.pickLocalTextFile({ accept: '.js' });
      if (!picked) {
        await this.app.closeResourceEditor();
        return;
      }
      if (picked.diskPath && typeof window !== 'undefined' && window.lastdanceFS?.getRoot) {
        try {
          const root = String(await window.lastdanceFS.getRoot()).replace(/\\/g, '/').replace(/\/+$/, '');
          const normDisk = String(picked.diskPath).replace(/\\/g, '/');
          if (root && normDisk.startsWith(root + '/')) {
            animSMPath = normDisk.slice(root.length);
          }
        } catch {
          // ignore
        }
      }
      if (!animSMPath && this.scene.resources?.electronLocalFS?._index) {
        const suffix = `/${picked.name}`;
        for (const vfsPath of this.scene.resources.electronLocalFS._index.keys()) {
          if (vfsPath.endsWith(suffix)) {
            animSMPath = vfsPath;
            break;
          }
        }
      }
      if (!animSMPath) {
        animSMPath = picked.name;
        inlineSource = picked.text;
      }
    }
    this.animSMPath = animSMPath;

    this.allClipNames = this.glbAsset.allAnimationNames?.length > 0
      ? [...this.glbAsset.allAnimationNames]
      : (this.glbAsset.animations || []).map((a, i) => a?.name || `anim_${i}`);

    // 记录锚点初始位置与偏航角（供 Root Motion 预览累加与 Reset Pos 使用）
    this.previewPos.set(anchor.pos);
    const q = anchor.rot;
    this._anchorYaw = Math.atan2(2 * (q[3] * q[1] + q[0] * q[2]), 1 - 2 * (q[1] * q[1] + q[2] * q[2]));
    this.previewYaw = this._anchorYaw;

    // 创建独立临时预览 GPUAnimInstance
    this.previewAnim = this.scene.animations.instantiateGLB(this.glbAsset, {
      pos: [...anchor.pos],
      rot: [...anchor.rot],
      scale: [...anchor.scale],
      animIndex: 0,
      loop: true,
      speed: 1.0,
      castShadow: true,
      fallbackMaterial: this.app.sceneWorkspace?.defaultMat || null,
    });

    // 加载 *.animSM.js 并预热引用的外部动画 GLB
    const res = this.scene.resources;
    const BlueprintClass = inlineSource !== null
      ? await importAnimSMFromSource(inlineSource, this.animSMPath)
      : await res.loadAnimSM(this.animSMPath);

    // 先用 validate: false 临时读取脚本引用动作表，预热异步外部动画
    const probeSM = new AnimSM(BlueprintClass, null, { validate: false });
    const neededClips = collectBlueprintClipNames(BlueprintClass, probeSM);
    await Promise.all(
      neededClips.map((name) =>
        res.ensureGLBAnimationClipAsync(this.glbAsset, name, {
          sampleRate: this.previewAnim.sampleRate,
        }).catch(() => null)
      )
    );

    this.lastBreakpointEntry = null;
    this.blackboard = createBlackboard({ entityId: obj?.id || 'animsm_preview' });
    this.animSM = new AnimSM(BlueprintClass, this.previewAnim, {
      validate: true,
      debugEnabled: true,
      captureOrigin: true,
      onEvent: (ev, payload) => this.blackboard?.events.emit(ev, payload),
      onBreakpointHit: (entry) => {
        this.lastBreakpointEntry = entry;
        this.refreshDynamicPanels();
      },
    });
    this.animSM.bindSource(this.blackboard);
    this.animSM.setManualOverride(true);

    this.app.cameraCtrl.focusOn([anchor.pos[0], anchor.pos[1] + 0.9, anchor.pos[2]], 5.5);
    this.refreshUI();
    this.app.setStatus(`Debugging AnimSM: ${this.animSMPath}`);
  }

  resetPreviewTransform() {
    this.previewPos.set(this.anchorTransform.pos);
    this.previewYaw = this._anchorYaw;
    if (!this.previewAnim || this.previewAnim.rootNodeId < 0) return;
    this.scene.setLocalTransform(this.previewAnim.rootNodeId, {
      pos: [this.previewPos[0], this.previewPos[1], this.previewPos[2]],
      rot: Quat.fromEulerXYZ(this._tmpQuat, 0, this.previewYaw, 0),
      scale: this.anchorTransform.scale,
    });
  }

  _applyPreviewRootMotion(rm, dt) {
    if (!this.applyRootMotionPreview || !rm?.active || !this.previewAnim || this.previewAnim.rootNodeId < 0) {
      return;
    }
    if (!this.previewAnim.computeRootMotionVelocity(this._tmpVel, { dt })) {
      return;
    }
    this.previewPos[0] += this._tmpVel[0] * dt;
    this.previewPos[1] += this._tmpVel[1] * dt;
    this.previewPos[2] += this._tmpVel[2] * dt;
    this.previewYaw += rm.yaw;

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

  async reloadScript() {
    if (!this.animSM || !this.animSMPath) return;
    try {
      const res = this.scene.resources;
      const NewClass = await res.reloadAnimSM(this.animSMPath);
      this.animSM.hotReload(NewClass);
      this.refreshUI();
      this.app.setStatus(`Reloaded AnimSM: ${this.animSMPath}`);
    } catch (err) {
      this.app.setStatus(`Reload failed: ${err.message}`);
      console.error(err);
    }
  }

  async copyClipCatalog() {
    if (!this.glbAsset) return;
    const catalog = exportClipCatalog(this.glbAsset);
    const json = JSON.stringify(catalog, null, 2);
    try {
      await navigator.clipboard?.writeText(json);
      this.app.setStatus(`Copied ClipCatalog (${catalog.clips.length} clips) to clipboard`);
    } catch {
      console.log('[ClipCatalog]', json);
      this.app.setStatus(`ClipCatalog logged to console (${catalog.clips.length} clips)`);
    }
  }

  stepOnce() {
    if (!this.animSM) return;
    const stepDt = 1 / 60;
    const rm = this.animSM.update(stepDt, { forceStep: true });
    this._applyPreviewRootMotion(rm, stepDt);
    this.refreshDynamicPanels();
  }

  onUpdate(dt) {
    if (!this.animSM) return;
    const rm = this.animSM.update(dt);
    this._applyPreviewRootMotion(rm, dt);
    this._uiSyncAccum += dt;
    if (this._uiSyncAccum >= 0.05) {
      this._uiSyncAccum = 0;
      this.refreshDynamicPanels();
    }
  }

  refreshDynamicPanels() {
    if (!this.animSM) return;
    const snap = this.animSM.getDebugSnapshot();
    this._leftCtrl?.updateDynamic?.(snap);
    this._rightCtrl?.updateDynamic?.(snap);
    this._bottomCtrl?.updateDynamic?.(snap);
  }

  refreshUI() {
    this._bottomCtrl?.dispose?.();
    this._leftCtrl = renderAnimSMLeftPanel(this.app.dom.leftPanelEl, this);
    this._rightCtrl = renderAnimSMRightPanel(this.app.dom.rightPanelEl, this);
    this._bottomCtrl = renderAnimSMBottomCallstack(this.app.dom.bottomPanelEl, this);
    this.app.dom.bottomPanelEl?.classList.remove('ed-hidden');
    this.refreshDynamicPanels();
  }

  async save() {
    this.app.setStatus('*.animSM.js is edited externally; use Reload to hot-refresh.');
  }

  async onExit() {
    this._bottomCtrl?.dispose?.();
    this._bottomCtrl = null;
    this._leftCtrl = null;
    this._rightCtrl = null;
    this.app.dom.bottomPanelEl?.classList.add('ed-hidden');

    if (this.previewAnim) {
      this.previewAnim.dispose();
      this.previewAnim = null;
    }
    this.blackboard?.dispose?.();
    this.blackboard = null;
    this.animSM = null;
    this.glbAsset = null;
  }
}
