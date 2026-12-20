/**
 * AnimationPanels：原地动画编辑器的左侧动作列表、右侧 Root Motion 属性面板与底部时间轴。
 */

import {
  el,
  createSection,
  createFieldRow,
  createCheckbox,
  createSelect,
  createNumberInput,
  createButton,
  VirtualList,
} from '../Core/UIKit.js';
import { createIcon } from '../Core/Icons.js';

const INVALID_PARENT = 0xFFFFFFFF;

/**
 * 将骨架层级拍平为适合 `VirtualList` 渲染的可见行数组。
 * - 默认按 DFS 前序展开，跳过已折叠子树；
 * - 搜索时自动展开匹配骨骼的祖先链，并以 `isMatch` 区分直接命中与路径祖先。
 *
 * @param {object | null | undefined} skeleton
 * @param {{ collapsed?: Set<number>, query?: string }} [options]
 * @returns {Array<{ index: number, name: string, depth: number, hasChildren: boolean, isCollapsed: boolean, isMatch: boolean }>}
 */
export function flattenSkeletonTree(skeleton, { collapsed = null, query = '' } = {}) {
  const boneCount = skeleton?.boneCount ?? skeleton?.parentIndices?.length ?? skeleton?.jointNames?.length ?? 0;
  if (boneCount <= 0) return [];

  const parents = skeleton.parentIndices || null;
  const names = skeleton.jointNames || null;
  const children = Array.from({ length: boneCount }, () => []);
  const roots = [];

  for (let i = 0; i < boneCount; i++) {
    const rawP = parents ? parents[i] : INVALID_PARENT;
    const p = (rawP == null || rawP < 0 || rawP === INVALID_PARENT || rawP >= boneCount || rawP === i)
      ? INVALID_PARENT
      : rawP;
    if (p === INVALID_PARENT) {
      roots.push(i);
    } else {
      children[p].push(i);
    }
  }

  const q = String(query || '').trim().toLowerCase();
  const isSearching = q.length > 0;
  const directMatch = isSearching ? new Uint8Array(boneCount) : null;
  const keepNode = isSearching ? new Uint8Array(boneCount) : null;

  const getBoneName = (i) => {
    const n = names?.[i];
    return (typeof n === 'string' && n.length > 0) ? n : `Bone_${i}`;
  };

  if (isSearching) {
    const visitedMark = new Uint8Array(boneCount);
    const markSubtree = (i) => {
      if (visitedMark[i]) return keepNode[i] === 1;
      visitedMark[i] = 1;
      const name = getBoneName(i);
      const hit = name.toLowerCase().includes(q) || `[${i}]`.includes(q);
      directMatch[i] = hit ? 1 : 0;
      let anyChild = false;
      const list = children[i];
      for (let k = 0; k < list.length; k++) {
        if (markSubtree(list[k])) anyChild = true;
      }
      const keep = hit || anyChild;
      keepNode[i] = keep ? 1 : 0;
      return keep;
    };
    for (let r = 0; r < roots.length; r++) {
      markSubtree(roots[r]);
    }
  }

  const out = [];
  const visited = new Uint8Array(boneCount);
  const stack = [];
  for (let r = roots.length - 1; r >= 0; r--) {
    stack.push({ index: roots[r], depth: 0 });
  }

  while (stack.length > 0) {
    const { index, depth } = stack.pop();
    if (visited[index]) continue;
    visited[index] = 1;
    if (isSearching && !keepNode[index]) continue;

    const list = children[index];
    const hasChildren = list.length > 0;
    const isCollapsed = hasChildren && !isSearching && Boolean(collapsed?.has(index));
    out.push({
      index,
      name: getBoneName(index),
      depth,
      hasChildren,
      isCollapsed,
      isMatch: isSearching ? directMatch[index] === 1 : false,
    });

    if (hasChildren && !isCollapsed) {
      for (let k = list.length - 1; k >= 0; k--) {
        stack.push({ index: list[k], depth: depth + 1 });
      }
    }
  }

  return out;
}

/**
 * 为骨架每根骨骼构建完整父子链路径（如 `Root/Spine/Head`），带防环保护。
 * @param {object | null | undefined} skeleton
 * @returns {string[]}
 */
export function buildBonePathList(skeleton) {
  const boneCount = skeleton?.boneCount ?? skeleton?.parentIndices?.length ?? skeleton?.jointNames?.length ?? 0;
  if (boneCount <= 0) return [];
  const parents = skeleton.parentIndices || null;
  const names = skeleton.jointNames || null;
  const getName = (i) => {
    const n = names?.[i];
    return (typeof n === 'string' && n.length > 0) ? n : `Bone_${i}`;
  };

  const paths = new Array(boneCount);
  const resolving = new Uint8Array(boneCount);
  const resolve = (i) => {
    if (paths[i] !== undefined) return paths[i];
    if (resolving[i]) return getName(i);
    resolving[i] = 1;
    const rawP = parents ? parents[i] : INVALID_PARENT;
    const p = (rawP == null || rawP < 0 || rawP === INVALID_PARENT || rawP >= boneCount || rawP === i)
      ? INVALID_PARENT
      : rawP;
    const name = getName(i);
    const full = p === INVALID_PARENT ? name : `${resolve(p)}/${name}`;
    resolving[i] = 0;
    paths[i] = full;
    return full;
  };
  for (let i = 0; i < boneCount; i++) {
    resolve(i);
  }
  return paths;
}

/**
 * 收集 GLB 模型的所有子模型（SubMesh）及其材质引用信息，用于 Mesh 面板展示。
 * 兼容 `mergeSubMeshes: true`（展开 `mesh.primitives[]`）与未合并的独立 Mesh 两种布局。
 *
 * @param {object | null | undefined} glbAsset
 */
