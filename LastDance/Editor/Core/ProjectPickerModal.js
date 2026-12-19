/**
 * ProjectPickerModal：Electron 编辑器项目选择弹窗。
 * - 自动列出引擎内置 `LastDance` 与 `projects/` 下所有项目；
 * - 支持显示每个项目的默认场景（`project.json` 的 `defaultScene` 或自动发现的首个 `*.scene.json`）；
 * - 选择后通过 IPC 切换 VFS 根目录并重载编辑器以加载目标项目及其默认场景。
 */

import { el, createButton } from './UIKit.js';

export class ProjectPickerModal {
  /**
   * @param {import('./EditorApp.js').EditorApp} app
   */
  constructor(app) {
    this.app = app;
    this.isOpen = false;
    this.projects = [];
    this.activeProject = null;
    this.defaultProjectId = null;
    this.selectedId = null;
    this._backdropEl = null;
    this._listEl = null;
    this._openBtn = null;
    this._defaultBtn = null;
    this._onKeyDown = null;
  }

  static isSupported() {
    return Boolean(
      typeof window !== 'undefined' &&
      window.electronAPI &&
      typeof window.electronAPI.listProjects === 'function' &&
      typeof window.electronAPI.setActiveProject === 'function'
    );
  }

  async open() {
    if (this.isOpen) return;
    if (!ProjectPickerModal.isSupported()) {
      this.app.setStatus('Project switching is only available in the Electron editor.');
      return;
    }

    this.isOpen = true;
    if (this.app.cameraCtrl) {
      this.app.cameraCtrl.enabled = false;
    }

    this._buildDOM();
    this._onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    };
    window.addEventListener('keydown', this._onKeyDown);

    await this.refresh();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    if (this._onKeyDown) {
      window.removeEventListener('keydown', this._onKeyDown);
      this._onKeyDown = null;
    }
    this._backdropEl?.remove();
    this._backdropEl = null;
    this._listEl = null;
    this._openBtn = null;
    this._defaultBtn = null;

