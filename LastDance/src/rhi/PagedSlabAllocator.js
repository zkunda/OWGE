/**
 * PagedSlabAllocator：面向骨骼矩阵调色板（boneMatrices）与共享骨架缓冲（sharedSkeletonBuffer）的分页 Slab 分配器。
 *
 * 核心规格：
 * - 物理大页：256 根骨骼/页（对应 AnimHierarchyCS 片上共享内存 12KB 上限与 16-bit 位图宽度）
 * - 最小量子：16 根骨骼，任意请求向上对齐至 16 的倍数（1..16 个连续量子）
 * - 同档聚页（Page Affinity）：小骨骼只往同档半满页聚合，不钉死大页；整页位图归零即回收至 freePages
 */

export const BONE_SLAB_UNIT = 16;
export const BONE_PAGE_UNITS = 16;
export const BONE_PAGE_BONES = BONE_SLAB_UNIT * BONE_PAGE_UNITS; // 256

const SIZE_CLASS_COUNT = 5;

function getSizeClass(units) {
  if (units <= 1) return 0;      // 16
  if (units <= 3) return 1;      // 32..48
  if (units === 4) return 2;     // 64
  if (units <= 8) return 3;      // 80..128
  return 4;                      // 144..256
}

/**
 * 在 16-bit 位图中查找连续 `units` 个 0 bit 的起始位置（低位优先），找不到返回 -1。
 */
function findContiguousZeroBits(bitmap, units) {
  const mask = ((1 << units) - 1) & 0xFFFF;
  const limit = BONE_PAGE_UNITS - units;
  for (let start = 0; start <= limit; start++) {
    if (((bitmap >>> start) & mask) === 0) {
      return start;
    }
  }
  return -1;
}

export class PagedSlabAllocator {
  /**
   * @param {number} [initialPages=4] 初始页数（默认 4 页 = 1024 根骨骼）
   */
  constructor(initialPages = 4) {
    this.maxPages = Math.max(1, initialPages | 0);
    this.bitmaps = new Uint16Array(this.maxPages);
    this.pageClass = new Int8Array(this.maxPages).fill(-1);

    this.freePages = [];
    for (let i = this.maxPages - 1; i >= 0; i--) {
      this.freePages.push(i);
    }

    /** @type {number[][]} */
    this.classPages = Array.from({ length: SIZE_CLASS_COUNT }, () => []);
    this.allocatedBones = 0;
  }

  get totalCapacityBones() {
    return this.maxPages * BONE_PAGE_BONES;
  }

  get activePageCount() {
    return this.maxPages - this.freePages.length;
  }

  _grow(newMaxPages) {
    const prev = this.maxPages;
    const nextBitmaps = new Uint16Array(newMaxPages);
    nextBitmaps.set(this.bitmaps);
    this.bitmaps = nextBitmaps;

    const nextPageClass = new Int8Array(newMaxPages).fill(-1);
    nextPageClass.set(this.pageClass);
    this.pageClass = nextPageClass;

    // 逆序压入保证优先取低地址页
    for (let i = newMaxPages - 1; i >= prev; i--) {
      this.freePages.push(i);
    }
    this.maxPages = newMaxPages;
  }

  /**
   * 在空闲页中查找连续 `pagesNeeded` 个空闲页的起始页号，找不到返回 -1。
   */
  _findContiguousFreePages(pagesNeeded) {
    let run = 0;
    for (let p = 0; p < this.maxPages; p++) {
      if (this.bitmaps[p] === 0 && this.pageClass[p] === -1) {
        run++;
        if (run === pagesNeeded) {
          return p - pagesNeeded + 1;
        }
      } else {
        run = 0;
      }
    }
    return -1;
  }

  _removeFromFreePages(pageId) {
    const idx = this.freePages.indexOf(pageId);
    if (idx !== -1) {
      this.freePages[idx] = this.freePages[this.freePages.length - 1];
      this.freePages.pop();
    }
  }