export function collectModelSubMeshes(glbAsset) {
  const rawMeshes = Array.isArray(glbAsset?.meshes) ? glbAsset.meshes : [];
  const assetMats = Array.isArray(glbAsset?.materials) ? glbAsset.materials : [];
  const subMeshes = [];
  const uniqueMatKeys = new Set();
  const seenGpuMeshes = new Set();
  let totalTriangles = 0;
  let totalVertices = 0;

  for (let mIdx = 0; mIdx < rawMeshes.length; mIdx++) {
    const meshDef = rawMeshes[mIdx];
    if (!meshDef) continue;
    const gpuMesh = meshDef.mesh || null;
    if (gpuMesh && !seenGpuMeshes.has(gpuMesh)) {
      seenGpuMeshes.add(gpuMesh);
      totalVertices += gpuMesh.vertexCount | 0;
    }

    if (Array.isArray(meshDef.primitives) && meshDef.primitives.length > 0) {
      for (let pIdx = 0; pIdx < meshDef.primitives.length; pIdx++) {
        const prim = meshDef.primitives[pIdx];
        const sub = prim?.subMesh || null;
        const matIdx = prim?.materialIndex ?? sub?.materialIndex ?? -1;
        const mat = prim?.material || (matIdx >= 0 ? assetMats[matIdx] : null) || null;
        const matName = mat?.label || (matIdx >= 0 ? `Material_${matIdx}` : 'Default / None');
        const matKey = mat?.key ?? (mat?.materialId !== undefined ? `id:${mat.materialId}` : (matIdx >= 0 ? `idx:${matIdx}` : 'none'));
        uniqueMatKeys.add(matKey);

        const indexCount = sub?.indexCount ?? prim?.mesh?.indexCount ?? 0;
        const triCount = Math.floor(indexCount / 3);
        totalTriangles += triCount;

        const name = sub?.name || `${meshDef.name || `Mesh_${mIdx}`}_sub${pIdx}`;
        subMeshes.push({
          key: `${mIdx}:${pIdx}`,
          index: subMeshes.length,
          meshIndex: mIdx,
          subMeshIndex: prim?.subMeshIndex ?? pIdx,
          name,
          lower: `${name} ${matName}`.toLowerCase(),
          materialIndex: matIdx,
          materialName: matName,
          material: mat,
          indexCount,
          triangleCount: triCount,
          isSkinned: Boolean(prim?.mesh?.isSkinned ?? gpuMesh?.isSkinned ?? meshDef.skeleton),
        });
      }
    } else if (gpuMesh && Array.isArray(gpuMesh.subMeshes) && gpuMesh.subMeshes.length > 0) {
      for (let sIdx = 0; sIdx < gpuMesh.subMeshes.length; sIdx++) {
        const sub = gpuMesh.subMeshes[sIdx];
        const matIdx = sub?.materialIndex ?? sIdx;
        const mat = meshDef.materials?.[sIdx] || (matIdx >= 0 ? assetMats[matIdx] : null) || null;
        const matName = mat?.label || (matIdx >= 0 ? `Material_${matIdx}` : 'Default / None');
        const matKey = mat?.key ?? (mat?.materialId !== undefined ? `id:${mat.materialId}` : (matIdx >= 0 ? `idx:${matIdx}` : 'none'));
        uniqueMatKeys.add(matKey);

        const indexCount = sub?.indexCount ?? 0;
        const triCount = Math.floor(indexCount / 3);
        totalTriangles += triCount;

        const name = sub?.name || `${meshDef.name || gpuMesh.label || `Mesh_${mIdx}`}_sub${sIdx}`;
        subMeshes.push({
          key: `${mIdx}:${sIdx}`,
          index: subMeshes.length,
          meshIndex: mIdx,
          subMeshIndex: sIdx,
          name,
          lower: `${name} ${matName}`.toLowerCase(),
          materialIndex: matIdx,
          materialName: matName,
          material: mat,
          indexCount,
          triangleCount: triCount,
          isSkinned: Boolean(gpuMesh.isSkinned),
        });
      }
    }
  }

  return {
    subMeshes,
    subMeshCount: subMeshes.length,
    materialCount: uniqueMatKeys.size || assetMats.length,
    totalTriangles,
    totalVertices,
  };
}

/**
 * 展开指定骨骼的所有祖先节点（从父级一直回溯到根），确保清空搜索后选中骨骼仍可见。
 * @param {object | null | undefined} skeleton
 * @param {number | null | undefined} boneIndex
 * @param {Set<number> | null | undefined} collapsedBones
 */
export function expandAncestorsOfBone(skeleton, boneIndex, collapsedBones) {
  if (!skeleton?.parentIndices || !collapsedBones || boneIndex == null) return;
  const parents = skeleton.parentIndices;
  const boneCount = skeleton.boneCount ?? parents.length;
  if (!Number.isInteger(boneIndex) || boneIndex < 0 || boneIndex >= boneCount) return;

  const visited = new Set([boneIndex]);
  let p = parents[boneIndex];
  while (p != null && p >= 0 && p !== INVALID_PARENT && p < boneCount && !visited.has(p)) {
    visited.add(p);
    collapsedBones.delete(p);
    p = parents[p];
  }
}

function wrapSearchWithClear(inputEl, onClear) {
  const clearBtn = el('button', {
    type: 'button',
    className: 'ed-search-clear ed-hidden',
    text: '×',
    title: 'Clear search',
    'aria-label': 'Clear search',
    onClick: () => {
      inputEl.value = '';
      syncClear();
      onClear();
      inputEl.focus();
    },
  });
  const syncClear = () => {
    clearBtn.classList.toggle('ed-hidden', inputEl.value.length === 0);
  };
  inputEl.addEventListener('input', syncClear);
  syncClear();
  const wrap = el('div', { className: 'ed-search-wrap' }, inputEl, clearBtn);
  return { wrap, syncClear };
}

