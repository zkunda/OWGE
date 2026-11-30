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
   * 分配一段物理连续、按 16 骨对齐的槽位
   * @param {number} boneCount
   * @returns {{ offset: number, alignedCount: number, pageId: number, unitStart: number, unitCount: number, expanded: boolean }}
   */
  alloc(boneCount) {
    if (boneCount <= 0 || boneCount > BONE_PAGE_BONES) {
      throw new Error(`[PagedSlabAllocator] boneCount must be in [1, ${BONE_PAGE_BONES}], got ${boneCount}`);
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
