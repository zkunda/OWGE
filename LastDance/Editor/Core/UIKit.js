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

export function createFieldRow(label, control) {
  return el('div', { className: 'ed-row' },
    el('label', { className: 'ed-label', text: label }),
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
  const input = el('input', {
    type: 'number',
    className: 'ed-input',
    step,
    min,
    max,
    value: Number(value ?? 0).toFixed(3),
  });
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
    return el('div', { className: 'ed-vec-item' },
      el('span', { className: `ed-axis ed-axis-${axis.toLowerCase()}`, text: axis }),
      inp
    );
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