export function renderAnimLeftPanel(container, editor) {
  container.innerHTML = '';

  // === Tab 1: Animation Clips ===
  const clipEntries = editor.allClipNames.map((name) => ({
    name,
    lower: name.toLowerCase(),
  }));

  const searchInput = el('input', {
    type: 'text',
    className: 'ed-input',
    placeholder: `Search ${clipEntries.length} clips...`,
    value: editor.searchQuery,
  });

  const isModified = (name) => {
    for (const m of editor.modifiedBySource.values()) {
      if (m.has(name)) return true;
    }
    return false;
  };

  const vlist = new VirtualList({
    rowHeight: 26,
    overscan: 8,
    emptyText: 'No clips',
    getKey: (entry) => entry.name,
    renderRow: (rowEl, entry) => {
      const nameEl = rowEl.firstChild;
      if (nameEl) {
        nameEl.textContent = isModified(entry.name) ? `${entry.name} *` : entry.name;
      }
    },
    onSelect: (entry) => editor.selectClip(entry.name),
  });

  const syncItems = () => {
    const q = (editor.searchQuery || '').trim().toLowerCase();
    const filtered = q
      ? clipEntries.filter((c) => c.lower.includes(q))
      : clipEntries;
    vlist.selectedKey = editor.selectedClipName == null ? null : String(editor.selectedClipName);
    vlist.setItems(filtered);
  };

  let searchTimer = 0;
  const applyClipSearch = (revealSelected = false) => {
    syncItems();
    if (revealSelected && editor.selectedClipName != null) {
      vlist.scrollToKey(editor.selectedClipName, { align: 'center' });
    }
  };

  searchInput.addEventListener('input', () => {
    const prevEmpty = !(editor.searchQuery || '').trim();
    editor.searchQuery = searchInput.value.trim().toLowerCase();
    const nowEmpty = !editor.searchQuery;
    const cleared = !prevEmpty && nowEmpty;
    if (searchTimer) clearTimeout(searchTimer);
    if (clipEntries.length <= 500 || cleared) {
      applyClipSearch(cleared);
    } else {
      searchTimer = setTimeout(() => {
        searchTimer = 0;
        applyClipSearch(false);
      }, 60);
    }
  });

  const clipSearchWrap = wrapSearchWithClear(searchInput, () => {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = 0;
    }
    const hadQuery = Boolean((editor.searchQuery || '').trim());
    editor.searchQuery = '';
    applyClipSearch(hadQuery);
  });

  const clipsPane = el('div', { className: 'ed-anim-clips' }, clipSearchWrap.wrap, vlist.el);

  // === Tab 2: Skeleton Tree (Virtualized) ===
  const skeleton = editor.glbAsset?.skeletons?.[0] || null;
  const boneCount = skeleton?.boneCount ?? skeleton?.parentIndices?.length ?? skeleton?.jointNames?.length ?? 0;
  const bonePaths = buildBonePathList(skeleton);
  const collapsedBones = editor.collapsedBones || (editor.collapsedBones = new Set());

  const boneSearchInput = el('input', {
    type: 'text',
    className: 'ed-input',
    placeholder: `Search ${boneCount} bones...`,
    value: editor.boneSearchQuery || '',
  });

  let syncBones = () => {};

  const boneList = new VirtualList({
    rowHeight: 24,
    overscan: 10,
    emptyText: boneCount > 0 ? 'No matching bones' : 'No skeleton',
    getKey: (entry) => String(entry.index),
    createRow: () => {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'ed-tree-toggle';
      toggle.tabIndex = -1;
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const row = toggle.parentElement;
        const boneIdx = Number.parseInt(row?.dataset?.vlistKey ?? '', 10);
        if (!Number.isInteger(boneIdx)) return;
        if (collapsedBones.has(boneIdx)) collapsedBones.delete(boneIdx);
        else collapsedBones.add(boneIdx);
        syncBones();
      });

      const label = document.createElement('span');
      label.className = 'ed-list-name ed-tree-label';

      const idxBadge = document.createElement('span');
      idxBadge.className = 'ed-tree-idx';

      const sbBadge = document.createElement('span');
      sbBadge.className = 'ed-tree-sb-badge ed-hidden';
      sbBadge.textContent = 'SB';
      sbBadge.title = 'Spring Bone Chain Root';

      const row = document.createElement('div');
      row.className = 'ed-list-item ed-vlist-row ed-tree-row';
      row.append(toggle, label, sbBadge, idxBadge);
      return row;
    },
    renderRow: (rowEl, entry) => {
      rowEl.style.paddingLeft = `${6 + entry.depth * 12}px`;
      const isSearching = Boolean((editor.boneSearchQuery || '').trim());
      rowEl.classList.toggle('is-ancestor', isSearching && !entry.isMatch);
      rowEl.classList.toggle('is-match', isSearching && entry.isMatch);

      const springRole = editor.getBoneSpringRole?.(entry.index) || null;
      rowEl.classList.toggle('is-spring-root', springRole === 'root');
      rowEl.classList.toggle('is-spring-member', springRole === 'member');

      const toggle = rowEl.children[0];
      const label = rowEl.children[1];
      const sbBadge = rowEl.children[2];
      const idxBadge = rowEl.children[3];
      if (toggle) {
        toggle.textContent = entry.hasChildren ? (entry.isCollapsed ? '▸' : '▾') : '';
        toggle.classList.toggle('is-empty', !entry.hasChildren);
        toggle.title = entry.hasChildren ? (entry.isCollapsed ? 'Expand' : 'Collapse') : '';
      }
      if (label) {
        label.textContent = entry.name;
      }
      if (sbBadge) {
        sbBadge.classList.toggle('ed-hidden', springRole !== 'root');
      }
      rowEl.title = `[${entry.index}] ${bonePaths[entry.index] || entry.name}`;
      if (idxBadge) {
        idxBadge.textContent = String(entry.index);
      }
    },
    onSelect: (entry) => {
      if (typeof editor.selectBone === 'function') {
        editor.selectBone(entry.index);
      } else {
        editor.selectedBoneIndex = entry.index;
        boneList.setSelectedKey(entry.index);
      }
    },
  });

  const estimateBoneRowWidth = (entry) => {
    let textW = 0;
    const name = entry.name || '';
    for (let i = 0; i < name.length; i++) {
      textW += name.charCodeAt(i) > 0x7f ? 12 : 7;
    }
    const idxW = String(entry.index).length * 6.5;
    const sbW = editor.getBoneSpringRole?.(entry.index) === 'root' ? 24 : 0;
    // paddingLeft (6 + depth*12) + toggle (14) + gaps (4+4) + text + sbBadge + idx + paddingRight (14)
    return 6 + entry.depth * 12 + 14 + 8 + textW + sbW + idxW + 14;
  };

  syncBones = () => {
    const rows = flattenSkeletonTree(skeleton, {
      collapsed: collapsedBones,
      query: editor.boneSearchQuery || '',
    });
    let maxRowW = 0;
    for (let i = 0; i < rows.length; i++) {
      const w = estimateBoneRowWidth(rows[i]);
      if (w > maxRowW) maxRowW = w;
    }
    boneList.setContentMinWidth(maxRowW);
    boneList.selectedKey = editor.selectedBoneIndex == null ? null : String(editor.selectedBoneIndex);
    boneList.setItems(rows);
  };

  let boneSearchTimer = 0;
  const applyBoneSearch = (revealSelected = false) => {
    if (revealSelected && editor.selectedBoneIndex != null) {
      expandAncestorsOfBone(skeleton, editor.selectedBoneIndex, collapsedBones);
    }
    syncBones();
    if (revealSelected && editor.selectedBoneIndex != null) {
      boneList.scrollToKey(editor.selectedBoneIndex, { align: 'center' });
    }
  };

  boneSearchInput.addEventListener('input', () => {
    const prevEmpty = !(editor.boneSearchQuery || '').trim();
    editor.boneSearchQuery = boneSearchInput.value.trim().toLowerCase();
    const nowEmpty = !editor.boneSearchQuery;
    const cleared = !prevEmpty && nowEmpty;
    if (boneSearchTimer) clearTimeout(boneSearchTimer);
    if (boneCount <= 500 || cleared) {
      applyBoneSearch(cleared);
    } else {
      boneSearchTimer = setTimeout(() => {
        boneSearchTimer = 0;
        applyBoneSearch(false);
      }, 60);
    }
  });

  const boneSearchWrap = wrapSearchWithClear(boneSearchInput, () => {
    if (boneSearchTimer) {
      clearTimeout(boneSearchTimer);
      boneSearchTimer = 0;
    }
    const hadQuery = Boolean((editor.boneSearchQuery || '').trim());
    editor.boneSearchQuery = '';
    applyBoneSearch(hadQuery);
  });

  const skeletonPane = el('div', { className: 'ed-anim-clips ed-anim-skeleton' },
    boneSearchWrap.wrap,
    boneList.el
  );

  // === Tab 3: Meshes & Materials ===
  const meshInfo = collectModelSubMeshes(editor.glbAsset);
  const meshSummary = el('div', {
    className: 'ed-mesh-summary',
    text: `SubMeshes: ${meshInfo.subMeshCount}  ·  Materials: ${meshInfo.materialCount}`,
  });

  const meshSearchInput = el('input', {
    type: 'text',
    className: 'ed-input',
    placeholder: `Search ${meshInfo.subMeshCount} submeshes...`,
    value: editor.meshSearchQuery || '',
  });

  const meshList = new VirtualList({
    rowHeight: 42,
    overscan: 6,
    emptyText: meshInfo.subMeshCount > 0 ? 'No matching submeshes' : 'No meshes',
    getKey: (entry) => entry.key,
    createRow: () => {
      const nameEl = document.createElement('span');
      nameEl.className = 'ed-mesh-name';
      const idxEl = document.createElement('span');
      idxEl.className = 'ed-tree-idx';
      const topRow = document.createElement('div');
      topRow.className = 'ed-mesh-row-top';
      topRow.append(nameEl, idxEl);

      const matEl = document.createElement('span');
      matEl.className = 'ed-mesh-mat-tag';
      const triEl = document.createElement('span');
      triEl.className = 'ed-mesh-tri';
      const subRow = document.createElement('div');
      subRow.className = 'ed-mesh-row-sub';
      subRow.append(matEl, triEl);

      const row = document.createElement('div');
      row.className = 'ed-list-item ed-vlist-row ed-mesh-row';
      row.append(topRow, subRow);
      return row;
    },
    renderRow: (rowEl, entry) => {
      const topRow = rowEl.children[0];
      const subRow = rowEl.children[1];
      if (topRow) {
        topRow.children[0].textContent = entry.name;
        topRow.children[1].textContent = `#${entry.index}`;
      }
      if (subRow) {
        subRow.children[0].textContent = entry.materialName;
        subRow.children[1].textContent = `${entry.triangleCount.toLocaleString()} tris`;
      }
      rowEl.title = `[#${entry.index}] ${entry.name}\nMaterial: ${entry.materialName}\nTriangles: ${entry.triangleCount}`;
    },
    onSelect: (entry) => {
      if (typeof editor.selectSubMesh === 'function') {
        editor.selectSubMesh(entry.key);
      } else {
        editor.selectedSubMeshKey = entry.key;
        meshList.setSelectedKey(entry.key);
      }
    },
  });

  const syncMeshes = (revealSelected = false) => {
    const q = (editor.meshSearchQuery || '').trim().toLowerCase();
    const filtered = q
      ? meshInfo.subMeshes.filter((m) => m.lower.includes(q))
      : meshInfo.subMeshes;
    meshList.selectedKey = editor.selectedSubMeshKey == null ? null : String(editor.selectedSubMeshKey);
    meshList.setItems(filtered);
    if (revealSelected && editor.selectedSubMeshKey != null) {
      meshList.scrollToKey(editor.selectedSubMeshKey, { align: 'center' });
    }
  };

  meshSearchInput.addEventListener('input', () => {
    const prevEmpty = !(editor.meshSearchQuery || '').trim();
    editor.meshSearchQuery = meshSearchInput.value.trim().toLowerCase();
    const cleared = !prevEmpty && !editor.meshSearchQuery;
    syncMeshes(cleared);
  });

  const meshSearchWrap = wrapSearchWithClear(meshSearchInput, () => {
    const hadQuery = Boolean((editor.meshSearchQuery || '').trim());
    editor.meshSearchQuery = '';
    syncMeshes(hadQuery);
  });

  const meshPane = el('div', { className: 'ed-anim-clips ed-anim-meshes' },
    meshSummary,
    meshSearchWrap.wrap,
    meshList.el
  );

  // === Vertical Tab Rail ===
  const clipTabBtn = el('button', {
    type: 'button',
    className: 'ed-vtab-btn',
    title: 'Animation Clips',
    'aria-label': 'Animation Clips',
    onClick: () => setActiveTab('clips'),
  }, createIcon('clips', 15));

  const skeletonTabBtn = el('button', {
    type: 'button',
    className: 'ed-vtab-btn',
    title: 'Skeleton Tree',
    'aria-label': 'Skeleton Tree',
    onClick: () => setActiveTab('skeleton'),
  }, createIcon('skeleton', 15));

  const meshTabBtn = el('button', {
    type: 'button',
    className: 'ed-vtab-btn',
    title: 'Meshes & Materials',
    'aria-label': 'Meshes & Materials',
    onClick: () => setActiveTab('mesh'),
  }, createIcon('mesh', 15));

  const showAnimTabs = typeof editor.hasAnimationTabs === 'function'
    ? editor.hasAnimationTabs()
    : Boolean(editor.glbAsset?.skeletons?.length > 0);

  const setActiveTab = (tab, { notifyEditor = true } = {}) => {
    let next = (tab === 'skeleton' || tab === 'mesh') ? tab : 'clips';
    if (!showAnimTabs && (next === 'clips' || next === 'skeleton')) {
      next = 'mesh';
    }
    clipTabBtn.classList.toggle('active', next === 'clips');
    skeletonTabBtn.classList.toggle('active', next === 'skeleton');
    meshTabBtn.classList.toggle('active', next === 'mesh');
    clipsPane.classList.toggle('ed-hidden', next !== 'clips');
    skeletonPane.classList.toggle('ed-hidden', next !== 'skeleton');
    meshPane.classList.toggle('ed-hidden', next !== 'mesh');
    if (next === 'clips') vlist.render();
    else if (next === 'skeleton') boneList.render();
    else meshList.render();
    if (notifyEditor) {
      if (typeof editor.setLeftTab === 'function') editor.setLeftTab(next);
      else editor.leftTab = next;
    } else {
      editor.leftTab = next;
    }
  };

  clipTabBtn.classList.toggle('ed-hidden', !showAnimTabs);
  skeletonTabBtn.classList.toggle('ed-hidden', !showAnimTabs);

  const tabRail = el('div', { className: 'ed-vtab-rail', role: 'tablist', 'aria-orientation': 'vertical' },
    clipTabBtn,
    skeletonTabBtn,
    meshTabBtn
  );
  const contentWrap = el('div', { className: 'ed-vtab-content' }, clipsPane, skeletonPane, meshPane);
  const rootEl = el('div', { className: 'ed-anim-left-shell' }, tabRail, contentWrap);

  container.appendChild(rootEl);
  syncItems();
  syncBones();
  syncMeshes();
  setActiveTab(editor.leftTab || (showAnimTabs ? 'clips' : 'mesh'), { notifyEditor: false });

  return {
    syncItems,
    syncBones,
    syncMeshes,
    setActiveTab,
    refreshVisible() {
      vlist.setSelectedKey(editor.selectedClipName);
      vlist.render();
      boneList.setSelectedKey(editor.selectedBoneIndex);
      boneList.render();
      meshList.setSelectedKey(editor.selectedSubMeshKey);
      meshList.render();
    },
    isMounted() {
      return rootEl.parentElement === container;
    },
    dispose() {
      if (searchTimer) clearTimeout(searchTimer);
      if (boneSearchTimer) clearTimeout(boneSearchTimer);
      vlist.dispose();
      boneList.dispose();
      meshList.dispose();
    },
  };
}