    if (this.app.cameraCtrl && !this.app.pieSession && !this.app.settingsModal?.isOpen) {
      this.app.cameraCtrl.enabled = true;
    }
  }

  async refresh() {
    if (!this._listEl) return;
    this._listEl.innerHTML = '';
    this._listEl.appendChild(el('div', { className: 'ed-project-empty', text: 'Scanning projects...' }));

    try {
      const [projects, active, defCfg] = await Promise.all([
        window.electronAPI.listProjects(),
        window.electronAPI.getActiveProject(),
        typeof window.electronAPI.getDefaultProject === 'function'
          ? window.electronAPI.getDefaultProject()
          : Promise.resolve({ defaultProjectId: null }),
      ]);
      this.projects = Array.isArray(projects) ? projects : [];
      this.activeProject = active || null;
      this.defaultProjectId = defCfg?.defaultProjectId || null;
      this.selectedId = this.selectedId || active?.id || this.projects[0]?.id || null;
      this._renderList();
    } catch (err) {
      this._listEl.innerHTML = '';
      this._listEl.appendChild(el('div', { className: 'ed-project-empty', text: `Failed to list projects: ${err.message}` }));
    }
  }

  _buildDOM() {
    const closeBtn = createButton('Close', () => this.close());
    const openFolderBtn = createButton('Open Folder...', () => this._openCustomFolder());
    this._defaultBtn = createButton('Set as Default', () => this._setSelectedAsDefault());
    this._openBtn = createButton('Open Project', () => this._confirmSelection(), { variant: 'primary' });
    this._listEl = el('div', { className: 'ed-project-list' });

    const dialog = el('div', { className: 'ed-modal ed-project-modal' },
      el('div', { className: 'ed-modal-header' },
        el('div', { className: 'ed-modal-title', text: 'Select Project' }),
        closeBtn
      ),
      el('div', { className: 'ed-modal-tab-content' },
        this._listEl,
        el('div', { className: 'ed-project-footer' },
          openFolderBtn,
          el('div', { className: 'ed-project-footer-right' },
            this._defaultBtn,
            createButton('Cancel', () => this.close()),
            this._openBtn
          )
        )
      )
    );
    dialog.addEventListener('click', (e) => e.stopPropagation());

    const backdrop = el('div', { className: 'ed-modal-backdrop' }, dialog);
    backdrop.addEventListener('click', () => this.close());
    document.body.appendChild(backdrop);
    this._backdropEl = backdrop;
  }

  _renderList() {
    if (!this._listEl) return;
    this._listEl.innerHTML = '';

    if (this.projects.length === 0) {
      this._listEl.appendChild(el('div', { className: 'ed-project-empty', text: 'No projects found.' }));
      if (this._openBtn) this._openBtn.disabled = true;
      return;
    }

    for (const proj of this.projects) {
      const isCurrent = this.activeProject && this.activeProject.id === proj.id;
      const isDefault = this.defaultProjectId === proj.id;
      const isSelected = this.selectedId === proj.id;
      const sceneText = proj.defaultScene
        ? `Default Scene: ${proj.defaultScene}`
        : proj.hasAssets
        ? 'No default scene (*.scene.json not found)'
        : 'Assets folder missing';

      const badges = [];
      if (isDefault) badges.push(el('span', { className: 'ed-project-badge ed-project-badge-default', text: 'Default' }));
      if (isCurrent) badges.push(el('span', { className: 'ed-project-badge', text: 'Current' }));

      const card = el('div', {
        className: `ed-project-card${isSelected ? ' is-selected' : ''}${isCurrent ? ' is-current' : ''}${!proj.hasAssets ? ' is-disabled' : ''}`,
        onClick: () => {
          this.selectedId = proj.id;
          this._renderList();
        },
        onDblClick: () => {
          if (!proj.hasAssets) return;
          this.selectedId = proj.id;
          this._confirmSelection();
        },
      },
        el('div', { className: 'ed-project-card-head' },
          el('span', { className: 'ed-project-name', text: proj.name }),
          el('span', { className: 'ed-project-badges' }, ...badges)
        ),
        el('div', { className: 'ed-project-meta', text: proj.assetsDir }),
        el('div', { className: 'ed-project-meta ed-project-scene', text: sceneText })
      );
      this._listEl.appendChild(card);
    }

    const sel = this.projects.find((p) => p.id === this.selectedId);
    if (this._openBtn) {
      this._openBtn.disabled = !sel || !sel.hasAssets;
    }
    if (this._defaultBtn) {
      this._defaultBtn.disabled = !sel || !sel.hasAssets || sel.id === this.defaultProjectId;
      this._defaultBtn.textContent = sel && sel.id === this.defaultProjectId ? 'Is Default' : 'Set as Default';
    }
  }

  async _setSelectedAsDefault() {
    const sel = this.projects.find((p) => p.id === this.selectedId);
    if (!sel || !sel.hasAssets || typeof window.electronAPI?.setDefaultProject !== 'function') return;
    try {
      const res = await window.electronAPI.setDefaultProject({ id: sel.id });
      this.defaultProjectId = res?.defaultProjectId || sel.id;
      this.app.setStatus(`Default startup project set to "${sel.name}".`);
      this._renderList();
    } catch (err) {
      this.app.setStatus(`Failed to set default project: ${err.message}`);
      console.error(err);
    }
  }

  async _confirmSelection() {
    const sel = this.projects.find((p) => p.id === this.selectedId);
    if (!sel || !sel.hasAssets) return;
    try {
      this.app.setStatus(`Switching project to ${sel.name}...`);
      this.close();
      await window.electronAPI.setActiveProject({ id: sel.id });
    } catch (err) {
      this.app.setStatus(`Switch project failed: ${err.message}`);
      console.error(err);
    }
  }

  async _openCustomFolder() {
    if (!window.fsAPI?.getDirectory) return;
    try {
      const dir = await window.fsAPI.getDirectory();
      if (!dir) return;
      this.app.setStatus(`Switching project folder...`);
      this.close();
      await window.electronAPI.setActiveProject({ assetsDir: dir });
    } catch (err) {
      this.app.setStatus(`Open folder failed: ${err.message}`);
      console.error(err);
    }
  }
}
