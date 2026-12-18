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

  const actionButtons = [
    createButton('Reload', () => editor.reloadScript?.(), { variant: 'primary' }),
    createButton('ClipCatalog', () => editor.copyClipCatalog?.()),
  ];
  if (typeof editor.closeDebug === 'function') {
    actionButtons.push(createButton('Close', () => editor.closeDebug()));
  }
  const actionsRow = el('div', { className: 'ed-btn-row' }, ...actionButtons);

  const statesWrap = el('div', { className: 'ed-animsm-state-list' });
  const stateRows = new Map();

  if (snap) {
    const bpSet = new Set(snap.breakpoints);
    const detailsList = Array.isArray(snap.stateDetails) && snap.stateDetails.length > 0
      ? snap.stateDetails
      : snap.states.map((name) => ({ name, type: 'clip', clip: null, samples: null, rootMotion: 'NONE' }));

    for (const st of detailsList) {
      const sName = st.name;
      const nameLbl = el('div', {
        className: 'ed-animsm-state-btn',
        text: st.type === 'blend1d' ? `${sName}  [blend1d:${st.param || ''}]` : sName,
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

      const headRow = el('div', { className: 'ed-animsm-state-head' }, nameLbl, bpBtn);
      const metaWrap = el('div', { className: 'ed-animsm-state-meta' });
      if (st.type === 'blend1d' && Array.isArray(st.samples)) {
        for (const smp of st.samples) {
          const sampleRow = el('div', { className: 'ed-animsm-sample-row' },
            el('span', { className: 'ed-animsm-sample-val', text: String(smp.value) }),
            el('span', { className: 'ed-animsm-sample-clip', text: smp.clip || '-' })
          );
          if (smp.rootMotion && smp.rootMotion !== 'NONE') {
            sampleRow.appendChild(el('span', { className: 'ed-animsm-rm-tag', text: `RM:${smp.rootMotion}` }));
          }
          metaWrap.appendChild(sampleRow);
        }
      } else if (st.clip) {
        const clipRow = el('div', { className: 'ed-animsm-sample-row' },
          el('span', { className: 'ed-animsm-sample-clip', text: st.clip })
        );
        if (st.rmPolicy || (st.rootMotion && st.rootMotion !== 'NONE')) {
          const tag = st.rmPolicy ? `RM:${st.rmPolicy}` : `RM:${st.rootMotion}`;
          clipRow.appendChild(el('span', { className: 'ed-animsm-rm-tag', text: tag, title: st.rootMotion }));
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

  const pathLabel = el('div', { className: 'ed-kv', text: editor.animSMPath || '-' });
  container.appendChild(createSection('AnimSM Script (Read-Only)', pathLabel, actionsRow));
  container.appendChild(createSection('States (Live / ● = Break)', statesWrap));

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

  const FIXED_STACK_ROWS = 4;
  const stackHeader = el('div', { className: 'ed-kv', text: 'GPU Base: 0/4' });
  const stackBody = el('div', { className: 'ed-animsm-stack-list' });
  const rowViews = [];
  for (let i = 0; i < FIXED_STACK_ROWS; i++) {
    const labelEl = el('span', { text: '—' });
    const metaEl = el('span', { className: 'ed-animsm-bar-meta', text: '' });
    const fillEl = el('div', { className: 'ed-animsm-bar-fill', style: { width: '0%' } });
    const itemEl = el('div', { className: 'ed-animsm-bar-item is-empty' },
      el('div', { className: 'ed-animsm-bar-head' }, labelEl, metaEl),
      el('div', { className: 'ed-animsm-bar-track' }, fillEl)
    );
    stackBody.appendChild(itemEl);
    rowViews.push({ itemEl, labelEl, metaEl, fillEl });
  }
  container.appendChild(createSection('Live Blend Stack', stackHeader, stackBody));

  // Parameters (Read-Only Live Monitor)
  const paramValueEls = new Map();
  const paramSec = createSection('Parameters (Live Read-Only)');
  if (snap && snap.params.length > 0) {
    const grid = el('div', { className: 'ed-animsm-snap-grid' });
    const formatVal = (p) => {
      if (p.type === 'float') return Number(p.value).toFixed(2);
      if (p.type === 'int') return String(Math.round(Number(p.value) || 0));
      return String(p.value);
    };
    for (const p of snap.params) {
      const valEl = el('span', { className: 'ed-animsm-snap-v', text: formatVal(p) });
      grid.appendChild(
        el('div', { className: 'ed-animsm-snap-row' },
          el('span', { className: 'ed-animsm-snap-k', text: p.name }),
          valEl
        )
      );
      paramValueEls.set(p.name, { type: p.type, valEl });
    }
    paramSec.appendChild(grid);
  } else {
    paramSec.appendChild(el('div', { className: 'ed-kv', text: 'No params declared' }));
  }
  container.appendChild(paramSec);

  return {
    updateDynamic(nextSnap) {
      if (!nextSnap) return;
      const clipsSummary = Array.isArray(nextSnap.activeClips) && nextSnap.activeClips.length > 0
        ? nextSnap.activeClips.map((c) => c.clip).join(' + ')
        : '-';
      stackHeader.textContent = `GPU Base: ${nextSnap.gpuBaseCount}/4  |  ${clipsSummary}`;

      const rows = [];
      for (const item of nextSnap.stack) {
        const rateStr = item.playRate !== undefined ? ` ${Number(item.playRate).toFixed(2)}x` : '';
        const markerStr = item.marker ? ` [${item.marker}]` : '';
        rows.push({
          label: item.state,
          weight: item.weight,
          meta: `${item.time.toFixed(2)}s/${item.duration.toFixed(2)}s${rateStr}${markerStr} ${item.fadingOut ? '[Out]' : '[Act]'}`,
          cls: item.fadingOut ? 'is-out' : 'is-active',
        });
      }
      if (nextSnap.fullBodyMontage) {
        const m = nextSnap.fullBodyMontage;
        rows.push({
          label: `Montage: ${m.clip}`,
          weight: m.weight,
          meta: `${m.time.toFixed(2)}s/${m.duration.toFixed(2)}s`,
          cls: 'is-montage',
        });
      }
      if (nextSnap.activeLayer) {
        const l = nextSnap.activeLayer;
        rows.push({
          label: `Layer: ${l.clip}`,
          weight: l.weight,
          meta: `${l.time.toFixed(2)}s`,
          cls: 'is-layer',
        });
      }

      for (let i = 0; i < FIXED_STACK_ROWS; i++) {
        const v = rowViews[i];
        const r = rows[i];
        if (!r) {
          v.itemEl.className = 'ed-animsm-bar-item is-empty';
          v.labelEl.textContent = '—';
          v.metaEl.textContent = '';
          v.fillEl.style.width = '0%';
          continue;
        }
        const pct = Math.round(Math.max(0, Math.min(1, r.weight)) * 100);
        v.itemEl.className = `ed-animsm-bar-item ${r.cls}`;
        v.labelEl.textContent = r.label;
        v.metaEl.textContent = `${pct}%  ${r.meta}`;
        v.fillEl.style.width = `${pct}%`;
      }

      // 同步只读参数实时值
      for (const p of nextSnap.params) {
        const slot = paramValueEls.get(p.name);
        if (!slot) continue;
        if (slot.type === 'float') {
          slot.valEl.textContent = Number(p.value).toFixed(2);
        } else if (slot.type === 'int') {
          slot.valEl.textContent = String(Math.round(Number(p.value) || 0));
        } else {
          slot.valEl.textContent = String(p.value);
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