function formatVec(arr, offset, len, digits = 3) {
  if (!arr || arr.length < offset + len) return '-';
  const parts = [];
  for (let i = 0; i < len; i++) {
    parts.push(Number(arr[offset + i] ?? 0).toFixed(digits));
  }
  return `[${parts.join(', ')}]`;
}

function renderBonePropertiesRightPanel(container, editor) {
  const skel = editor.glbAsset?.skeletons?.[0] || null;
  const boneIdx = editor.selectedBoneIndex;
  const boneCount = skel?.boneCount ?? skel?.parentIndices?.length ?? 0;

  if (!skel || !Number.isInteger(boneIdx) || boneIdx < 0 || boneIdx >= boneCount) {
    container.appendChild(createSection('Bone Properties',
      el('div', { className: 'ed-hint', text: '请在左侧骨骼树中选择一根骨骼，以查看属性并配置 Spring Bone Chain。' })
    ));
    return;
  }

  const boneName = skel.jointNames?.[boneIdx] || `Bone_${boneIdx}`;
  const paths = buildBonePathList(skel);
  const fullPath = paths[boneIdx] || boneName;
  const rawParent = skel.parentIndices?.[boneIdx] ?? INVALID_PARENT;
  const parentValid = rawParent >= 0 && rawParent !== INVALID_PARENT && rawParent < boneCount && rawParent !== boneIdx;
  const parentText = parentValid
    ? `[${rawParent}] ${skel.jointNames?.[rawParent] || `Bone_${rawParent}`}`
    : '(Root)';
  const depth = skel.depths?.[boneIdx] ?? 0;

  let directChildren = 0;
  for (let i = 0; i < boneCount; i++) {
    if (skel.parentIndices?.[i] === boneIdx && i !== boneIdx) directChildren++;
  }

  container.appendChild(createSection('Bone Properties',
    el('div', { className: 'ed-kv', text: `Index: ${boneIdx}` }),
    el('div', { className: 'ed-kv', text: `Name: ${boneName}` }),
    el('div', { className: 'ed-kv', text: `Path: ${fullPath}` }),
    el('div', { className: 'ed-kv', text: `Parent: ${parentText}` }),
    el('div', { className: 'ed-kv', text: `Depth: ${depth} · Children: ${directChildren}` }),
    el('div', { className: 'ed-kv', text: `Rest Pos: ${formatVec(skel.restPos, boneIdx * 3, 3)}` }),
    el('div', { className: 'ed-kv', text: `Rest Rot: ${formatVec(skel.restRot, boneIdx * 4, 4)}` }),
    el('div', { className: 'ed-kv', text: `Rest Scale: ${formatVec(skel.restScale, boneIdx * 3, 3)}` })
  ));

  const springCfg = editor.getSpringBoneChain?.(boneIdx) || null;
  const chainIndices = editor.getSpringChainDescendantIndices?.(boneIdx) || [boneIdx];
  const chainNames = chainIndices.map((idx) => skel.jointNames?.[idx] || `Bone_${idx}`);
  const chainPreviewText = chainNames.length <= 6
    ? chainNames.join(' → ')
    : `${chainNames.slice(0, 5).join(' → ')} → … (${chainNames.length} bones)`;

  const springRole = editor.getBoneSpringRole?.(boneIdx);
  const springChildren = [
    createFieldRow('Enable Spring Bone Chain', createCheckbox(Boolean(springCfg), (checked) => {
      editor.setSpringBoneChain(boneIdx, checked ? { enabled: true } : null, { refreshRight: true });
    })),
  ];

  if (!springCfg && springRole === 'member') {
    springChildren.push(el('div', {
      className: 'ed-hint',
      text: '该骨骼当前位于上层 Spring Bone Chain 的影响范围内。也可以将其单独设为新链起点以覆盖局部参数。',
    }));
  }

  if (springCfg) {
    const updateParam = (key, value) => {
      const cur = editor.getSpringBoneChain(boneIdx);
      if (!cur) return;
      editor.setSpringBoneChain(boneIdx, { ...cur, [key]: value }, { refreshRight: false });
    };

    springChildren.push(
      el('div', { className: 'ed-chain-preview', text: `Chain (${chainIndices.length}): ${chainPreviewText}` }),
      createFieldRow('Weight', createNumberInput(springCfg.weight, { step: 0.05, min: 0, max: 1, onChange: (v) => updateParam('weight', v) })),
      createFieldRow('Stiffness', createNumberInput(springCfg.stiffness, { step: 0.02, min: 0, max: 1, onChange: (v) => updateParam('stiffness', v) })),
      createFieldRow('Drag', createNumberInput(springCfg.drag, { step: 0.02, min: 0, max: 1, onChange: (v) => updateParam('drag', v) })),
      createFieldRow('Gravity Scale', createNumberInput(springCfg.gravityScale, { step: 0.1, min: -5, max: 5, onChange: (v) => updateParam('gravityScale', v) })),
      createFieldRow('Wind Scale', createNumberInput(springCfg.windScale, { step: 0.1, min: 0, max: 5, onChange: (v) => updateParam('windScale', v) })),
      createFieldRow('Max Angle (°)', createNumberInput(springCfg.maxAngleDeg, { step: 1, min: 0, max: 180, onChange: (v) => updateParam('maxAngleDeg', v) })),
      createFieldRow('Tail End Offset', createNumberInput(springCfg.tailEndOffset, { step: 0.02, min: 0, max: 2, onChange: (v) => updateParam('tailEndOffset', v) })),
      createFieldRow('Radius', createNumberInput(springCfg.radius, { step: 0.01, min: 0, max: 1, onChange: (v) => updateParam('radius', v) })),
      el('div', { className: 'ed-toolbar-row' },
        createButton('Reset Defaults', () => editor.setSpringBoneChain(boneIdx, { enabled: true }, { refreshRight: true }))
      ),
      el('div', {
        className: 'ed-hint',
        text: '开启后以当前骨骼为根向下驱动 GPU SpringBone 物理链（如尾巴、头发、披风）。请使用顶部 Save Resource 统一保存至 *.model.json。',
      })
    );
  }

  container.appendChild(createSection('Spring Bone Chain (*.model.json)', ...springChildren));
}

