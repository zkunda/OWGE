/**
 * AnimationPanels：原地动画编辑器的左侧动作列表、右侧 Root Motion 属性面板与底部时间轴。
 */

import {
  el,
  createSection,
  createFieldRow,
  createCheckbox,
  createSelect,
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

      const row = document.createElement('div');
      row.className = 'ed-list-item ed-vlist-row ed-tree-row';
      row.append(toggle, label, idxBadge);
      return row;
    },
    renderRow: (rowEl, entry) => {
      rowEl.style.paddingLeft = `${6 + entry.depth * 12}px`;
      const isSearching = Boolean((editor.boneSearchQuery || '').trim());
      rowEl.classList.toggle('is-ancestor', isSearching && !entry.isMatch);
      rowEl.classList.toggle('is-match', isSearching && entry.isMatch);

      const toggle = rowEl.children[0];
      const label = rowEl.children[1];
      const idxBadge = rowEl.children[2];
      if (toggle) {
        toggle.textContent = entry.hasChildren ? (entry.isCollapsed ? '▸' : '▾') : '';
        toggle.classList.toggle('is-empty', !entry.hasChildren);
        toggle.title = entry.hasChildren ? (entry.isCollapsed ? 'Expand' : 'Collapse') : '';
      }
      if (label) {
        label.textContent = entry.name;
        label.title = `[${entry.index}] ${entry.name}`;
      }
      if (idxBadge) {
        idxBadge.textContent = String(entry.index);
      }
    },
    onSelect: (entry) => {
      editor.selectedBoneIndex = entry.index;
      boneList.setSelectedKey(entry.index);
    },
  });

  const estimateBoneRowWidth = (entry) => {
    let textW = 0;
    const name = entry.name || '';
    for (let i = 0; i < name.length; i++) {
      textW += name.charCodeAt(i) > 0x7f ? 12 : 7;
    }
    const idxW = String(entry.index).length * 6.5;
    // paddingLeft (6 + depth*12) + toggle (14) + gaps (4+4) + text + idx + paddingRight (14)
    return 6 + entry.depth * 12 + 14 + 8 + textW + idxW + 14;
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

  const setActiveTab = (tab) => {
    const next = tab === 'skeleton' ? 'skeleton' : 'clips';
    editor.leftTab = next;
    clipTabBtn.classList.toggle('active', next === 'clips');
    skeletonTabBtn.classList.toggle('active', next === 'skeleton');
    clipsPane.classList.toggle('ed-hidden', next !== 'clips');
    skeletonPane.classList.toggle('ed-hidden', next !== 'skeleton');
    if (next === 'clips') vlist.render();
    else boneList.render();
  };

  const tabRail = el('div', { className: 'ed-vtab-rail', role: 'tablist', 'aria-orientation': 'vertical' },
    clipTabBtn,
    skeletonTabBtn
  );
  const contentWrap = el('div', { className: 'ed-vtab-content' }, clipsPane, skeletonPane);
  const rootEl = el('div', { className: 'ed-anim-left-shell' }, tabRail, contentWrap);

  container.appendChild(rootEl);
  syncItems();
  syncBones();
  setActiveTab(editor.leftTab || 'clips');

  return {
    syncItems,
    syncBones,
    setActiveTab,
    refreshVisible() {
      vlist.setSelectedKey(editor.selectedClipName);
      vlist.render();
      boneList.setSelectedKey(editor.selectedBoneIndex);
      boneList.render();
    },
    isMounted() {
      return rootEl.parentElement === container;
    },
    dispose() {
      if (searchTimer) clearTimeout(searchTimer);
      if (boneSearchTimer) clearTimeout(boneSearchTimer);
      vlist.dispose();
      boneList.dispose();
    },
  };
}

export function renderAnimRightPanel(container, editor) {
  container.innerHTML = '';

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
      createButton('Reset Pos', () => editor.resetPreviewTransform()),
      createButton('Save .anim.json', () => editor.save({ overwriteVfs: true }), { variant: 'primary' })
    )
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
