/**
 * AnimSMPanels：AnimSM 原地调试台的左侧（状态/断点/Montage）、右侧（实时混合栈/黑板参数）与底部（因果 Callstack Master-Detail）。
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

export function renderAnimSMLeftPanel(container, editor) {
  container.innerHTML = '';

  const sm = editor.animSM;
  const snap = sm ? sm.getDebugSnapshot() : null;

  const actionsRow = el('div', { className: 'ed-btn-row' },
    createButton('Reload', () => editor.reloadScript(), { variant: 'primary' }),
    createButton('ClipCatalog', () => editor.copyClipCatalog()),
    createButton('Reset Pos', () => editor.resetPreviewTransform())
  );

  const statesWrap = el('div', { className: 'ed-animsm-state-list' });
  const stateRows = new Map();

  if (snap) {
    const bpSet = new Set(snap.breakpoints);
    const detailsList = Array.isArray(snap.stateDetails) && snap.stateDetails.length > 0
      ? snap.stateDetails
      : snap.states.map((name) => ({ name, type: 'clip', clip: null, samples: null, rootMotion: 'NONE' }));

    for (const st of detailsList) {
      const sName = st.name;
      const nameBtn = el('button', {
        type: 'button',
        className: 'ed-animsm-state-btn',
        text: st.type === 'blend1d' ? `${sName}  [blend1d:${st.param || ''}]` : sName,
        title: 'Click to forceState()',
        onClick: () => {
          sm.forceState(sName, 0.12);
          editor.refreshDynamicPanels();
        },
      });
      const bpBtn = el('button', {
        type: 'button',
        className: `ed-animsm-bp-btn${bpSet.has(sName) ? ' is-on' : ''}`,
        text: '●',
        title: 'Toggle Breakpoint on Enter',
        onClick: (e) => {
          e.stopPropagation();
          const next = !sm.getBreakpoints().includes(sName);
          sm.setBreakpoint(sName, next);
          bpBtn.classList.toggle('is-on', next);
        },
      });

      const headRow = el('div', { className: 'ed-animsm-state-head' }, nameBtn, bpBtn);
      const metaWrap = el('div', { className: 'ed-animsm-state-meta' });
      if (st.type === 'blend1d' && Array.isArray(st.samples)) {
        for (const smp of st.samples) {
          const sampleRow = el('div', { className: 'ed-animsm-sample-row' },
            el('span', { className: 'ed-animsm-sample-val', text: String(smp.value) }),
            el('span', { className: 'ed-animsm-sample-clip', text: smp.clip || '-' })
          );
          if (smp.rootMotion && smp.rootMotion !== 'NONE') {
            const tag = smp.rootMotionUsage === 'DRIVE_VELOCITY' ? 'RM:Drive' : 'RM:Speed';
            sampleRow.appendChild(el('span', { className: 'ed-animsm-rm-tag', text: tag, title: `${smp.rootMotionUsage} (${smp.rootMotion})` }));
          }
          metaWrap.appendChild(sampleRow);
        }
      } else if (st.clip) {
        const clipRow = el('div', { className: 'ed-animsm-sample-row' },
          el('span', { className: 'ed-animsm-sample-clip', text: st.clip })
        );
        if (st.rootMotion && st.rootMotion !== 'NONE') {
          const tag = st.rootMotionUsage === 'DRIVE_VELOCITY' ? 'RM:Drive' : 'RM:Speed';
          clipRow.appendChild(el('span', { className: 'ed-animsm-rm-tag', text: tag, title: `${st.rootMotionUsage} (${st.rootMotion})` }));
        }
        metaWrap.appendChild(clipRow);
      }

      const row = el('div', {
        className: `ed-animsm-state-row${snap.activeState === sName ? ' is-active' : ''}`,
      }, headRow, metaWrap);
      statesWrap.appendChild(row);
      stateRows.set(sName, row);
    }
  }

  // Montage 快速试播
  const clipOpts = editor.allClipNames.length > 0 ? editor.allClipNames : ['(none)'];
  let selectedClip = clipOpts[0];
  const maskNames = ['fullBody', ...Array.from(sm?._boneMasks?.keys() || [])];
  let selectedSlot = maskNames[0];

  const montageSec = createSection('Montage Quick Test',
    createFieldRow('Clip', createSelect(clipOpts, selectedClip, (v) => { selectedClip = v; })),
    createFieldRow('Slot / Mask', createSelect(maskNames, selectedSlot, (v) => { selectedSlot = v; })),
    el('div', { className: 'ed-btn-row' },
      createButton('Play Montage', async () => {
        if (!sm || selectedClip === '(none)') return;
        try {
          await sm.playMontageAsync(selectedClip, {
            slot: selectedSlot === 'fullBody' ? 'fullBody' : selectedSlot,
            mask: selectedSlot === 'fullBody' ? null : selectedSlot,
            fadeIn: 0.08,
            fadeOut: 0.15,
          });
          editor.refreshDynamicPanels();
        } catch (err) {
          editor.app.setStatus(`Montage failed: ${err.message}`);
          console.error(err);
        }
      }, { variant: 'accent' }),
      createButton('Stop', () => {
        if (!sm) return;
        sm.stopMontage(selectedSlot === 'fullBody' ? 'fullBody' : selectedSlot, 0.1);
        editor.refreshDynamicPanels();
      })
    )
  );

  const pathLabel = el('div', { className: 'ed-kv', text: editor.animSMPath || '-' });
  container.appendChild(createSection('AnimSM Script', pathLabel, actionsRow));
  container.appendChild(createSection('States (Click = Force / ● = Break)', statesWrap));
  container.appendChild(montageSec);

  return {
    updateDynamic(nextSnap) {
      if (!nextSnap) return;
      for (const [sName, row] of stateRows.entries()) {
        row.classList.toggle('is-active', nextSnap.activeState === sName);
      }
    },
  };
}

export function renderAnimSMRightPanel(container, editor) {
  container.innerHTML = '';

  const sm = editor.animSM;
  const snap = sm ? sm.getDebugSnapshot() : null;

  const stackHeader = el('div', { className: 'ed-kv', text: 'GPU Base: 0/4' });
  const stackBody = el('div', { className: 'ed-animsm-stack-list' });
  container.appendChild(createSection('Live Blend Stack', stackHeader, stackBody));

  // Parameters Console
  const paramControls = new Map();
  const paramSec = createSection('Parameters (Blackboard)');
  if (snap && snap.params.length > 0) {
    for (const p of snap.params) {
      let ctrlEl = null;
      if (p.type === 'bool') {
        const cb = createCheckbox(Boolean(p.value), (v) => {
          sm.set(p.name, v, true);
          editor.refreshDynamicPanels();
        });
        paramControls.set(p.name, { type: 'bool', input: cb });
        ctrlEl = cb;
      } else if (p.type === 'trigger') {
        const btn = createButton('Trigger', () => {
          sm.trigger(p.name, true);
          editor.refreshDynamicPanels();
        }, { variant: 'accent' });
        paramControls.set(p.name, { type: 'trigger', btn });
        ctrlEl = btn;
      } else if (p.type === 'float' || p.type === 'int') {
        const min = p.min !== undefined ? p.min : 0;
        const max = p.max !== undefined ? p.max : 10;
        const step = p.type === 'int' ? 1 : Math.max(0.01, (max - min) / 100);
        const rangeInput = el('input', {
          type: 'range',
          className: 'ed-animsm-range',
          value: String(p.value),
          step: String(step),
          min: String(min),
          max: String(max),
        });
        const applyVal = (raw) => {
          const val = p.type === 'int' ? Math.round(Number(raw) || 0) : (Number(raw) || 0);
          sm.set(p.name, val, true);
          const actual = sm.get(p.name);
          numInput.value = p.type === 'int' ? String(Math.round(actual)) : Number(actual).toFixed(3);
          rangeInput.value = String(actual);
        };
        const numInput = createNumberInput(p.value, { step, min, max, onChange: applyVal });
        rangeInput.addEventListener('input', () => applyVal(rangeInput.value));

        const rowWrap = el('div', { className: 'ed-animsm-num-wrap' }, rangeInput, numInput);
        const fieldRow = createFieldRow(p.name, rowWrap);
        paramSec.appendChild(fieldRow);
        paramControls.set(p.name, { type: p.type, numInput, rangeInput });
        continue;
      } else {
        const txtInput = el('input', {
          type: 'text',
          className: 'ed-input',
          value: String(p.value ?? ''),
        });
        txtInput.addEventListener('change', () => sm.set(p.name, txtInput.value, true));
        paramControls.set(p.name, { type: 'string', input: txtInput });
        ctrlEl = txtInput;
      }

      if (ctrlEl) {
        paramSec.appendChild(createFieldRow(p.name, ctrlEl));
      }
    }
  } else {
    paramSec.appendChild(el('div', { className: 'ed-kv', text: 'No params declared' }));
  }
  container.appendChild(paramSec);

  const renderBar = (label, weight, metaText, cls = '') => {
    const pct = Math.round(Math.max(0, Math.min(1, weight)) * 100);
    return el('div', { className: `ed-animsm-bar-item ${cls}` },
      el('div', { className: 'ed-animsm-bar-head' },
        el('span', { text: label }),
        el('span', { className: 'ed-animsm-bar-meta', text: `${pct}%  ${metaText}` })
      ),
      el('div', { className: 'ed-animsm-bar-track' },
        el('div', { className: 'ed-animsm-bar-fill', style: { width: `${pct}%` } })
      )
    );
  };

  return {
    updateDynamic(nextSnap) {
      if (!nextSnap) return;
      const layerTag = nextSnap.activeLayer ? `Layer: ${nextSnap.activeLayer.clip}` : 'Layer: Off';
      stackHeader.textContent = `GPU Base: ${nextSnap.gpuBaseCount}/4  |  ${layerTag}`;
      stackBody.innerHTML = '';

      for (const item of nextSnap.stack) {
        const rateStr = item.playRate !== undefined ? ` ${Number(item.playRate).toFixed(2)}x` : '';
        const markerStr = item.marker ? ` [${item.marker}]` : '';
        const meta = `${item.time.toFixed(2)}s/${item.duration.toFixed(2)}s${rateStr}${markerStr} ${item.fadingOut ? '[Out]' : '[Act]'}`;
        stackBody.appendChild(renderBar(item.state, item.weight, meta, item.fadingOut ? 'is-out' : 'is-active'));
      }
      if (Array.isArray(nextSnap.activeClips) && nextSnap.activeClips.length > 0) {
        stackBody.appendChild(el('div', { className: 'ed-animsm-subhead', text: 'Active GPU Clips' }));
        for (const c of nextSnap.activeClips) {
          const rmBadge = c.rootMotion && c.rootMotion !== 'NONE'
            ? ` [${c.rootMotionUsage === 'DRIVE_VELOCITY' ? 'RM:Drive' : 'RM:Speed'}]`
            : '';
          const meta = `${c.time.toFixed(2)}s/${c.duration.toFixed(2)}s${rmBadge}`;
          stackBody.appendChild(renderBar(c.clip, c.weight, meta, 'is-clip'));
        }
      }
      if (nextSnap.fullBodyMontage) {
        const m = nextSnap.fullBodyMontage;
        const rmBadge = m.rootMotion && m.rootMotion !== 'NONE' ? ` [RM:${m.rootMotion}]` : '';
        stackBody.appendChild(renderBar(`Montage: ${m.clip}`, m.weight, `${m.time.toFixed(2)}s/${m.duration.toFixed(2)}s${rmBadge}`, 'is-montage'));
      }
      if (nextSnap.activeLayer) {
        const l = nextSnap.activeLayer;
        stackBody.appendChild(renderBar(`Layer: ${l.clip}`, l.weight, `${l.time.toFixed(2)}s`, 'is-layer'));
      }

      // 同步非手动焦点下的参数显示
      for (const p of nextSnap.params) {
        const ctrl = paramControls.get(p.name);
        if (!ctrl) continue;
        if (ctrl.type === 'bool') {
          ctrl.input.checked = Boolean(p.value);
        } else if ((ctrl.type === 'float' || ctrl.type === 'int') && document.activeElement !== ctrl.numInput && document.activeElement !== ctrl.rangeInput) {
          ctrl.numInput.value = String(Number(p.value).toFixed(ctrl.type === 'int' ? 0 : 2));
          ctrl.rangeInput.value = String(p.value);
        }
      }
    },
  };
}

export function renderAnimSMBottomCallstack(container, editor) {
  container.innerHTML = '';
  const sm = editor.animSM;

  const filters = { transition: true, force: true, montage: true, notify: true };
  let selectedSeq = null;
  let lastSeqSeen = -1;

  const pauseBtn = createButton(sm?.paused ? '▶ Resume' : '⏸ Pause', () => {
    if (!sm) return;
    sm.setPaused(!sm.paused);
    syncToolbar();
  }, { variant: 'accent' });

  const stepBtn = createButton('⏭ Step', () => {
    if (!sm) return;
    sm.setPaused(true);
    editor.stepOnce();
    syncToolbar();
  });

  const clearBtn = createButton('Clear', () => {
    sm?.clearCallstack();
    selectedSeq = null;
    lastSeqSeen = -1;
    syncList(true);
    renderDetail(null);
  });

  const mkFilterBtn = (label, keys) => {
    const btn = el('button', {
      type: 'button',
      className: 'ed-animsm-pill is-on',
      text: label,
      onClick: () => {
        const next = !filters[keys[0]];
        for (const k of keys) filters[k] = next;
        btn.classList.toggle('is-on', next);
        syncList(true);
      },
    });
    return btn;
  };

  const originCb = createCheckbox(Boolean(sm?.captureOrigin), (v) => {
    if (sm) sm.captureOrigin = v;
  });

  const bpBadge = el('span', { className: 'ed-animsm-bp-badge ed-hidden', text: '' });

  const toolbar = el('div', { className: 'ed-animsm-cs-toolbar' },
    pauseBtn,
    stepBtn,
    clearBtn,
    el('span', { className: 'ed-divider' }),
    mkFilterBtn('Trans', ['transition', 'force']),
    mkFilterBtn('Montage', ['montage']),
    mkFilterBtn('Notify', ['notify']),
    el('span', { className: 'ed-divider' }),
    el('label', { className: 'ed-animsm-origin-lbl' }, originCb, el('span', { text: 'JS Origin' })),
    bpBadge
  );

  const detailEl = el('div', { className: 'ed-animsm-cs-detail' });

  const renderDetail = (entry) => {
    detailEl.innerHTML = '';
    if (!entry) {
      detailEl.appendChild(el('div', { className: 'ed-kv', text: 'Select a callstack frame to inspect state snapshot & parameter diff.' }));
      return;
    }

    const head = el('div', { className: 'ed-animsm-detail-head' },
      el('div', { text: `#${entry.seq}  F:${entry.frame}  ${entry.from || '-'} → ${entry.to || '-'}${entry.fromNorm !== null ? ` (from norm ${entry.fromNorm})` : ''}` }),
      el('div', { className: 'ed-kv', text: `Rule: ${entry.rule || '-'}  |  Cond: ${entry.condition || '-'}` }),
      el('div', { className: 'ed-kv', text: `Fade: ${entry.duration}s (${entry.curve || '-'})` })
    );
    if (entry.caller) {
      head.appendChild(el('div', { className: 'ed-animsm-caller', text: `Caller: ${entry.caller}` }));
    }
    detailEl.appendChild(head);

    const diffMap = new Map();
    for (const c of entry.changedParams || []) {
      diffMap.set(c.name, c);
    }

    const snapGrid = el('div', { className: 'ed-animsm-snap-grid' });
    for (const [k, v] of Object.entries(entry.paramsSnapshot || {})) {
      const diff = diffMap.get(k);
      const valText = diff ? `${String(diff.prev)} → ${String(v)}` : String(v);
      snapGrid.appendChild(
        el('div', { className: `ed-animsm-snap-row${diff ? ' is-diff' : ''}` },
          el('span', { className: 'ed-animsm-snap-k', text: diff ? `* ${k}` : k }),
          el('span', { className: 'ed-animsm-snap-v', text: valText })
        )
      );
    }
    detailEl.appendChild(snapGrid);
  };

  const vlist = new VirtualList({
    rowHeight: 24,
    overscan: 8,
    emptyText: 'No transitions / events recorded yet',
    getKey: (entry) => String(entry.seq),
    renderRow: (rowEl, entry) => {
      rowEl.className = `ed-list-row ed-animsm-cs-row type-${entry.type}${String(entry.seq) === String(selectedSeq) ? ' is-selected' : ''}`;
      const nameEl = rowEl.firstChild;
      if (nameEl) {
        const path = entry.type === 'notify'
          ? `[Notify] ${entry.from} → ${entry.to}`
          : entry.type === 'montage'
            ? `[Montage] ${entry.to}`
            : `${entry.from || 'entry'} → ${entry.to}`;
        nameEl.textContent = `#${entry.seq} F:${entry.frame}  ${path}  (${entry.condition || '-'})`;
      }
    },
    onSelect: (entry) => {
      selectedSeq = entry.seq;
      vlist.setSelectedKey(String(selectedSeq));
      renderDetail(entry);
    },
  });

  const syncToolbar = () => {
    pauseBtn.textContent = sm?.paused ? '▶ Resume' : '⏸ Pause';
    if (editor.lastBreakpointEntry && sm?.paused) {
      bpBadge.textContent = `Breakpoint: ${editor.lastBreakpointEntry.to}`;
      bpBadge.classList.remove('ed-hidden');
    } else {
      bpBadge.classList.add('ed-hidden');
    }
  };

  const syncList = (force = false) => {
    if (!sm) return;
    const all = sm.getCallstack();
    const topSeq = all.length > 0 ? all[0].seq : -1;
    if (!force && topSeq === lastSeqSeen) return;
    lastSeqSeen = topSeq;

    const filtered = all.filter((e) => filters[e.type] !== false);
    vlist.setItems(filtered);
    if (selectedSeq === null && filtered.length > 0) {
      selectedSeq = filtered[0].seq;
      vlist.setSelectedKey(String(selectedSeq));
      renderDetail(filtered[0]);
    } else if (selectedSeq !== null) {
      const found = filtered.find((e) => e.seq === selectedSeq);
      if (found) renderDetail(found);
    }
  };

  const split = el('div', { className: 'ed-animsm-cs-split' },
    el('div', { className: 'ed-animsm-cs-list' }, vlist.el),
    detailEl
  );

  container.appendChild(el('div', { className: 'ed-animsm-bottom-wrap' }, toolbar, split));
  syncToolbar();
  syncList(true);
  if (sm?.getCallstack().length === 0) renderDetail(null);

  return {
    updateDynamic() {
      syncToolbar();
      syncList(false);
    },
    dispose() {
      vlist.dispose();
    },
  };
}
