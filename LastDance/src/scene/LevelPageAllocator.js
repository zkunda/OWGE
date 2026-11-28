/**
 * Level-Paged 扁平化 GPU 场景图分配器（CPU 侧页表管理）。
 *
 * 设计不变量：
 * 1. nodeId 一旦分配即终身固定（对应 GPU SceneNode[] 下标）。
 * 2. Page 只存放 64 个 nodeId（u32），按树深度 level 归属管理。
 * 3. Level L 中任意节点的 parentIndex 必然处于 Level L - 1（Level 0 为 INVALID_ID）。
 */

export const PAGE_SIZE = 64;
export const INVALID_ID = 0xFFFFFFFF;

export class LevelPageAllocator {
  /**
   * @param {number} [maxPages=256] 默认 256 页 = 16,384 节点
   */
  constructor(maxPages = 256) {
    this.maxPages = maxPages;
    this.maxNodes = maxPages * PAGE_SIZE;

    // 节点空闲池（逆序弹出，保证优先复用低位下标）
    this.freeNodes = new Uint32Array(this.maxNodes);
    this.freeNodeTop = this.maxNodes;
    for (let i = 0; i < this.maxNodes; i++) {
      this.freeNodes[i] = this.maxNodes - 1 - i;
    }

    // 节点元数据（零散对象分配最小化）
    this.active = new Uint8Array(this.maxNodes);
    this.parentOf = new Uint32Array(this.maxNodes).fill(INVALID_ID);
    this.levelOf = new Uint16Array(this.maxNodes);
    this.pageOf = new Uint32Array(this.maxNodes).fill(INVALID_ID);
    this.slotOf = new Uint8Array(this.maxNodes);

    // 兄弟链表用于 O(1) 挂接与子树迁移（reparent）
    this.firstChild = new Uint32Array(this.maxNodes).fill(INVALID_ID);
    this.nextSibling = new Uint32Array(this.maxNodes).fill(INVALID_ID);
    this.prevSibling = new Uint32Array(this.maxNodes).fill(INVALID_ID);

    // 页池管理
    this.freePages = new Uint32Array(maxPages);
    this.freePageTop = maxPages;
    for (let i = 0; i < maxPages; i++) {
      this.freePages[i] = maxPages - 1 - i;
    }

    /** @type {Array<{ pageId: number, level: number, count: number, nodeIds: Uint32Array, dirty: boolean }>} */
    this.pages = new Array(maxPages);
    for (let i = 0; i < maxPages; i++) {
      this.pages[i] = {
        pageId: i,
        level: 0xFFFF,
        count: 0,
        nodeIds: new Uint32Array(PAGE_SIZE).fill(INVALID_ID),
        dirty: false,
      };
    }

    /** @type {Array<number[]>} levelPages[level] = [pageId, ...] */
    this.levelPages = [];
    this.activeNodeCount = 0;
    this.activePageCount = 0;
    this.dispatchDirty = true;
  }

  /**
   * 分配新节点并挂到指定父节点下（默认根节点）
   * @param {number} [parentId=INVALID_ID]
   * @returns {number} nodeId
   */
  allocNode(parentId = INVALID_ID) {
    if (this.freeNodeTop === 0) {
      throw new Error(`[LevelPageAllocator] Out of node capacity (maxNodes=${this.maxNodes})`);
    }
    if (parentId !== INVALID_ID) {
      if (parentId >= this.maxNodes || !this.active[parentId]) {
        throw new Error(`[LevelPageAllocator] Invalid parentId: ${parentId}`);
      }
    }

    const nodeId = this.freeNodes[--this.freeNodeTop];
    const level = parentId === INVALID_ID ? 0 : this.levelOf[parentId] + 1;

    this.active[nodeId] = 1;
    this.parentOf[nodeId] = parentId;
    this.levelOf[nodeId] = level;
    this.firstChild[nodeId] = INVALID_ID;
    this.nextSibling[nodeId] = INVALID_ID;
    this.prevSibling[nodeId] = INVALID_ID;

    if (parentId !== INVALID_ID) {
      this._linkChild(parentId, nodeId);
    }

    this._assignToLevelPage(nodeId, level);
    this.activeNodeCount++;
    return nodeId;
  }

