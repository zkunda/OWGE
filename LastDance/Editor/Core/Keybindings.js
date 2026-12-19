/**
 * KeybindingManager：编辑器可配置快捷键注册表、事件匹配、作用域冲突检测与持久化。
 */

const STORAGE_KEY = 'lastdance.editor.keybindings.v1';

const MODIFIER_CODES = new Set([
  'ShiftLeft', 'ShiftRight',
  'ControlLeft', 'ControlRight',
  'AltLeft', 'AltRight',
  'MetaLeft', 'MetaRight',
]);

/** @type {Array<{ id: string, label: string, category: string, scope: 'global' | 'viewport' | 'camera', defaultChord: string, singleKeyOnly?: boolean }>} */
export const DEFAULT_KEYBINDING_DEFS = [
  { id: 'editor.openScene', label: 'Open Scene...', category: 'File', scope: 'global', defaultChord: 'CmdOrCtrl+KeyO' },
  { id: 'editor.saveScene', label: 'Save Scene / Resource', category: 'File', scope: 'global', defaultChord: 'CmdOrCtrl+KeyS' },
  { id: 'editor.saveSceneAs', label: 'Save Scene As...', category: 'File', scope: 'global', defaultChord: 'CmdOrCtrl+Shift+KeyS' },
  { id: 'editor.settings', label: 'Settings (Keybindings)...', category: 'Edit', scope: 'global', defaultChord: 'CmdOrCtrl+Comma' },
  { id: 'editor.playToggle', label: 'Play / Stop (PIE)', category: 'Playback', scope: 'global', defaultChord: 'CmdOrCtrl+KeyP' },
  { id: 'editor.recordToggle', label: 'Record / Stop Replay', category: 'Playback', scope: 'global', defaultChord: 'F9' },
  { id: 'editor.exitMode', label: 'Exit Resource Edit / Stop PIE', category: 'Playback', scope: 'global', defaultChord: 'Escape' },
  { id: 'viewport.focus', label: 'Focus Selected Object', category: 'Viewport', scope: 'viewport', defaultChord: 'KeyF' },
  { id: 'viewport.delete', label: 'Delete Selected Object', category: 'Viewport', scope: 'viewport', defaultChord: 'Delete' },
  { id: 'camera.moveForward', label: 'Camera Move Forward', category: 'Camera', scope: 'camera', defaultChord: 'KeyW', singleKeyOnly: true },
  { id: 'camera.moveBackward', label: 'Camera Move Backward', category: 'Camera', scope: 'camera', defaultChord: 'KeyS', singleKeyOnly: true },
  { id: 'camera.moveLeft', label: 'Camera Move Left', category: 'Camera', scope: 'camera', defaultChord: 'KeyA', singleKeyOnly: true },
  { id: 'camera.moveRight', label: 'Camera Move Right', category: 'Camera', scope: 'camera', defaultChord: 'KeyD', singleKeyOnly: true },
  { id: 'camera.moveUp', label: 'Camera Move Up', category: 'Camera', scope: 'camera', defaultChord: 'KeyE', singleKeyOnly: true },
  { id: 'camera.moveDown', label: 'Camera Move Down', category: 'Camera', scope: 'camera', defaultChord: 'KeyQ', singleKeyOnly: true },
];

export function scopesOverlap(a, b) {
  if (a === 'global' || b === 'global') return true;
  if (a === b) return true;
  // viewport 与 camera 同处于 3D 视口焦点下，单键冲突
  return (a === 'viewport' && b === 'camera') || (a === 'camera' && b === 'viewport');
}

/**
 * 从 KeyboardEvent 提取规范化的快捷键字符串（如 'CmdOrCtrl+Shift+KeyS' / 'KeyF'）。
 * 仅按下修饰键时返回 null。
 * @param {KeyboardEvent} e
 * @returns {string | null}
 */
export function formatChordFromEvent(e) {
  const code = e.code || e.key;
  if (!code || MODIFIER_CODES.has(code)) return null;
  const parts = [];
  if (e.metaKey || e.ctrlKey) parts.push('CmdOrCtrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(code);
  return parts.join('+');
}

/**
 * 将规范化快捷键格式化为可读文本（如 '⌘S' 或 'Ctrl+S'）
 * @param {string} chord
 * @param {boolean} [isMac]
 */
export function formatChordDisplay(chord, isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '')) {
  if (!chord) return 'Unbound';
  return chord
    .split('+')
    .map((part) => {
      if (part === 'CmdOrCtrl') return isMac ? 'Cmd' : 'Ctrl';
      if (part.startsWith('Key')) return part.slice(3);
      if (part.startsWith('Digit')) return part.slice(5);
      if (part === 'Comma') return ',';
      if (part === 'Period') return '.';
      return part;
    })
    .join('+');
}

