/**
 * SettingsModal：Electron 窗口内的 Web 快捷键设置面板。
 * - 支持搜索动作/键位、点击录制新按键组合、实时重复键冲突检测与解决（替换/互换/取消）、单项及全局恢复默认。
 */

import { el, createButton } from './UIKit.js';
import { formatChordFromEvent, formatChordDisplay } from './Keybindings.js';

export class SettingsModal {
  /**
   * @param {import('./EditorApp.js').EditorApp} app
   */
  constructor(app) {
    this.app = app;
    this.isOpen = false;
    this.activeTabId = 'keybindings';
    this.searchQuery = '';
    /** @type {string | null} 当前正在录制快捷键的 actionId */
    this.capturingActionId = null;
    /** @type {{ actionId: string, chord: string, conflicts: Array<{ id: string, label: string, scope: string, chord: string }>, error?: string } | null} */
    this.pendingConflict = null;
    this._backdropEl = null;
    this._tabBarEl = null;
    this._tabContentEl = null;
    this._listEl = null;
    this._conflictBarEl = null;
    this._onCaptureKeyDown = null;

    /** @type {Array<{ id: string, label: string, render: (container: HTMLElement) => void }>} */
    this.tabs = [
      { id: 'keybindings', label: 'Keybindings', render: (c) => this._renderKeybindingsTab(c) },
    ];
  }

  /**
   * 扩展新的设置页签（例如 General / Viewport / Rendering）
   * @param {{ id: string, label: string, render: (container: HTMLElement) => void }} tab
   */
  registerTab(tab) {
    const idx = this.tabs.findIndex((t) => t.id === tab.id);
    if (idx >= 0) {
      this.tabs[idx] = tab;
    } else {
      this.tabs.push(tab);
    }
    if (this.isOpen) {
      this._renderTabs();
      this._renderActiveTab();
    }
  }

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.capturingActionId = null;
    this.pendingConflict = null;

    if (this.app.cameraCtrl) {
      this.app.cameraCtrl.enabled = false;
    }

    this._buildDOM();
    this._bindCapture();
    this._renderTabs();
    this._renderActiveTab();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.capturingActionId = null;
    this.pendingConflict = null;
    this._unbindCapture();
    this._backdropEl?.remove();
    this._backdropEl = null;
    this._tabBarEl = null;
    this._tabContentEl = null;
    this._listEl = null;
    this._conflictBarEl = null;