  /**
   * 将节点（及其整棵子树）重新挂载到新的父节点下，nodeId 本身不变。
   * @param {number} nodeId
   * @param {number} [newParentId=INVALID_ID]
   */
  reparent(nodeId, newParentId = INVALID_ID) {
    if (!this.active[nodeId]) {
      throw new Error(`[LevelPageAllocator] Cannot reparent inactive node ${nodeId}`);
    }
    if (newParentId !== INVALID_ID) {
      if (!this.active[newParentId]) {
        throw new Error(`[LevelPageAllocator] Invalid newParentId ${newParentId}`);
      }
      if (nodeId === newParentId || this._isAncestor(nodeId, newParentId)) {
        throw new Error(`[LevelPageAllocator] Cycle detected reparenting ${nodeId} -> ${newParentId}`);
      }
    }

    const oldParent = this.parentOf[nodeId];
    if (oldParent === newParentId) return;

    if (oldParent !== INVALID_ID) {
      this._unlinkChild(oldParent, nodeId);
    }
    this.parentOf[nodeId] = newParentId;
    if (newParentId !== INVALID_ID) {
      this._linkChild(newParentId, nodeId);
    }

    const newRootLevel = newParentId === INVALID_ID ? 0 : this.levelOf[newParentId] + 1;
    const oldRootLevel = this.levelOf[nodeId];
    if (newRootLevel === oldRootLevel) return;

    // BFS 迁移子树各节点所属 LevelPage（保证所有层级不变量）
    const queue = [nodeId];
    while (queue.length > 0) {
      const cur = queue.shift();
      const targetLevel = this.parentOf[cur] === INVALID_ID
        ? 0
        : this.levelOf[this.parentOf[cur]] + 1;

      if (this.levelOf[cur] !== targetLevel) {
        this._removeFromPage(cur);
        this.levelOf[cur] = targetLevel;
        this._assignToLevelPage(cur, targetLevel);
      }

      let child = this.firstChild[cur];
      while (child !== INVALID_ID) {
        queue.push(child);
        child = this.nextSibling[child];
      }
    }
  }

  /**
   * 递归释放节点及其整棵子树
   * @param {number} nodeId
   */
  freeSubtree(nodeId) {
    if (!this.active[nodeId]) return;

    const parent = this.parentOf[nodeId];
    if (parent !== INVALID_ID) {
      this._unlinkChild(parent, nodeId);
    }

    const stack = [nodeId];
    while (stack.length > 0) {
      const cur = stack.pop();
      let child = this.firstChild[cur];
      while (child !== INVALID_ID) {
        const next = this.nextSibling[child];
        this.nextSibling[child] = INVALID_ID;
        this.prevSibling[child] = INVALID_ID;
        stack.push(child);
        child = next;
      }

      this._removeFromPage(cur);
      this.active[cur] = 0;
      this.parentOf[cur] = INVALID_ID;
      this.levelOf[cur] = 0;
      this.firstChild[cur] = INVALID_ID;
      this.nextSibling[cur] = INVALID_ID;
      this.prevSibling[cur] = INVALID_ID;
      this.freeNodes[this.freeNodeTop++] = cur;
      this.activeNodeCount--;
    }
  }

  /**
   * 获取当前实际存在节点的最大深度（无节点时返回 -1）
   */
  getActiveMaxDepth() {
    for (let l = this.levelPages.length - 1; l >= 0; l--) {
      if (this.levelPages[l] && this.levelPages[l].length > 0) {
        return l;
      }
    }
    return -1;
  }

