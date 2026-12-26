/**
 * UIKit：极简零依赖声明式 DOM 面板辅助库，供 Scene / Animation / 未来所有资源编辑器共用。
 */

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null) continue;
    if (k === 'className') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const ch of children.flat()) {
    if (ch === undefined || ch === null || ch === false) continue;
    node.appendChild(typeof ch === 'string' || typeof ch === 'number' ? document.createTextNode(String(ch)) : ch);
  }
  return node;
}

export function createSection(title, ...children) {
  const body = el('div', { className: 'ed-section-body' }, ...children);
  const header = el('div', { className: 'ed-section-title' }, title);
  return el('div', { className: 'ed-section' }, header, body);
}

/**
 * 为标签/轴名绑定鼠标按住拖拽调值（向右或向上拖动增加，向左或向下拖动减少；Shift 加速 / Alt 微调）。
 * @param {HTMLElement} handleEl
 * @param {HTMLInputElement & { _scrubMeta?: { step: number, min?: number, max?: number, onChange?: (v: number) => void } }} inputEl
 */
function bindNumberScrub(handleEl, inputEl) {
  const meta = inputEl?._scrubMeta;
  if (!meta) return;
  handleEl.classList.add('ed-scrub');
  if (!handleEl.title) {
    handleEl.title = 'Drag right/up to increase, left/down to decrease (Shift=5x, Alt=0.2x)';
  }

  handleEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startVal = Number.parseFloat(inputEl.value);
    const baseVal = Number.isFinite(startVal) ? startVal : 0;
    const step = Number(meta.step) > 0 ? Number(meta.step) : 0.05;

    try {
      handleEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture not supported
    }

    const onMove = (ev) => {
      const deltaPx = (ev.clientX - startX) + (startY - ev.clientY);
      const mult = ev.shiftKey ? 5 : ev.altKey ? 0.2 : 1;
      let next = baseVal + (deltaPx / 4) * step * mult;
      if (meta.min !== undefined && Number.isFinite(meta.min)) next = Math.max(meta.min, next);
      if (meta.max !== undefined && Number.isFinite(meta.max)) next = Math.min(meta.max, next);
      // 若 step 为整数（如 Voxels / Rotation 度数），按整数或步长对齐避免小数噪点
      const rounded = step >= 1 ? Math.round(next) : Number(next.toFixed(3));
      inputEl.value = step >= 1 ? String(rounded) : rounded.toFixed(3);
      meta.onChange?.(rounded);
    };

    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        handleEl.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

export function createFieldRow(label, control) {
  const labelEl = el('label', { className: 'ed-label', text: label });
  if (control?._scrubMeta) {
    bindNumberScrub(labelEl, control);
  }
  return el('div', { className: 'ed-row' },
    labelEl,
    el('div', { className: 'ed-control' }, control)
  );
}

export function createCheckbox(checked, onChange) {
  const input = el('input', { type: 'checkbox' });
  input.checked = Boolean(checked);
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

export function createSelect(options, value, onChange) {
  const sel = el('select', { className: 'ed-select' });
  for (const opt of options) {
    const o = typeof opt === 'string' ? { value: opt, label: opt } : opt;
    const optEl = el('option', { value: o.value, text: o.label });
    if (String(o.value) === String(value)) optEl.selected = true;
    sel.appendChild(optEl);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

export function createNumberInput(value, { step = 0.05, min, max, onChange } = {}) {
  const numVal = Number(value ?? 0);
  const input = el('input', {
    type: 'number',
    className: 'ed-input',
    step,
    min,
    max,
    value: step >= 1 ? String(Math.round(numVal)) : numVal.toFixed(3),
  });
  input._scrubMeta = { step, min, max, onChange };
  input.addEventListener('change', () => {
    const v = Number.parseFloat(input.value);
    if (Number.isFinite(v)) onChange?.(v);
  });
  return input;
}

export function createVec3Row(label, vec, onChange, { step = 0.1 } = {}) {
  const cur = [vec[0] ?? 0, vec[1] ?? 0, vec[2] ?? 0];
  const inputs = ['X', 'Y', 'Z'].map((axis, idx) => {
    const inp = createNumberInput(cur[idx], {
      step,
      onChange: (v) => {
        cur[idx] = v;
        onChange([cur[0], cur[1], cur[2]]);
      },
    });
    const axisEl = el('span', { className: `ed-axis ed-axis-${axis.toLowerCase()}`, text: axis });
    bindNumberScrub(axisEl, inp);
    return el('div', { className: 'ed-vec-item' }, axisEl, inp);
  });
  return createFieldRow(label, el('div', { className: 'ed-vec3' }, ...inputs));
}

export function createButton(text, onClick, { variant = 'default', disabled = false } = {}) {
  const btn = el('button', {
    className: `ed-btn ed-btn-${variant}`,
    text,
    onClick,
  });
  btn.disabled = disabled;
  return btn;
}

/**
 * VirtualList：零依赖固定行高虚拟滚动列表（恒定 ~30-50 个 DOM 节点，支持 10,000+ 条目 60fps 滚动）。
 */
export class VirtualList {
  /**
   * @param {{
   *   rowHeight?: number,
   *   overscan?: number,
   *   fallbackHeight?: number,
   *   className?: string,
   *   emptyText?: string,
   *   getKey?: (item: any, index: number) => string,
   *   createRow?: () => HTMLElement,
   *   renderRow?: (rowEl: HTMLElement, item: any, index: number, isSelected: boolean) => void,
   *   onSelect?: (item: any, index: number) => void,
   *   onActivate?: (item: any, index: number) => void,
   * }} [options]
   */
  constructor({
    rowHeight = 26,
    overscan = 6,
    fallbackHeight = 520,
    className = 'ed-list ed-list-tall ed-vlist',
    emptyText = 'No items',
    getKey = (_item, index) => String(index),
    createRow = null,
    renderRow = (rowEl, item) => { rowEl.textContent = String(item ?? ''); },
    onSelect = null,
    onActivate = null,
  } = {}) {
    this.rowHeight = Math.max(16, rowHeight);
    this.overscan = Math.max(1, overscan);
    this.fallbackHeight = fallbackHeight;
    this.emptyText = emptyText;
    this.getKey = getKey;
    this._createRow = createRow || (() => {
      const span = document.createElement('span');
      span.className = 'ed-list-name';
      const row = document.createElement('div');
      row.className = 'ed-list-item ed-vlist-row';
      row.appendChild(span);
      return row;
    });
    this._renderRow = renderRow;
    this.onSelect = onSelect;
    this.onActivate = onActivate;

    this.items = [];
    this.selectedKey = null;
    this._pool = [];
    this._startIndex = 0;
    this._endIndex = 0;
    this._rafPending = false;

    this.el = document.createElement('div');
    this.el.className = className;

    this._spacer = document.createElement('div');
    this._spacer.className = 'ed-vlist-spacer';

    this._viewport = document.createElement('div');
    this._viewport.className = 'ed-vlist-viewport';

    this._emptyEl = document.createElement('div');
    this._emptyEl.className = 'ed-muted ed-hidden';
    this._emptyEl.textContent = this.emptyText;

    this._spacer.appendChild(this._viewport);
    this.el.appendChild(this._spacer);
    this.el.appendChild(this._emptyEl);

    this._onScroll = () => {
      if (this._rafPending) return;
      if (typeof requestAnimationFrame === 'function') {
        this._rafPending = true;
        requestAnimationFrame(() => {
          this._rafPending = false;
          this.render();
        });
      } else {
        this.render();
      }
    };

    this._findRowFromEvent = (e) => {
      let cur = e.target;
      while (cur && cur !== this.el) {
        if (cur.dataset && cur.dataset.vlistIndex !== undefined) return cur;
        cur = cur.parentElement;
      }
      return null;
    };

    this._onClick = (e) => {
      if (!this.onSelect) return;
      const row = this._findRowFromEvent(e);
      if (!row) return;
      const idx = Number.parseInt(row.dataset.vlistIndex, 10);
      if (Number.isInteger(idx) && idx >= 0 && idx < this.items.length) {
        this.onSelect(this.items[idx], idx);
      }
    };

    this._onDblClick = (e) => {
      if (!this.onActivate) return;
      const row = this._findRowFromEvent(e);
      if (!row) return;
      const idx = Number.parseInt(row.dataset.vlistIndex, 10);
      if (Number.isInteger(idx) && idx >= 0 && idx < this.items.length) {
        this.onActivate(this.items[idx], idx);
      }
    };

    this.el.addEventListener('scroll', this._onScroll, { passive: true });
    this.el.addEventListener('click', this._onClick);
    this.el.addEventListener('dblclick', this._onDblClick);

    this._resizeObserver = null;
    this._cachedViewHeight = 0;
    if (typeof ResizeObserver === 'function') {
      this._resizeObserver = new ResizeObserver((entries) => {
        const h = entries?.[0]?.contentRect?.height;
        if (h > 0) this._cachedViewHeight = h;
        this.render();
      });
      this._resizeObserver.observe(this.el);
    }
  }

  _getViewHeight() {
    if (this._cachedViewHeight > 0) return this._cachedViewHeight;
    return this.el.clientHeight || this.fallbackHeight;
  }

  setItems(items, { preserveAnchor = false, appendOnly = false } = {}) {
    const prevItems = this.items;
    const prevScrollTop = Math.max(0, this.el.scrollTop || 0);
    let anchorCandidates = null;
    let anchorSubOffset = 0;

    if (preserveAnchor && !appendOnly && prevScrollTop > 0 && prevItems.length > 0) {
      const anchorIdx = Math.min(prevItems.length - 1, Math.floor(prevScrollTop / this.rowHeight));
      anchorSubOffset = prevScrollTop - anchorIdx * this.rowHeight;
      anchorCandidates = [];
      for (let d = 0; d <= 5; d++) {
        const idx = anchorIdx + d;
        if (idx < prevItems.length) {
          anchorCandidates.push({ key: String(this.getKey(prevItems[idx], idx)), deltaRows: d });
        }
      }
      for (let d = 1; d <= 3; d++) {
        const idx = anchorIdx - d;
        if (idx >= 0) {
          anchorCandidates.push({ key: String(this.getKey(prevItems[idx], idx)), deltaRows: -d });
        }
      }
    }

    this.items = Array.isArray(items) ? items : [];
    const totalHeight = this.items.length * this.rowHeight;
    this._spacer.style.height = `${totalHeight}px`;
    const isEmpty = this.items.length === 0;
    this._emptyEl.classList.toggle('ed-hidden', !isEmpty);
    this._spacer.classList.toggle('ed-hidden', isEmpty);

    const viewH = this._getViewHeight();
    const maxScroll = Math.max(0, totalHeight - viewH);

    if (anchorCandidates && this.items.length > 0) {
      const wantedKeys = new Set(anchorCandidates.map((c) => c.key));
      const foundIndex = new Map();
      for (let i = 0; i < this.items.length; i++) {
        const k = String(this.getKey(this.items[i], i));
        if (wantedKeys.has(k) && !foundIndex.has(k)) {
          foundIndex.set(k, i);
          if (foundIndex.size === wantedKeys.size) break;
        }
      }
      let anchored = false;
      for (let i = 0; i < anchorCandidates.length; i++) {
        const cand = anchorCandidates[i];
        const newIdx = foundIndex.get(cand.key);
        if (newIdx !== undefined) {
          const targetTop = (newIdx - cand.deltaRows) * this.rowHeight + anchorSubOffset;
          this.el.scrollTop = Math.max(0, Math.min(maxScroll, targetTop));
          anchored = true;
          break;
        }
      }
      if (!anchored && this.el.scrollTop > maxScroll) {
        this.el.scrollTop = maxScroll;
      }
    } else if (!appendOnly && this.el.scrollTop > maxScroll) {
      this.el.scrollTop = maxScroll;
    }
    this.render();
  }

  /**
   * 设置虚拟列表内容区域的最小宽度（用于支持稳定、不跳动的横向滚动）。
   * @param {number} px
   */
  setContentMinWidth(px) {
    const minW = px > 0 ? Math.ceil(px) : 0;
    this._spacer.style.minWidth = minW > 0 ? `${minW}px` : '';
    const viewW = this.el.clientWidth || 0;
    if (viewW > 0) {
      const maxScrollLeft = Math.max(0, minW - viewW);
      if (this.el.scrollLeft > maxScrollLeft) {
        this.el.scrollLeft = maxScrollLeft;
      }
    }
  }

  setSelectedKey(key) {
    const nextKey = key == null ? null : String(key);
    if (this.selectedKey === nextKey) return;
    this.selectedKey = nextKey;
    for (let i = 0; i < this._pool.length; i++) {
      const rowEl = this._pool[i];
      if (rowEl.style.display === 'none') continue;
      const isSel = rowEl.dataset.vlistKey === this.selectedKey;
      rowEl.classList.toggle('selected', isSel);
    }
  }

  /**
   * 滚动列表使指定 key 对应的行进入视野。
   * @param {string | number | null | undefined} key
   * @param {{ align?: 'nearest' | 'center' }} [options]
   * @returns {boolean} 是否找到目标行
   */
  scrollToKey(key, { align = 'nearest' } = {}) {
    if (key == null) return false;
    const targetKey = String(key);
    const idx = this.items.findIndex((item, i) => String(this.getKey(item, i)) === targetKey);
    if (idx === -1) return false;
    const rowTop = idx * this.rowHeight;
    const rowBottom = rowTop + this.rowHeight;
    const viewH = this.el.clientHeight || this.fallbackHeight;
    if (align === 'center') {
      const totalHeight = this.items.length * this.rowHeight;
      const maxScroll = Math.max(0, totalHeight - viewH);
      const nextTop = Math.max(0, Math.min(maxScroll, rowTop - (viewH - this.rowHeight) * 0.5));
      this.el.scrollTop = nextTop;
      this.render();
      return true;
    }
    if (rowTop < this.el.scrollTop) {
      this.el.scrollTop = rowTop;
      this.render();
    } else if (rowBottom > this.el.scrollTop + viewH) {
      this.el.scrollTop = Math.max(0, rowBottom - viewH);
      this.render();
    }
    return true;
  }

  render() {
    const total = this.items.length;
    if (total === 0) {
      this._startIndex = 0;
      this._endIndex = 0;
      for (let i = 0; i < this._pool.length; i++) {
        this._pool[i].style.display = 'none';
      }
      return;
    }

    const viewH = this._getViewHeight();
    const scrollTop = Math.max(0, this.el.scrollTop || 0);
    const firstVisible = Math.floor(scrollTop / this.rowHeight);
    const visibleCount = Math.ceil(viewH / this.rowHeight);

    const start = Math.max(0, firstVisible - this.overscan);
    const end = Math.min(total, firstVisible + visibleCount + this.overscan);
    const needed = end - start;

    this._startIndex = start;
    this._endIndex = end;

    while (this._pool.length < needed) {
      const rowEl = this._createRow();
      rowEl.style.height = `${this.rowHeight}px`;
      this._pool.push(rowEl);
      this._viewport.appendChild(rowEl);
    }

    for (let i = 0; i < needed; i++) {
      const idx = start + i;
      const item = this.items[idx];
      const key = String(this.getKey(item, idx));
      const isSel = key === this.selectedKey;
      const rowEl = this._pool[i];
      rowEl.style.display = '';
      rowEl.style.transform = `translateY(${idx * this.rowHeight}px)`;
      rowEl.dataset.vlistIndex = String(idx);
      rowEl.dataset.vlistKey = key;
      rowEl.classList.toggle('selected', isSel);
      this._renderRow(rowEl, item, idx, isSel);
    }

    for (let i = needed; i < this._pool.length; i++) {
      this._pool[i].style.display = 'none';
    }
  }

  dispose() {
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this.el.removeEventListener('scroll', this._onScroll);
    this.el.removeEventListener('click', this._onClick);
    this.el.removeEventListener('dblclick', this._onDblClick);
  }
}