function renderMeshPropertiesRightPanel(container, editor) {
  const info = collectModelSubMeshes(editor.glbAsset);
  const selected = editor.selectedSubMeshKey != null
    ? info.subMeshes.find((m) => m.key === editor.selectedSubMeshKey) || null
    : null;

  const skelBones = editor.glbAsset?.skeletons?.[0]?.boneCount ?? 0;
  const clipCount = editor.allClipNames?.length ?? 0;

  container.appendChild(createSection('Model Overview',
    el('div', { className: 'ed-kv', text: `Asset: ${editor.targetObject?.vfsPath || editor.glbAsset?.path || '-'}` }),
    el('div', { className: 'ed-kv', text: `SubMeshes: ${info.subMeshCount}` }),
    el('div', { className: 'ed-kv', text: `Materials: ${info.materialCount}` }),
    el('div', { className: 'ed-kv', text: `Vertices: ${info.totalVertices.toLocaleString()}` }),
    el('div', { className: 'ed-kv', text: `Triangles: ${info.totalTriangles.toLocaleString()}` }),
    el('div', { className: 'ed-kv', text: `Bones: ${skelBones} · Clips: ${clipCount}` })
  ));

  if (!selected) {
    container.appendChild(createSection('SubMesh & Material',
      el('div', { className: 'ed-hint', text: '在左侧 Mesh 列表中点击任意子模型查看其材质详情。' })
    ));
    return;
  }

  const mat = selected.material;
  const matChildren = [
    el('div', { className: 'ed-kv', text: `SubMesh: [#${selected.index}] ${selected.name}` }),
    el('div', { className: 'ed-kv', text: `Triangles: ${selected.triangleCount.toLocaleString()} (${selected.indexCount.toLocaleString()} idx)` }),
    el('div', { className: 'ed-kv', text: `Skinned: ${selected.isSkinned ? 'Yes' : 'No'}` }),
    el('div', { className: 'ed-prop-divider' }),
    el('div', { className: 'ed-kv', text: `Material: ${selected.materialName}` }),
  ];

  if (mat) {
    const rs = mat.renderState || {};
    const p = mat.params || {};
    matChildren.push(
      el('div', { className: 'ed-kv', text: `Alpha Mode: ${rs.alphaMode || 'opaque'} · DoubleSided: ${rs.doubleSided ? 'Yes' : 'No'}` }),
      el('div', { className: 'ed-kv', text: `BaseColor: ${formatVec(p.baseColor, 0, 4, 2)}` }),
      el('div', { className: 'ed-kv', text: `Metallic: ${Number(p.metallic ?? 0).toFixed(2)} · Roughness: ${Number(p.roughness ?? 0).toFixed(2)}` })
    );
    const texNames = Object.entries(mat.textures || {})
      .filter(([, tex]) => Boolean(tex))
      .map(([slot]) => slot);
    if (texNames.length > 0) {
      matChildren.push(el('div', { className: 'ed-kv', text: `Textures: ${texNames.join(', ')}` }));
    }
  }

  container.appendChild(createSection('SubMesh & Material', ...matChildren));
}

