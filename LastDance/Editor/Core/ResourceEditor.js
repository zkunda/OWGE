/**
 * ResourceEditor：原地资源编辑器基类（In-Place Resource Edit）。
 *
 * 核心隔离机制（零场景污染）：
 * 1. `enter(context)` 时记录并隐藏当前选中的场景节点 `targetNodeId`（不修改其任何状态），
 *    在原节点完全相同的世界变换 `(pos, rot, scale)` 处交由子类创建独立的**临时预览对象**；
 * 2. 所有预览播放、轨迹显示、参数调试全部作用于临时预览对象；
 * 3. `exit()` 时销毁临时预览对象与临时辅助线，恢复原场景节点的可见性。
 *    若期间修改并保存了底层共享资产，所有场景实例自动生效。
 *
 * 扩展新编辑器类型（如 Animation / Particle / Material）只需新建独立文件夹并继承本类。
 */

import { INVALID_ID } from '../../src/scene/LevelPageAllocator.js';
import { computeNodeWorldTransform } from '../../src/scene/PhysicsSync.js';

export class ResourceEditor {
  /**
   * @param {import('./EditorApp.js').EditorApp} app
   * @param {{ id: string, title: string }} meta
   */
  constructor(app, { id, title }) {
    this.app = app;
    this.id = id;
    this.title = title;
    this.active = false;
    this.dirty = false;

    /** @type {import('../../src/scene/Scene.js').Scene | null} */
    this.scene = null;
    /** @type {number} 被临时隐藏的原场景节点（若直接从磁盘打开资源则为 INVALID_ID） */
    this.targetNodeId = INVALID_ID;
    /** @type {object | null} 选中场景对象元信息 */
    this.targetObject = null;
    /** @type {{ pos: number[], rot: number[], scale: number[] }} 临时预览对象锚点变换 */
    this.anchorTransform = {
      pos: [0, 0, 0],
      rot: [0, 0, 0, 1],
      scale: [1, 1, 1],
    };
  }

  /**
   * 进入原地资源编辑：自动隐藏原节点并计算锚点世界变换，随后调用子类 `onEnter`。
   * @param {{ scene: object, targetObject?: object | null, targetNodeId?: number, anchorTransform?: object }} context
   */
  async enter(context = {}) {
    if (this.active) {
      await this.exit();
    }
    this.scene = context.scene || this.app.sceneWorkspace?.scene || null;
    this.targetObject = context.targetObject || null;
    this.targetNodeId = context.targetNodeId ?? this.targetObject?.nodeId ?? INVALID_ID;

    if (context.anchorTransform) {
      this.anchorTransform = {
        pos: [...(context.anchorTransform.pos || [0, 0, 0])],
        rot: [...(context.anchorTransform.rot || [0, 0, 0, 1])],
        scale: [...(context.anchorTransform.scale || [1, 1, 1])],
      };
    } else if (this.scene && this.targetNodeId !== INVALID_ID) {
      const tf = computeNodeWorldTransform(this.scene, this.targetNodeId);
      this.anchorTransform = {
        pos: [tf.pos[0], tf.pos[1], tf.pos[2]],
        rot: [tf.rot[0], tf.rot[1], tf.rot[2], tf.rot[3]],
        scale: [tf.scale[0], tf.scale[1], tf.scale[2]],
      };
    } else {
      this.anchorTransform = { pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1] };
    }

    // 临时隐藏真实场景对象并暂停其动画，防止编辑/预览期间后台继续推进
    if (this.scene && this.targetNodeId !== INVALID_ID) {
      this.scene.setNodeVisible(this.targetNodeId, false, true);
    }
    if (this.targetObject?.animInst) {
      this.targetObject.animInst.playing = false;
    }
    if (Array.isArray(this.targetObject?.prefabChildAnims)) {
      for (const a of this.targetObject.prefabChildAnims) {
        if (a) a.playing = false;
      }
    }

    this.active = true;
    await this.onEnter(context, this.anchorTransform);
  }

  /** @param {number} dt */
  update(dt) {
    if (!this.active) return;
    this.onUpdate(dt);
  }

  /** 退出原地资源编辑：先清理子类临时预览对象，再恢复原场景节点可见性 */
  async exit() {
    if (!this.active) return;
    this.active = false;
    try {
      await this.onExit();
    } finally {
      if (this.scene && this.targetNodeId !== INVALID_ID) {
        const activeFlags = this.scene.allocator?.active;
        if (!activeFlags || activeFlags[this.targetNodeId]) {
          this.scene.setNodeVisible(this.targetNodeId, true, true);
        }
      }
      this.targetNodeId = INVALID_ID;
      this.targetObject = null;
      this.dirty = false;
    }
  }

  /** 子类覆写：创建临时预览对象与挂载面板 UI */
  async onEnter(_context, _anchorTransform) {}

  /** 子类覆写：每帧驱动临时预览对象与辅助线 */
  onUpdate(_dt) {}

  /** 子类覆写：销毁临时预览对象、辅助线与卸载面板 UI */
  async onExit() {}

  /** 子类覆写：返回退出前待保存的文件路径列表 */
  getPendingSaveFiles() {
    return [];
  }

  /** 子类覆写：保存资源改动回磁盘 */
  async save() {}
}