    if (this.app.cameraCtrl && !this.app.pieSession) {
      this.app.cameraCtrl.enabled = true;
    }
  }

  _buildDOM() {
    const closeBtn = createButton('Close', () => this.close());
    this._tabBarEl = el('div', { className: 'ed-modal-tabs' });
    this._tabContentEl = el('div', { className: 'ed-modal-tab-content' });

    const dialog = el('div', { className: 'ed-modal' },
      el('div', { className: 'ed-modal-header' },
        el('div', { className: 'ed-modal-title', text: 'Settings' }),
        closeBtn
      ),
      this._tabBarEl,
      this._tabContentEl
    );

    dialog.addEventListener('click', (e) => e.stopPropagation());

    const backdrop = el('div', { className: 'ed-modal-backdrop' }, dialog);
    backdrop.addEventListener('click', () => {
      if (this.capturingActionId) {
        this.capturingActionId = null;
        this._renderList();
      } else {
        this.close();
      }
    });

    document.body.appendChild(backdrop);
    this._backdropEl = backdrop;
  }

  _renderTabs() {
    if (!this._tabBarEl) return;
    this._tabBarEl.innerHTML = '';
    for (const tab of this.tabs) {
      const btn = el('button', {
        className: `ed-modal-tab${tab.id === this.activeTabId ? ' is-active' : ''}`,
        text: tab.label,
        onClick: () => {
          if (this.activeTabId === tab.id) return;
          this.activeTabId = tab.id;
          this.capturingActionId = null;
          this.pendingConflict = null;
          this._renderTabs();
          this._renderActiveTab();
        },
      });
      this._tabBarEl.appendChild(btn);
    }
  }

  _renderActiveTab() {
    if (!this._tabContentEl) return;
    this._tabContentEl.innerHTML = '';
    this._listEl = null;
    this._conflictBarEl = null;

    const tab = this.tabs.find((t) => t.id === this.activeTabId) || this.tabs[0];
    if (tab) {
      tab.render(this._tabContentEl);
    }
  }

  _renderKeybindingsTab(container) {
    const searchInput = el('input', {
      type: 'text',
      className: 'ed-input',
      placeholder: 'Search action or shortcut...',
      value: this.searchQuery,
    });
    searchInput.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      this._renderList();
    });

    const resetAllBtn = createButton('Reset All Defaults', () => {
      this.app.keybindings.resetAll();
      this.pendingConflict = null;
      this.capturingActionId = null;
      this._renderConflictBar();
      this._renderList();
    }, { variant: 'danger' });

    this._conflictBarEl = el('div', { className: 'ed-settings-conflict ed-hidden' });
    this._listEl = el('div', { className: 'ed-settings-list' });

    container.appendChild(el('div', { className: 'ed-modal-toolbar' }, searchInput, resetAllBtn));
    container.appendChild(this._conflictBarEl);
    container.appendChild(this._listEl);

    this._renderConflictBar();
    this._renderList();
  }

  _bindCapture() {
    this._onCaptureKeyDown = (e) => {
      if (!this.isOpen) return;

      if (this.capturingActionId) {
        e.preventDefault();
        e.stopPropagation();

        if (e.code === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
          this.capturingActionId = null;
          this._renderList();
          return;
        }

        const chord = formatChordFromEvent(e);
        if (!chord) return;

        const actionId = this.capturingActionId;
        const res = this.app.keybindings.setBinding(actionId, chord, { resolveConflict: 'reject' });
        this.capturingActionId = null;

        if (res.ok) {
          this.pendingConflict = null;
        } else {
          this.pendingConflict = {
            actionId,
            chord,
            conflicts: res.conflicts || [],
            error: res.error,
          };
        }
        this._renderConflictBar();
        this._renderList();
        return;
      }

      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    };
    window.addEventListener('keydown', this._onCaptureKeyDown, true);
  }

  _unbindCapture() {
    if (this._onCaptureKeyDown) {
      window.removeEventListener('keydown', this._onCaptureKeyDown, true);
      this._onCaptureKeyDown = null;
    }
  }

  _renderConflictBar() {
    if (!this._conflictBarEl) return;
    this._conflictBarEl.innerHTML = '';

    const pc = this.pendingConflict;
    if (!pc) {
      this._conflictBarEl.classList.add('ed-hidden');
      return;
    }
    this._conflictBarEl.classList.remove('ed-hidden');

    if (pc.error) {
      this._conflictBarEl.appendChild(el('div', { className: 'ed-conflict-msg', text: pc.error }));
      this._conflictBarEl.appendChild(createButton('Dismiss', () => {
        this.pendingConflict = null;
        this._renderConflictBar();
      }));
      return;
    }

    const targetLabel = this.app.keybindings.defs.get(pc.actionId)?.label || pc.actionId;
    const conflictNames = pc.conflicts.map((c) => `"${c.label}" (${c.scope})`).join(', ');
    const msg = `Duplicate shortcut [${formatChordDisplay(pc.chord)}] for "${targetLabel}" — conflicts with ${conflictNames}.`;

    const actions = el('div', { className: 'ed-toolbar-row' },
      createButton('Replace & Clear Other', () => {
        this.app.keybindings.setBinding(pc.actionId, pc.chord, { resolveConflict: 'clear' });
        this.pendingConflict = null;
        this._renderConflictBar();
        this._renderList();
      }, { variant: 'accent' }),
      ...(pc.conflicts.length === 1 ? [
        createButton('Swap', () => {
          this.app.keybindings.setBinding(pc.actionId, pc.chord, { resolveConflict: 'swap' });
          this.pendingConflict = null;
          this._renderConflictBar();
          this._renderList();
        }),
      ] : []),
      createButton('Cancel', () => {
        this.pendingConflict = null;
        this._renderConflictBar();
      })
    );

    this._conflictBarEl.appendChild(el('div', { className: 'ed-conflict-msg', text: msg }));
    this._conflictBarEl.appendChild(actions);
  }

  _renderList() {
    if (!this._listEl) return;
    this._listEl.innerHTML = '';

    const q = this.searchQuery.trim().toLowerCase();
    const entries = this.app.keybindings.listEntries().filter((item) => {
      if (!q) return true;
      return item.label.toLowerCase().includes(q)
        || item.category.toLowerCase().includes(q)
        || formatChordDisplay(item.chord).toLowerCase().includes(q);
    });

    if (entries.length === 0) {
      this._listEl.appendChild(el('div', { className: 'ed-muted', text: 'No matching shortcuts.' }));
      return;
    }

    let lastCat = '';
    for (const item of entries) {
      if (item.category !== lastCat) {
        lastCat = item.category;
        this._listEl.appendChild(el('div', { className: 'ed-settings-cat', text: item.category }));
      }

      const isCapturing = this.capturingActionId === item.id;
      const keyBtn = el('button', {
        className: `ed-keybind-btn${isCapturing ? ' is-capturing' : ''}${!item.chord ? ' is-unbound' : ''}`,
        text: isCapturing ? 'Press keys... (Esc cancel)' : formatChordDisplay(item.chord),
        onClick: () => {
          this.pendingConflict = null;
          this._renderConflictBar();
          this.capturingActionId = isCapturing ? null : item.id;
          this._renderList();
        },
      });

      const resetBtn = item.isModified
        ? createButton('Reset', () => {
            this.app.keybindings.resetAction(item.id);
            this.pendingConflict = null;
            this._renderConflictBar();
            this._renderList();
          })
        : el('span', { className: 'ed-keybind-scope', text: item.scope });

      const row = el('div', { className: 'ed-settings-row' },
        el('div', { className: 'ed-settings-label', text: item.label }),
        el('div', { className: 'ed-settings-actions' }, keyBtn, resetBtn)
      );
      this._listEl.appendChild(row);
    }
  }
}