export function renderAnimRightPanel(container, editor) {
  container.innerHTML = '';

  if (editor.leftTab === 'skeleton') {
    renderBonePropertiesRightPanel(container, editor);
    return;
  }
  if (editor.leftTab === 'mesh') {
    renderMeshPropertiesRightPanel(container, editor);
    return;
  }

  const clipName = editor.selectedClipName || '-';
  const cfg = editor.getCurrentRootMotionConfig();
  const skel = editor.glbAsset?.skeletons?.[0];
  const boneOptions = (skel?.jointNames || ['Bone_0']).map((name, idx) => ({
    value: name,
    label: `[${idx}] ${name}`,
  }));

  const updateCfg = (patch) => {
    editor.applyRootMotionConfig({ ...cfg, ...patch });
  };

  const refSpeed = editor.previewAnim?.currentClip?.rootMotionTrack?.refSpeed ?? 0;
  const rmChildren = [
    el('div', { className: 'ed-kv', text: `Clip: ${clipName}` }),
    createFieldRow('Enabled', createCheckbox(cfg.enabled, (v) => updateCfg({ enabled: v }))),
  ];

  if (cfg.enabled) {
    rmChildren.push(
      createFieldRow('Extract Mode', createSelect(
        ['FULL_3D', 'XZ_ONLY', 'XZ_YAW'],
        cfg.mode,
        (v) => updateCfg({ mode: v })
      )),
      createFieldRow('Root Bone', createSelect(
        boneOptions,
        typeof cfg.rootBone === 'number' ? (skel?.jointNames?.[cfg.rootBone] ?? boneOptions[0]?.value) : cfg.rootBone,
        (v) => updateCfg({ rootBone: v })
      )),
      createFieldRow('Use Gravity', createCheckbox(cfg.useGravity, (v) => updateCfg({ useGravity: v }))),
      ...(cfg.mode === 'XZ_ONLY'
        ? [createFieldRow('Bake Root Rot → Children', createCheckbox(Boolean(cfg.bakeRootRotToChildren), (v) => updateCfg({ bakeRootRotToChildren: v })))]
        : []),
      el('div', { className: 'ed-kv', text: `Ref Speed (1x): ${refSpeed.toFixed(2)} m/s` })
    );
  } else {
    rmChildren.push(
      createFieldRow('Bake Root Rot → Children', createCheckbox(Boolean(cfg.bakeRootRotToChildren), (v) => updateCfg({ bakeRootRotToChildren: v })))
    );
  }

  rmChildren.push(
    el('div', {
      className: 'ed-hint',
      text: '开启后以 frame0 为基准剥离根骨并烘焙位移/步速轨道；具体用法（driveVelocity / speedMatch / distanceMatch）由 *.animSM.js 决定。保存后写入同目录 *.anim.json。',
    })
  );

  const rmSec = createSection('Root Motion (*.anim.json)', ...rmChildren);
  container.appendChild(rmSec);

  // Sync Markers 编辑与自动检测区（随 clip 一起写入 *.anim.json）
  const markers = editor.getCurrentSyncMarkers();
  const markerListEl = el('div', { className: 'ed-anim-marker-list' });
  if (markers.length === 0) {
    markerListEl.appendChild(el('div', { className: 'ed-kv', text: 'No sync markers (click Auto Detect or + foot_l / + foot_r)' }));
  } else {
    markers.forEach((m, idx) => {
      const jumpBtn = el('button', {
        type: 'button',
        className: `ed-anim-marker-jump ${m.name === 'foot_r' ? 'is-r' : 'is-l'}`,
        text: `${m.name} @ ${m.at.toFixed(3)}`,
        title: 'Click to seek to this marker frame',
        onClick: () => editor.seekToNormalizedTime(m.at),
      });
      const delBtn = el('button', {
        type: 'button',
        className: 'ed-anim-marker-del',
        text: '×',
        title: 'Remove marker',
        onClick: () => editor.removeSyncMarker(idx),
      });
      markerListEl.appendChild(el('div', { className: 'ed-anim-marker-row' }, jumpBtn, delBtn));
    });
  }

  const syncSec = createSection('Sync Markers (*.anim.json)',
    el('div', { className: 'ed-toolbar-row' },
      createButton('Auto Detect Feet', () => editor.autoDetectFootSyncMarkers(), { variant: 'accent' }),
      createButton('+ foot_l', () => editor.addSyncMarkerAtCurrentTime('foot_l')),
      createButton('+ foot_r', () => editor.addSyncMarkerAtCurrentTime('foot_r'))
    ),
    markerListEl
  );
  container.appendChild(syncSec);

  const previewSec = createSection('In-Place Preview Controls',
    createFieldRow('Apply Root Motion', createCheckbox(editor.applyRootMotionPreview, (v) => {
      editor.applyRootMotionPreview = v;
      if (!v) editor.resetPreviewTransform();
    })),
    createFieldRow('Show 3D Trajectory', createCheckbox(editor.showTrajectory, (v) => {
      editor.showTrajectory = v;
      editor._rebuildTrajectoryLines();
    })),
    el('div', { className: 'ed-toolbar-row' },
      createButton('Reset Pos', () => editor.resetPreviewTransform())
    ),
    el('div', {
      className: 'ed-hint',
      text: '所有 Root Motion / Sync Markers / Spring Bone 修改请通过顶部 Save Resource 统一保存。',
    })
  );
  container.appendChild(previewSec);
}

