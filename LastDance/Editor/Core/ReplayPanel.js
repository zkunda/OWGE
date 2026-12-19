/**
 * ReplayPanel：渲染在编辑器底部 `#ed-bottom` 的回放时间轴与帧检查器。
 */

import { el, createButton } from './UIKit.js';

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  return `${s.toFixed(2)}s`;
}

export function renderReplayPanel(container, replayCtrl, { onExit, onFrameChange } = {}) {
  if (!container || !replayCtrl) return { update() {}, dispose() {} };
  container.innerHTML = '';
  container.classList.remove('ed-hidden');

  const playBtn = createButton('▶ Play', () => {
    replayCtrl.togglePlay();
    update();
    onFrameChange?.();
  }, { variant: 'primary' });
  const prevBtn = createButton('◀ -1f', () => {
    replayCtrl.step(-1);
    update();
    onFrameChange?.();
  });
  const nextBtn = createButton('+1f ▶', () => {
    replayCtrl.step(1);
    update();
    onFrameChange?.();
  });
  const exitBtn = createButton('Exit Replay', () => {
    onExit?.();
  });

  const speedSel = el('select', {
    className: 'ed-btn ed-replay-speed',
    onChange: (e) => {
      replayCtrl.setSpeed(Number(e.target.value) || 1);
      update();
    },
  },
    el('option', { value: '0.1', text: '0.1x' }),
    el('option', { value: '0.25', text: '0.25x' }),
    el('option', { value: '0.5', text: '0.5x' }),
    el('option', { value: '1', text: '1.0x' })
  );
  speedSel.value = String(replayCtrl.speed);

  const timeLabel = el('span', { className: 'ed-replay-time' });
  const slider = el('input', {
    type: 'range',
    className: 'ed-replay-slider',
    min: '0',
    max: String(Math.max(0, replayCtrl.frameCount - 1)),
    step: '1',
    value: String(replayCtrl.frameIndex),
    onInput: (e) => {
      replayCtrl.pause();
      replayCtrl.seekFrame(Number(e.target.value) || 0);
      update();
      onFrameChange?.();
    },
  });

  const root = el('div', { className: 'ed-replay-panel' },
    el('div', { className: 'ed-replay-toolbar' },
      el('div', { className: 'ed-replay-controls' },
        prevBtn,
        playBtn,
        nextBtn,
        speedSel,
        timeLabel
      ),
      exitBtn
    ),
    el('div', { className: 'ed-replay-track' }, slider)
  );

  container.appendChild(root);

  const onKeyDown = (e) => {
    const active = document.activeElement;
    if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable)) return;
    if (e.code === 'Space') {
      e.preventDefault();
      replayCtrl.togglePlay();
      update();
      onFrameChange?.();
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      replayCtrl.step(e.shiftKey ? -5 : -1);
      update();
      onFrameChange?.();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      replayCtrl.step(e.shiftKey ? 5 : 1);
      update();
      onFrameChange?.();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  function update() {
    const s = replayCtrl.getSummary();
    playBtn.textContent = s.playing ? '⏸ Pause' : '▶ Play';
    slider.max = String(Math.max(0, s.frameCount - 1));
    slider.value = String(s.frameIndex);
    timeLabel.textContent = `Frame ${s.frameIndex + 1} / ${Math.max(1, s.frameCount)}  ·  ${fmtTime(s.timeSec)} / ${fmtTime(s.durationSec)}`;
  }

  update();

  return {
    update,
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      container.innerHTML = '';
      container.classList.add('ed-hidden');
    },
  };
}