  /**
   * 分配一段物理连续、按 16 骨对齐的槽位（支持超 256 骨的大骨架跨连续多页分配）
   * @param {number} boneCount
   * @returns {{ offset: number, alignedCount: number, pageId: number, unitStart: number, unitCount: number, pageSpan?: number, expanded: boolean }}
   */
  alloc(boneCount) {
    if (boneCount <= 0) {
      throw new Error(`[PagedSlabAllocator] boneCount must be > 0, got ${boneCount}`);
    }

    // 超出单页上限（>256 骨，如 309 骨精细角色）：分配连续多页
    if (boneCount > BONE_PAGE_BONES) {
      const pagesNeeded = Math.ceil(boneCount / BONE_PAGE_BONES);
      const alignedCount = pagesNeeded * BONE_PAGE_BONES;
      let expanded = false;
      let startPage = this._findContiguousFreePages(pagesNeeded);
      while (startPage === -1) {
        const nextMax = Math.max(this.maxPages * 2, this.maxPages + pagesNeeded);
        this._grow(nextMax);
        expanded = true;
        startPage = this._findContiguousFreePages(pagesNeeded);
      }
      for (let i = 0; i < pagesNeeded; i++) {
        const p = startPage + i;
        this._removeFromFreePages(p);
        this.bitmaps[p] = 0xFFFF;
        this.pageClass[p] = -2; // multi-page span
      }
      this.allocatedBones += alignedCount;
      return {
        offset: startPage * BONE_PAGE_BONES,
        alignedCount,
        pageId: startPage,
        unitStart: 0,
        unitCount: pagesNeeded * BONE_PAGE_UNITS,
        pageSpan: pagesNeeded,
        expanded,
      };
    }

    const units = Math.ceil(boneCount / BONE_SLAB_UNIT);
    const alignedCount = units * BONE_SLAB_UNIT;
    const sizeClass = getSizeClass(units);
    const bucket = this.classPages[sizeClass];

    let targetPage = -1;
    let unitStart = -1;
    for (let i = 0; i < bucket.length; i++) {
      const pageId = bucket[i];
      const pos = findContiguousZeroBits(this.bitmaps[pageId], units);
      if (pos !== -1) {
        targetPage = pageId;
        unitStart = pos;
        break;
      }
    }

    let expanded = false;
    if (targetPage === -1) {
      if (this.freePages.length === 0) {
        this._grow(this.maxPages * 2);
        expanded = true;
      }
      targetPage = this.freePages.pop();
      this.pageClass[targetPage] = sizeClass;
      bucket.push(targetPage);
      unitStart = 0;
    }

    const mask = (((1 << units) - 1) << unitStart) & 0xFFFF;
    this.bitmaps[targetPage] |= mask;
    this.allocatedBones += alignedCount;

    return {
      offset: targetPage * BONE_PAGE_BONES + unitStart * BONE_SLAB_UNIT,
      alignedCount,
      pageId: targetPage,
      unitStart,
      unitCount: units,
      expanded,
    };
  }

  /**
   * 释放已分配的连续骨骼槽位，整页清空时自动回收进 freePages 池
   * @param {number} offset
   * @param {number} alignedCount
   */
  free(offset, alignedCount) {
    if (offset < 0 || alignedCount <= 0) return;
    const pageId = Math.floor(offset / BONE_PAGE_BONES);
    if (pageId < 0 || pageId >= this.maxPages) return;

    // 跨多页大骨架释放
    if (alignedCount > BONE_PAGE_BONES || this.pageClass[pageId] === -2) {
      const pagesCount = Math.ceil(alignedCount / BONE_PAGE_BONES);
      let freedPages = 0;
      for (let i = 0; i < pagesCount && pageId + i < this.maxPages; i++) {
        const p = pageId + i;
        if (this.bitmaps[p] !== 0) {
          this.bitmaps[p] = 0;
          this.pageClass[p] = -1;
          this.freePages.push(p);
          freedPages++;
        }
      }
      this.allocatedBones = Math.max(0, this.allocatedBones - freedPages * BONE_PAGE_BONES);
      return;
    }

    const unitStart = Math.floor((offset % BONE_PAGE_BONES) / BONE_SLAB_UNIT);
    const units = Math.ceil(alignedCount / BONE_SLAB_UNIT);
    const mask = (((1 << units) - 1) << unitStart) & 0xFFFF;

    const prevBitmap = this.bitmaps[pageId];
    const freedBits = prevBitmap & mask;
    if (freedBits === 0) return;

    this.bitmaps[pageId] = prevBitmap & (~mask);
    this.allocatedBones = Math.max(0, this.allocatedBones - alignedCount);

    if (this.bitmaps[pageId] === 0) {
      const cls = this.pageClass[pageId];
      if (cls !== -1) {
        const list = this.classPages[cls];
        const idx = list.indexOf(pageId);
        if (idx !== -1) {
          list[idx] = list[list.length - 1];
          list.pop();
        }
        this.pageClass[pageId] = -1;
      }
      this.freePages.push(pageId);
    }
  }
}