  /**
   * 生成按层打包的 GPU 调度表（供 Transform 与 Culling Compute Pass 使用）
   */
  buildDispatchTable() {
    const maxDepth = this.getActiveMaxDepth();
    const levelOffsets = new Uint32Array(Math.max(maxDepth + 1, 0));
    const levelCounts = new Uint32Array(Math.max(maxDepth + 1, 0));
    const packedPageIds = new Uint32Array(this.activePageCount);

    let cursor = 0;
    for (let l = 0; l <= maxDepth; l++) {
      const list = this.levelPages[l] || [];
      levelOffsets[l] = cursor;
      levelCounts[l] = list.length;
      for (let i = 0; i < list.length; i++) {
        packedPageIds[cursor++] = list[i];
      }
    }

    this.dispatchDirty = false;
    return {
      maxDepth,
      levelOffsets,
      levelCounts,
      packedPageIds,
      totalActivePages: this.activePageCount,
    };
  }

  _isAncestor(potentialAncestor, node) {
    let cur = this.parentOf[node];
    while (cur !== INVALID_ID) {
      if (cur === potentialAncestor) return true;
      cur = this.parentOf[cur];
    }
    return false;
  }

  _linkChild(parentId, childId) {
    const first = this.firstChild[parentId];
    this.nextSibling[childId] = first;
    this.prevSibling[childId] = INVALID_ID;
    if (first !== INVALID_ID) {
      this.prevSibling[first] = childId;
    }
    this.firstChild[parentId] = childId;
  }

  _unlinkChild(parentId, childId) {
    const prev = this.prevSibling[childId];
    const next = this.nextSibling[childId];
    if (prev !== INVALID_ID) {
      this.nextSibling[prev] = next;
    } else if (this.firstChild[parentId] === childId) {
      this.firstChild[parentId] = next;
    }
    if (next !== INVALID_ID) {
      this.prevSibling[next] = prev;
    }
    this.prevSibling[childId] = INVALID_ID;
    this.nextSibling[childId] = INVALID_ID;
  }

  _assignToLevelPage(nodeId, level) {
    while (this.levelPages.length <= level) {
      this.levelPages.push([]);
    }
    const pagesAtLevel = this.levelPages[level];

    // 优先寻找同层未满的 Page
    let targetPage = null;
    for (let i = 0; i < pagesAtLevel.length; i++) {
      const p = this.pages[pagesAtLevel[i]];
      if (p.count < PAGE_SIZE) {
        targetPage = p;
        break;
      }
    }

    // 没有空位则从全局页池申请新 Page
    if (!targetPage) {
      if (this.freePageTop === 0) {
        throw new Error(`[LevelPageAllocator] Out of page capacity (maxPages=${this.maxPages})`);
      }
      const newPageId = this.freePages[--this.freePageTop];
      targetPage = this.pages[newPageId];
      targetPage.level = level;
      targetPage.count = 0;
      targetPage.nodeIds.fill(INVALID_ID);
      pagesAtLevel.push(newPageId);
      this.activePageCount++;
    }

    // 找页内空槽
    let slot = -1;
    for (let s = 0; s < PAGE_SIZE; s++) {
      if (targetPage.nodeIds[s] === INVALID_ID) {
        slot = s;
        break;
      }
    }

    targetPage.nodeIds[slot] = nodeId;
    targetPage.count++;
    targetPage.dirty = true;

    this.pageOf[nodeId] = targetPage.pageId;
    this.slotOf[nodeId] = slot;
    this.dispatchDirty = true;
  }

  _removeFromPage(nodeId) {
    const pageId = this.pageOf[nodeId];
    if (pageId === INVALID_ID) return;

    const slot = this.slotOf[nodeId];
    const page = this.pages[pageId];
    page.nodeIds[slot] = INVALID_ID;
    page.count--;
    page.dirty = true;

    this.pageOf[nodeId] = INVALID_ID;
    this.slotOf[nodeId] = 0;

    // 整页为空则回收回全局页池
    if (page.count === 0) {
      const list = this.levelPages[page.level];
      const idx = list.indexOf(pageId);
      if (idx !== -1) {
        list.splice(idx, 1);
      }
      page.level = 0xFFFF;
      page.dirty = false;
      this.freePages[this.freePageTop++] = pageId;
      this.activePageCount--;
    }

    this.dispatchDirty = true;
  }
}
