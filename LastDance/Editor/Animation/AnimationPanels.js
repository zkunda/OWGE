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
} from '../Core/UIKit.js';

export function renderAnimLeftPanel(container, editor) {
  container.innerHTML = '';

  const searchInput = el('input', {
    type: 'text',
    className: 'ed-input',
    placeholder: `Search ${editor.allClipNames.length} clips...`,
    value: editor.searchQuery,
  });
  searchInput.addEventListener('input', () => {
    editor.searchQuery = searchInput.value.trim().toLowerCase();
    renderClipList();
  });

  const listEl = el('div', { className: 'ed-list ed-list-tall' });

  const isModified = (name) => {
    for (const m of editor.modifiedBySource.values()) {
      if (m.has(name)) return true;
    }
    return false;
  };

  const renderClipList = () => {
    listEl.innerHTML = '';
    const q = editor.searchQuery;
    let shown = 0;
    const MAX_RENDER = 300;

    for (let i = 0; i < editor.allClipNames.length; i++) {
      const name = editor.allClipNames[i];
      if (q && !name.toLowerCase().includes(q)) continue;
      if (shown >= MAX_RENDER) {
        listEl.appendChild(el('div', {
          className: 'ed-muted',
          text: `... narrow search to view more (${editor.allClipNames.length} total)`,
        }));
        break;
      }
      shown++;
      const selected = name === editor.selectedClipName;
      const mod = isModified(name);
      listEl.appendChild(el('div', {
        className: `ed-list-item${selected ? ' selected' : ''}`,
        onClick: () => editor.selectClip(name),
      },
        el('span', { className: 'ed-list-name', text: mod ? `${name} *` : name })
      ));
    }
  };

  renderClipList();
  container.appendChild(createSection('Animation Clips', searchInput, listEl));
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

  const rmSec = createSection('Root Motion (animation.extras)',
    el('div', { className: 'ed-kv', text: `Clip: ${clipName}` }),
    createFieldRow('Enabled', createCheckbox(cfg.enabled, (v) => updateCfg({ enabled: v }))),
    createFieldRow('Mode', createSelect(
      ['FULL_3D', 'XZ_ONLY', 'XZ_YAW', 'NONE'],
      cfg.enabled ? cfg.mode : 'NONE',
      (v) => updateCfg({ enabled: v !== 'NONE', mode: v })
    )),
    createFieldRow('Root Bone', createSelect(
      boneOptions,
      typeof cfg.rootBone === 'number' ? (skel?.jointNames?.[cfg.rootBone] ?? boneOptions[0]?.value) : cfg.rootBone,
      (v) => updateCfg({ rootBone: v })
    )),
    createFieldRow('Use Gravity', createCheckbox(cfg.useGravity, (v) => updateCfg({ useGravity: v }))),
    el('div', { className: 'ed-hint', text: '以 frame0 为基准剥离根骨位移/旋转并锁回 GPU 帧表；保存后无损写入 .glb 的 animation.extras.rootMotion。' })
  );
  container.appendChild(rmSec);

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
      createButton('Save .glb', () => editor.save({ overwriteVfs: false }), { variant: 'primary' })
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

  const bar = el('div', { className: 'ed-timeline' },
    playBtn,
    slider,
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
