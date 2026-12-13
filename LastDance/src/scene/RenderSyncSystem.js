/**
 * RenderSyncSystem：帧末消费各实体 dirty 的 `bb.visual` 切片并批量同步至 SceneNode.custom0/1，
 * 保证受击闪白、溶解、发光、染色等逐实例效果零材质克隆、零 GPU Instancing 合批打断。
 */

import { INVALID_ID } from './LevelPageAllocator.js';

export class RenderSyncSystem {
  /**
   * @param {import('./Scene.js').Scene} scene
   */
  constructor(scene) {
    this.scene = scene;
    /** @type {Map<number, import('./EntityBlackboard.js').EntityBlackboard>} */
    this._bindings = new Map();
  }

  /**
   * 绑定节点与其黑板（同一节点重复绑定覆盖旧值）
   * @param {number} nodeId
   * @param {import('./EntityBlackboard.js').EntityBlackboard} blackboard
   */
  bind(nodeId, blackboard) {
    if (nodeId === INVALID_ID || !blackboard) return;
    this._bindings.set(nodeId, blackboard);
    blackboard.markVisualDirty();
  }

  unbind(nodeId) {
    this._bindings.delete(nodeId);
  }

  clear() {
    this._bindings.clear();
  }

  /**
   * 仅同步本帧标记为 dirty 的实体视觉切片，未变化实体零开销
   * @returns {number} 本帧同步的实体数量
   */
  update() {
    let synced = 0;
    for (const [nodeId, bb] of this._bindings.entries()) {
      if (!bb?.visual?._dirty) continue;
      const c0 = bb.packVisualCustom0();
      const c1 = bb.packVisualCustom1();
      this.scene.setNodeCustom(nodeId, c0, c1);
      bb.visual._dirty = false;
      synced++;
    }
    return synced;
  }
}