export class KeybindingManager {
  constructor({ storage = typeof localStorage !== 'undefined' ? localStorage : null } = {}) {
    this.storage = storage;
    /** @type {Map<string, typeof DEFAULT_KEYBINDING_DEFS[number]>} */
    this.defs = new Map(DEFAULT_KEYBINDING_DEFS.map((d) => [d.id, d]));
    /** @type {Map<string, string>} actionId -> chord */
    this.bindings = new Map();
    /** @type {Set<Function>} */
    this._listeners = new Set();
    this.load();
  }

  load() {
    this.bindings.clear();
    for (const def of DEFAULT_KEYBINDING_DEFS) {
      this.bindings.set(def.id, def.defaultChord);
    }
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.overrides && typeof parsed.overrides === 'object') {
        for (const [id, chord] of Object.entries(parsed.overrides)) {
          if (this.defs.has(id) && typeof chord === 'string') {
            this.bindings.set(id, chord);
          }
        }
      }
    } catch {
      // 忽略损坏的本地存储
    }
  }

  save() {
    if (!this.storage) return;
    /** @type {Record<string, string>} */
    const overrides = {};
    for (const [id, def] of this.defs.entries()) {
      const cur = this.bindings.get(id) ?? '';
      if (cur !== def.defaultChord) {
        overrides[id] = cur;
      }
    }
    try {
      if (Object.keys(overrides).length === 0) {
        this.storage.removeItem(STORAGE_KEY);
      } else {
        this.storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, overrides }));
      }
    } catch {
      // 忽略存储配额错误
    }
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emitChange() {
    for (const fn of this._listeners) fn(this);
  }

  getChord(actionId) {
    return this.bindings.get(actionId) ?? '';
  }

  /**
   * 获取纯物理键码（供相机 WASD 等按住连续检测的动作使用）
   */
  getKeyCode(actionId) {
    const chord = this.getChord(actionId);
    if (!chord) return '';
    const parts = chord.split('+');
    return parts[parts.length - 1];
  }

  /**
   * @param {string} actionId
   * @param {KeyboardEvent} e
   */
  matchesEvent(actionId, e) {
    const chord = this.getChord(actionId);
    if (!chord) return false;
    const eventChord = formatChordFromEvent(e);
    return eventChord === chord;
  }

  /**
   * 检测某个新键位是否与同/相交作用域内的其他动作冲突
   * @param {string} actionId
   * @param {string} chord
   * @returns {Array<{ id: string, label: string, scope: string, chord: string }>}
   */
  findConflicts(actionId, chord) {
    if (!chord) return [];
    const targetDef = this.defs.get(actionId);
    if (!targetDef) return [];
    const conflicts = [];
    for (const [otherId, otherDef] of this.defs.entries()) {
      if (otherId === actionId) continue;
      const otherChord = this.bindings.get(otherId);
      if (otherChord === chord && scopesOverlap(targetDef.scope, otherDef.scope)) {
        conflicts.push({
          id: otherId,
          label: otherDef.label,
          scope: otherDef.scope,
          chord: otherChord,
        });
      }
    }
    return conflicts;
  }

  /**
   * 设置快捷键（默认在检测到重复键冲突时拒绝，返回冲突列表）
   * @param {string} actionId
   * @param {string} newChord
   * @param {{ resolveConflict?: 'reject' | 'clear' | 'swap' }} [options]
   * @returns {{ ok: boolean, conflicts: Array<{ id: string, label: string, scope: string, chord: string }>, error?: string }}
   */
  setBinding(actionId, newChord, { resolveConflict = 'reject' } = {}) {
    const def = this.defs.get(actionId);
    if (!def) return { ok: false, conflicts: [], error: `Unknown action: ${actionId}` };
    if (def.singleKeyOnly && newChord && newChord.includes('+')) {
      return { ok: false, conflicts: [], error: `"${def.label}" only supports a single movement key without modifiers.` };
    }

    const conflicts = this.findConflicts(actionId, newChord);
    if (conflicts.length > 0) {
      if (resolveConflict === 'reject') {
        return { ok: false, conflicts };
      }
      const prevChord = this.bindings.get(actionId) ?? '';
      if (resolveConflict === 'swap' && conflicts.length === 1) {
        this.bindings.set(conflicts[0].id, prevChord);
      } else {
        for (const c of conflicts) {
          this.bindings.set(c.id, '');
        }
      }
    }

    this.bindings.set(actionId, newChord);
    this.save();
    this._emitChange();
    return { ok: true, conflicts: [] };
  }

  resetAction(actionId) {
    const def = this.defs.get(actionId);
    if (!def) return;
    return this.setBinding(actionId, def.defaultChord, { resolveConflict: 'clear' });
  }

  resetAll() {
    for (const def of DEFAULT_KEYBINDING_DEFS) {
      this.bindings.set(def.id, def.defaultChord);
    }
    this.save();
    this._emitChange();
  }

  listEntries() {
    return DEFAULT_KEYBINDING_DEFS.map((def) => ({
      ...def,
      chord: this.bindings.get(def.id) ?? '',
      isModified: (this.bindings.get(def.id) ?? '') !== def.defaultChord,
    }));
  }
}
