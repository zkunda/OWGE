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

export function renderAnimLeftPanel(container, editor) {
  container.innerHTML = '';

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
  searchInput.addEventListener('input', () => {
    editor.searchQuery = searchInput.value.trim().toLowerCase();
    if (searchTimer) clearTimeout(searchTimer);
    if (clipEntries.length <= 500) {
      syncItems();
    } else {
      searchTimer = setTimeout(() => {
        searchTimer = 0;
        syncItems();
      }, 60);
    }
  });

  const section = createSection('Animation Clips', searchInput, vlist.el);
  container.appendChild(section);
  syncItems();

  return {
    syncItems,
    refreshVisible() {
      vlist.setSelectedKey(editor.selectedClipName);
      vlist.render();
    },
    isMounted() {
      return section.parentElement === container;
    },
    dispose() {
      if (searchTimer) clearTimeout(searchTimer);
      vlist.dispose();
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