export function renderAnimBottomTimeline(container, editor) {
  container.innerHTML = '';
  const anim = editor.previewAnim;
  const duration = anim?.currentClip?.duration || 0;

  const playBtn = createButton(anim?.playing ? 'Pause' : 'Play', () => {
    if (!editor.previewAnim) return;
    editor.previewAnim.playing = !editor.previewAnim.playing;
    playBtn.textContent = editor.previewAnim.playing ? 'Pause' : 'Play';
  });

  const slider = el('input', {
    type: 'range',
    className: 'ed-slider',
    min: 0,
    max: Math.max(0.001, duration),
    step: 0.005,
    value: 0,
  });
  slider.addEventListener('input', () => {
    if (!editor.previewAnim) return;
    editor.previewAnim.playing = false;
    playBtn.textContent = 'Play';
    editor.previewAnim.clipATime = Number.parseFloat(slider.value) || 0;
  });

  const timeLabel = el('span', { className: 'ed-time-label', text: `0.00s / ${duration.toFixed(2)}s` });

  const speedSel = createSelect(
    [
      { value: '0.25', label: '0.25x' },
      { value: '0.5', label: '0.5x' },
      { value: '1', label: '1.0x' },
      { value: '1.5', label: '1.5x' },
      { value: '2', label: '2.0x' },
    ],
    String(editor.speed),
    (v) => {
      editor.speed = Number.parseFloat(v) || 1.0;
      if (editor.previewAnim) editor.previewAnim.speed = editor.speed;
    }
  );

  const loopChk = createCheckbox(editor.loop, (v) => {
    editor.loop = v;
    if (editor.previewAnim) editor.previewAnim.loop = v;
  });

  const markers = editor.getCurrentSyncMarkers();
  const markerTrack = el('div', { className: 'ed-timeline-markers' });
  for (const m of markers) {
    const tick = el('button', {
      type: 'button',
      className: `ed-timeline-tick ${m.name === 'foot_r' ? 'is-r' : 'is-l'}`,
      style: { left: `${(m.at * 100).toFixed(2)}%` },
      title: `${m.name} @ ${m.at.toFixed(3)} (click to seek)`,
      onClick: () => {
        playBtn.textContent = 'Play';
        editor.seekToNormalizedTime(m.at);
      },
    });
    markerTrack.appendChild(tick);
  }
  const sliderWrap = el('div', { className: 'ed-timeline-slider-wrap' }, markerTrack, slider);

  const bar = el('div', { className: 'ed-timeline' },
    playBtn,
    sliderWrap,
    timeLabel,
    el('span', { className: 'ed-label-inline', text: 'Speed' }),
    speedSel,
    el('span', { className: 'ed-label-inline', text: 'Loop' }),
    loopChk
  );
  container.appendChild(bar);

  return {
    syncTime(inst) {
      const dur = inst?.currentClip?.duration || 0;
      if (dur <= 1e-5) return;
      const t = inst.loop ? (((inst.clipATime % dur) + dur) % dur) : Math.min(dur, Math.max(0, inst.clipATime));
      if (document.activeElement !== slider) {
        slider.max = String(dur);
        slider.value = String(t);
      }
      timeLabel.textContent = `${t.toFixed(2)}s / ${dur.toFixed(2)}s`;
    },
  };
}
