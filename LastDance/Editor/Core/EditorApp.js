/**
 * EditorApp：LastDance 统一编辑器宿主（单 GPUContext / 单 ResourceManager / 单 DeferredRenderer）。
 *
 * 架构职责：
 * 1. 管理唯一 WebGPU 画布与主渲染循环；
 * 2. 托管主场景工作区（`SceneWorkspace`）；
 * 3. 管理原地资源编辑器（`ResourceEditor`）：进入时隐藏原场景节点、在同位置生成临时预览对象并弹出对应面板；
 *    退出时销毁临时预览并恢复原节点，绝不污染场景数据；
 * 4. 托管同进程 Play-In-Editor（`PIE`）：共享同一份 `ResourceManager`（Mesh/Texture/Skeleton/Pipeline 零重加载），
 *    启动独立 `pieSession`（冻结编辑场景），Stop 时销毁 `pieSession` 并瞬时切回编辑场景。
 */

import { GPUContext } from '../../src/rhi/GPUContext.js';
import { EngineUniformSchema } from '../../src/rhi/StructSchema.js';
import { ResourceManager } from '../../src/resource/ResourceManager.js';
import { DeferredRenderer } from '../../src/render/DeferredRenderer.js';
import { OrbitCameraController } from './OrbitCameraController.js';
import { KeybindingManager } from './Keybindings.js';
import { SettingsModal } from './SettingsModal.js';
import { ProjectPickerModal } from './ProjectPickerModal.js';

export class EditorApp {
  /**
   * @param {{
   *   canvas: HTMLCanvasElement,
   *   leftPanelEl: HTMLElement,
   *   rightPanelEl: HTMLElement,
   *   bottomPanelEl: HTMLElement,
   *   breadcrumbEl: HTMLElement,
   *   statusEl: HTMLElement,
   *   playBtnEl: HTMLButtonElement,
   *   exitResourceBtnEl: HTMLButtonElement,
   *   saveResourceBtnEl: HTMLButtonElement,
   * }} dom
   */
  constructor(dom) {
    this.dom = dom;
    this.gpu = null;
    this.resources = null;
    this.renderer = null;
    this.engineUniformBuffer = null;
    this.cameraCtrl = null;

    /** @type {import('../Scene/SceneWorkspace.js').SceneWorkspace | null} */
    this.sceneWorkspace = null;
    /** @type {Map<string, import('./ResourceEditor.js').ResourceEditor>} */
    this.resourceEditors = new Map();
    /** @type {import('./ResourceEditor.js').ResourceEditor | null} */
    this.activeResourceEditor = null;

    /** @type {object | null} 同进程 PIE 会话实例 */
    this.pieSession = null;
    /** @type {((host: object) => Promise<object> | object) | null} */
    this._pieFactory = null;
    /** @type {'standalone' | 'net_client'} */
    this.playMode = 'standalone';

    this.running = false;
    this.rafId = 0;
    this.frameId = 1;
    this.startTime = performance.now();
    this.lastFrameTime = this.startTime;
    this.fpsFrames = 0;
    this.lastFpsTime = this.startTime;
    this.currentFps = 0;
    this.maxLogs = 8;
    this.logs = [];
    this.textureDebugLogs = false;
    this.logViewVisible = false;
    this._logPanelEl = null;
    this._unsavedDialogOpen = false;
    this._cpuUpdateAccumMs = 0;
    this._cpuRenderAccumMs = 0;
    this._cpuFrames = 0;
    this._perfSummary = {
      cpuTotal: 0,
      cpuUpdate: 0,
      cpuRender: 0,
      gpuSupported: false,
      gpuSpan: null,
      gpuModules: [],
    };
    this._statusNodes = null;
    this.keybindings = new KeybindingManager();
    this.settingsModal = new SettingsModal(this);
    this.projectPickerModal = new ProjectPickerModal(this);
    this.activeProject = null;
  }

  openSettings() {
    this.settingsModal.open();
  }

  openProjectPicker() {
    this.projectPickerModal.open();
  }

  async init() {
    const tInit0 = performance.now();
    this.setStatus('Initializing WebGPU...');
    this.gpu = await GPUContext.create(this.dom.canvas);
    const tGpu = performance.now();
    const { device } = this.gpu;

    this.engineUniformBuffer = device.createBuffer({
      label: 'Editor_Tier0_EngineUniformBuffer',
      size: EngineUniformSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.resources = new ResourceManager(this.gpu);
    this.resources.init();
    this.resources.streaming.onEvent = event => this._logTextureEvent(event);
    this.resources.streaming.debugEvents = typeof globalThis.electronAPI?.appendEditorLog === 'function';

    const localFS = await this.resources.mountElectronLocalFS();
    const tFs = performance.now();
    if (localFS && typeof window !== 'undefined' && typeof window.electronAPI?.getActiveProject === 'function') {
      try {
        this.activeProject = await window.electronAPI.getActiveProject();
      } catch (err) {
        console.warn('[EditorApp] Failed to read active project:', err.message);
      }
    }
    if (localFS) {
      this.refreshOnFocus = async () => {
        try {
          await localFS.refreshIndex();
        } catch (err) { console.warn('[EditorApp] Asset index refresh failed',err); }
      };
      window.addEventListener('focus',this.refreshOnFocus);
    }
    if (!localFS && typeof window !== 'undefined' && /^https?:$/i.test(window.location?.protocol || '')) {
      try {
        await this.resources.mountWebAssets();
      } catch (err) {
        console.warn('[EditorApp] Web manifest not loaded:', err.message);
      }
    }

    this.renderer = new DeferredRenderer(this.gpu, this.resources);
    await this.renderer.init(this.engineUniformBuffer);
    const tRenderer = performance.now();
    this.renderer.profiler.setEnabled(true);
    await this.renderer.warmUpPipelines();
    const tWarmup = performance.now();
    const initMsg = `[StartupProfile] EditorApp.init=${(tWarmup - tInit0).toFixed(1)}ms (gpu=${(tGpu - tInit0).toFixed(1)}, localFS=${(tFs - tGpu).toFixed(1)} [${localFS?.protocolBase ? 'owge-vfs' : 'ipc'}], renderer=${(tRenderer - tFs).toFixed(1)}, warmUpPipelines=${(tWarmup - tRenderer).toFixed(1)})`;
    console.log(initMsg);
    this.log(initMsg, 'info');

    this.cameraCtrl = new OrbitCameraController(this.dom.canvas, {
      yaw: 0.65,
      pitch: -0.32,
      distance: 8.5,
      target: [0, 1.0, 0],
      getOrbitTarget: () => this.getFocusTargetPos(),
      keybindings: this.keybindings,
    });

    if (typeof window !== 'undefined' && typeof window.electronAPI?.getProjectSavedState === 'function') {
      try {
        const savedState = await window.electronAPI.getProjectSavedState();
        if (savedState?.camera) {
          this.cameraCtrl.setState(savedState.camera);
        }
      } catch (err) {
        console.warn('[EditorApp] Failed to restore camera state:', err.message);
      }
    }

    this._bindGlobalControls();
    this._updateHeaderUI();
    this.setStatus('Ready');
  }

  setSceneWorkspace(workspace) {
    this.sceneWorkspace = workspace;
  }

  registerResourceEditor(editor) {
    this.resourceEditors.set(editor.id, editor);
  }

  setPieFactory(factory) {
    this._pieFactory = factory;
  }

  setStatus(msg) {
    this.log(msg, 'info');
  }

  _appendLogFile(level, text, d = new Date()) {
    const writer = globalThis.electronAPI?.appendEditorLog;
    if (typeof writer !== 'function') return;
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    const stamp = `${hh}:${mm}:${ss}.` + String(d.getMilliseconds()).padStart(3, '0');
    writer(stamp, level, text);
  }

  _logTextureEvent({type,path,width,height,bytes,previous,error}) {
    const prefix = '[Texture] ' + type + ' ';
    if (error) {
      this.log(prefix + path + ' · ' + (error.message ?? error),type === 'ERROR' ? 'error' : 'warn');
      return;
    }
    const from = previous ? previous.width + '×' + previous.height + ' → ' : '';
    const size = width + '×' + height + ' · ' + (bytes/1024).toFixed(1) + ' KiB';
    const message = prefix + from + size + ' · ' + path;
    if (this.textureDebugLogs) {
      this.log(message,'info',true);
    } else {
      this._appendLogFile('info',message);
    }
  }

  log(msg, level = 'info', deferRender = false) {
    const text = String(msg ?? '').trim();
    if (!text) return;
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    const time = `${hh}:${mm}:${ss}`;
    this.logs.push({ time, level, message: text });
    this._appendLogFile(level, text, d);
    while (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }
    if (deferRender) this._logDirty = true;
    else this._renderLogPanel();
  }

  _ensureLogPanel() {
    if (this._logPanelEl || typeof document === 'undefined') return this._logPanelEl;
    const stage = this.dom.canvas?.parentElement || this.dom.statusEl?.parentElement;
    if (!stage) return null;
    const panel = document.createElement('div');
    panel.className = 'ed-log-panel ed-hidden';
    const label = document.createElement('label');
    label.className = 'ed-log-debug';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = this.textureDebugLogs;
    toggle.addEventListener('change', () => {
      this.textureDebugLogs = toggle.checked;
      if (this.resources?.streaming) {
        this.resources.streaming.debugEvents = toggle.checked || typeof globalThis.electronAPI?.appendEditorLog === 'function';
      }
    });
    label.append(toggle,'贴图流式加载详情');
    this._logRows = document.createElement('div');
    panel.append(label,this._logRows);
    stage.appendChild(panel);
    this._logPanelEl = panel;
    return panel;
  }

  setLogViewVisible(visible) {
    this.logViewVisible = Boolean(visible);
    this._renderLogPanel();
    return this.logViewVisible;
  }

  toggleLogView() {
    return this.setLogViewVisible(!this.logViewVisible);
  }

  _renderLogPanel() {
    this._logDirty = false;
    if (!this.logViewVisible && !this._logPanelEl) return;
    const panel = this._ensureLogPanel();
    if (!panel) return;
    if (!this.logViewVisible) {
      panel.classList.add('ed-hidden');
      return;
    }
    panel.classList.remove('ed-hidden');
    this._logRows.textContent = '';
    for (let i = 0; i < this.logs.length; i++) {
      const entry = this.logs[i];
      const row = document.createElement('div');
      row.className = `ed-log-row is-${entry.level}`;
      const timeEl = document.createElement('span');
      timeEl.className = 'ed-log-time';
      timeEl.textContent = entry.time;
      const msgEl = document.createElement('span');
      msgEl.className = 'ed-log-msg';
      msgEl.textContent = entry.message;
      row.append(timeEl, msgEl);
      msgEl.title = entry.message;
      this._logRows.appendChild(row);
    }
  }

  _ensureStatusNodes() {
    if (this._statusNodes || !this.dom.statusEl) return this._statusNodes;
    const el = this.dom.statusEl;
    el.textContent = '';

    const mainRow = document.createElement('div');
    mainRow.className = 'ed-status-row';

    const fpsEl = document.createElement('span');
    fpsEl.className = 'ed-status-metric';

    const cpuEl = document.createElement('span');
    cpuEl.className = 'ed-status-metric';

    const gpuEl = document.createElement('span');
    gpuEl.className = 'ed-status-metric';

    const vramEl = document.createElement('span');
    vramEl.className = 'ed-status-metric';

    const ioEl = document.createElement('span');
    ioEl.className = 'ed-status-metric';

    const sep = () => {
      const s = document.createElement('span');
      s.className = 'ed-status-sep';
      s.textContent = '|';
      return s;
    };

    mainRow.append(fpsEl, sep(), cpuEl, sep(), gpuEl, sep(), vramEl, sep(), ioEl);

    const subRow = document.createElement('div');
    subRow.className = 'ed-status-sub ed-hidden';

    el.append(mainRow, subRow);
    this._statusNodes = { fpsEl, cpuEl, gpuEl, vramEl, ioEl, subRow };
    return this._statusNodes;
  }

  _formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${Math.round(bytes)} B`;
  }

  _applyThresholdTone(el, value, warnAt, hotAt) {
    el.classList.remove('ed-perf-warn', 'ed-perf-hot');
    if (value == null) return;
    if (value >= hotAt) el.classList.add('ed-perf-hot');
    else if (value >= warnAt) el.classList.add('ed-perf-warn');
  }

  _collectResourceTelemetry(dtSec) {
    const rm = this.resources;
    const textureBytes = rm?.gpuTextureBytes || 0;
    const budgetBytes = rm?.streaming?.maxResidentBytes || 0;

    let meshBytes = 0;
    const meshes = rm?.meshes;
    if (Array.isArray(meshes)) {
      for (let i = 0; i < meshes.length; i++) {
        const m = meshes[i];
        if (!m || m.disposed) continue;
        meshBytes += (m.vertexBuffer?.size || 0)
          + (m.indexBuffer?.size || 0)
          + (m.skinVertexBuffer?.size || 0)
          + (m.extVertexBuffer?.size || 0);
      }
    }

    const activeScene = this.pieSession?.getFrameView?.()?.scene || this.sceneWorkspace?.scene || null;
    const terrainBytes = activeScene?.terrain?.getGpuMemoryBytes?.() || 0;
    const vramBytes = textureBytes + terrainBytes + meshBytes;

    const io = rm?.vfs?.ioStats || null;
    const curBytes = io?.readBytes || 0;
    const curReqs = io?.readRequests || 0;
    const prevBytes = this._lastIoBytes ?? curBytes;
    const prevReqs = this._lastIoReqs ?? curReqs;
    this._lastIoBytes = curBytes;
    this._lastIoReqs = curReqs;

    const safeDt = Math.max(0.001, dtSec);
    const ioBytesPerSec = Math.max(0, (curBytes - prevBytes) / safeDt);
    const ioReqsPerSec = Math.max(0, (curReqs - prevReqs) / safeDt);

    return {
      vramBytes,
      textureBytes,
      terrainBytes,
      meshBytes,
      budgetBytes,
      ioBytesPerSec,
      ioReqsPerSec,
      ioInFlight: io?.inFlight || 0,
      ioTotalBytes: curBytes,
      ioTotalReqs: curReqs,
    };
  }

  _applyPerfTone(el, ms) {
    el.classList.remove('ed-perf-warn', 'ed-perf-hot');
    if (ms == null) return;
    if (ms >= 16.6) el.classList.add('ed-perf-hot');
    else if (ms >= 10) el.classList.add('ed-perf-warn');
  }

  _summarizeGpuModules(snapshot) {
    const groups = [
      { label: 'Scene', ms: 0, count: 0 },
      { label: 'Anim', ms: 0, count: 0 },
      { label: 'Particle', ms: 0, count: 0 },
      { label: 'Cull', ms: 0, count: 0 },
      { label: 'Shadow', ms: 0, count: 0 },
      { label: 'GBuf', ms: 0, count: 0 },
      { label: 'Light', ms: 0, count: 0 },
      { label: 'Fwd', ms: 0, count: 0 },
      { label: 'Post', ms: 0, count: 0 },
    ];
    const stats = snapshot?.stats;
    if (!stats) return [];
    for (const [name, stat] of Object.entries(stats)) {
      if (name === 'GPU span' || name === 'CPU encode') continue;
      let idx = -1;
      if (name === 'Node patch' || name === 'Transform') idx = 0;
      else if (name.startsWith('Anim ')) idx = 1;
      else if (name.startsWith('Particle')) idx = 2;
      else if (name === 'Reset indirect' || name === 'Culling') idx = 3;
      else if (name === 'Shadow') idx = 4;
      else if (name.startsWith('GBuffer')) idx = 5;
      else if (name.startsWith('Lighting')) idx = 6;
      else if (name.startsWith('Forward')) idx = 7;
      else if (name.startsWith('Post') || name === 'PIP overlay') idx = 8;
      if (idx >= 0) {
        groups[idx].ms += stat.avg;
        groups[idx].count++;
      }
    }
    return groups.filter(g => g.count > 0);
  }

  _renderStatus() {
    const nodes = this._ensureStatusNodes();
    if (!nodes) return;
    const p = this._perfSummary;
    nodes.fpsEl.textContent = `${this.currentFps} FPS`;
    nodes.cpuEl.textContent = `CPU ${p.cpuTotal.toFixed(2)}ms (Upd ${p.cpuUpdate.toFixed(2)} · Enc ${p.cpuRender.toFixed(2)})`;
    this._applyPerfTone(nodes.cpuEl, p.cpuTotal);

    if (!p.gpuSupported) {
      nodes.gpuEl.textContent = 'GPU N/A';
      this._applyPerfTone(nodes.gpuEl, null);
    } else if (p.gpuSpan == null) {
      nodes.gpuEl.textContent = 'GPU …';
      this._applyPerfTone(nodes.gpuEl, null);
    } else {
      nodes.gpuEl.textContent = `GPU ${p.gpuSpan.toFixed(2)}ms`;
      this._applyPerfTone(nodes.gpuEl, p.gpuSpan);
    }

    if (nodes.vramEl) {
      const vramBytes = p.vramBytes ?? 0;
      nodes.vramEl.textContent = `VRAM ${this._formatBytes(vramBytes)}`;
      const budgetStr = p.budgetBytes > 0 ? ` | TexBudget: ${this._formatBytes(p.budgetBytes)}` : '';
      nodes.vramEl.title = `Textures: ${this._formatBytes(p.textureBytes || 0)} | Terrain: ${this._formatBytes(p.terrainBytes || 0)} | Meshes: ${this._formatBytes(p.meshBytes || 0)}${budgetStr}`;
      const warnVram = p.budgetBytes > 0 ? p.budgetBytes * 1.1 : 512 * 1024 * 1024;
      const hotVram = p.budgetBytes > 0 ? p.budgetBytes * 1.5 : 1024 * 1024 * 1024;
      this._applyThresholdTone(nodes.vramEl, vramBytes, warnVram, hotVram);
    }

    if (nodes.ioEl) {
      const bps = p.ioBytesPerSec ?? 0;
      const rps = Math.round(p.ioReqsPerSec ?? 0);
      nodes.ioEl.textContent = rps > 0 || bps > 0
        ? `IO ${this._formatBytes(bps)}/s (${rps}/s)`
        : 'IO 0 B/s';
      nodes.ioEl.title = `In-flight: ${p.ioInFlight || 0} | Total: ${this._formatBytes(p.ioTotalBytes || 0)} (${p.ioTotalReqs || 0} reqs)`;
      const ioLevel = Math.max(
        bps >= 50 * 1024 * 1024 || rps >= 150 ? 2 : 0,
        bps >= 10 * 1024 * 1024 || rps >= 50 ? 1 : 0
      );
      this._applyThresholdTone(nodes.ioEl, ioLevel, 1, 2);
    }

    if (p.gpuSupported && p.gpuModules.length > 0) {
      nodes.subRow.textContent = 'GPU  ' + p.gpuModules.map(m => `${m.label} ${m.ms.toFixed(2)}`).join(' · ') + ' ms';
      nodes.subRow.classList.remove('ed-hidden');
    } else {
      nodes.subRow.classList.add('ed-hidden');
    }
  }

  /**
   * 进入指定类型的原地资源编辑模式（如 'animation'）。
   * @param {string} editorId
   * @param {object} [context]
   */
  async openResourceEditor(editorId, context = {}) {
    if (this.pieSession) {
      // 游戏运行中点击 Debug StateMachine 时，直接挂载实时只读 AnimSM 监视面板，无需退出 PIE
      if (editorId === 'animsm' && this.pieSession.hasAnimSM) {
        this.pieSession.setAnimSMDebugEnabled?.(true);
        return true;
      }
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        const confirmed = window.confirm('当前正在运行游戏，进入资源编辑模式将退出游戏，是否继续？');
        if (!confirmed) return false;
      }
      await this.stopPlay();
    }
    const editor = this.resourceEditors.get(editorId);
    if (!editor) {
      throw new Error(`[EditorApp] ResourceEditor "${editorId}" not registered.`);
    }
    if (this.activeResourceEditor && this.activeResourceEditor !== editor) {
      const closed = await this.closeResourceEditor();
      if (closed === false) return false;
    }

    this.activeResourceEditor = editor;
    await editor.enter({
      scene: this.sceneWorkspace?.scene,
      ...context,
    });
    this._updateHeaderUI();
    return true;
  }

  _confirmUnsavedExit(editor) {
    if (typeof document === 'undefined') return Promise.resolve('discard');
    if (this._unsavedDialogOpen) return Promise.resolve('cancel');
    this._unsavedDialogOpen = true;
    const files = editor.getPendingSaveFiles?.() || [];

    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'ed-modal-backdrop';

      const modal = document.createElement('div');
      modal.className = 'ed-modal ed-unsaved-modal';

      const header = document.createElement('div');
      header.className = 'ed-modal-header';
      const title = document.createElement('div');
      title.className = 'ed-modal-title';
      title.textContent = 'Unsaved Changes';
      header.appendChild(title);

      const body = document.createElement('div');
      body.className = 'ed-unsaved-body';
      const desc = document.createElement('div');
      desc.className = 'ed-hint';
      desc.textContent = files.length > 0
        ? '退出前是否保存以下修改过的文件？'
        : '当前编辑有未保存修改，退出前是否保存？';
      body.appendChild(desc);

      if (files.length > 0) {
        const list = document.createElement('div');
        list.className = 'ed-unsaved-list';
        for (const f of files) {
          const item = document.createElement('div');
          item.className = 'ed-unsaved-file';
          item.textContent = f;
          list.appendChild(item);
        }
        body.appendChild(list);
      }

      const actions = document.createElement('div');
      actions.className = 'ed-modal-actions';

      const finish = (choice) => {
        window.removeEventListener('keydown', onKey);
        backdrop.remove();
        this._unsavedDialogOpen = false;
        resolve(choice);
      };

      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish('cancel');
        }
      };

      const mkBtn = (text, cls, choice) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `ed-btn ${cls}`;
        b.textContent = text;
        b.addEventListener('click', () => finish(choice));
        return b;
      };

      actions.append(
        mkBtn('Cancel', '', 'cancel'),
        mkBtn('Discard', 'ed-btn-danger', 'discard'),
        mkBtn('Save & Exit', 'ed-btn-primary', 'save')
      );

      modal.append(header, body, actions);
      backdrop.appendChild(modal);
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) finish('cancel');
      });
      window.addEventListener('keydown', onKey);
      document.body.appendChild(backdrop);
    });
  }

  async closeResourceEditor() {
    if (!this.activeResourceEditor) return true;
    const ed = this.activeResourceEditor;
    if (ed.dirty) {
      const choice = await this._confirmUnsavedExit(ed);
      if (choice === 'cancel') return false;
      if (choice === 'save') {
        await ed.save({ overwriteVfs: true });
        if (ed.dirty) return false;
      }
    }
    this.activeResourceEditor = null;
    await ed.exit();
    this.dom.bottomPanelEl.innerHTML = '';
    this.dom.bottomPanelEl.classList.add('ed-hidden');
    this.sceneWorkspace?.refreshPanels();
    this._updateHeaderUI();
    return true;
  }

  async saveActiveResource() {
    if (!this.activeResourceEditor) return;
    await this.activeResourceEditor.save({ overwriteVfs: true });
    this._updateHeaderUI();
  }

  /**
   * 同进程 Play-In-Editor（共享 GPUContext / ResourceManager / DeferredRenderer，秒启零重载）。
   * @param {((host: object) => Promise<object> | object) | null} [customFactory]
   */
  async startPlay(customFactory = null) {
    if (this.pieSession || this.activeResourceEditor) return;
    const factory = customFactory || this._pieFactory;
    if (!factory) {
      this.setStatus('No PIE runtime configured');
      return;
    }

    this.cameraCtrl.enabled = false;
    this.setStatus('Starting Play-In-Editor...');
    let session;
    try {
      session = await factory({
        app: this,
        gpu: this.gpu,
        resources: this.resources,
        renderer: this.renderer,
        canvas: this.dom.canvas,
        sceneWorkspace: this.sceneWorkspace,
        activeResourceEditor: this.activeResourceEditor,
      });
    } catch (err) {
      this.cameraCtrl.enabled = true;
      this.setStatus(`PIE failed: ${err.message}`);
      console.error('[EditorApp] startPlay failed:', err);
      return;
    }
    if (!session) {
      this.cameraCtrl.enabled = true;
      this.setStatus('PIE cancelled');
      return;
    }
    this.pieSession = session;
    this._updateHeaderUI();
    this.setStatus('Playing in Editor (Press Esc or Stop to exit)');
  }

  async stopPlay() {
    if (!this.pieSession) return;
    const session = this.pieSession;
    this.pieSession = null;
    try {
      await session.dispose?.();
    } finally {
      this.cameraCtrl.enabled = true;
      this._updateHeaderUI();
      this.setStatus('Returned to Editor');
    }
  }

  _updateHeaderUI() {
    const inPie = Boolean(this.pieSession);
    const resEd = this.activeResourceEditor;

    if (this.dom.breadcrumbEl) {
      if (inPie) {
        this.dom.breadcrumbEl.textContent = 'Scene  ▸  ▶ Play In Editor (Shared VRAM)';
      } else if (resEd) {
        const tgtName = resEd.targetObject?.name || 'Standalone Asset';
        const dirtyMark = resEd.dirty ? ' *' : '';
        this.dom.breadcrumbEl.textContent = `Scene  ▸  ${resEd.title}: ${tgtName}${dirtyMark}`;
      } else {
        this.dom.breadcrumbEl.textContent = 'Scene Workspace';
      }
    }

    if (this.dom.playBtnEl) {
      this.dom.playBtnEl.textContent = inPie ? '■ Stop' : '▶ Play';
      this.dom.playBtnEl.classList.toggle('ed-btn-danger', inPie);
      this.dom.playBtnEl.classList.toggle('ed-btn-accent', !inPie);
      this.dom.playBtnEl.disabled = !inPie && Boolean(resEd);
    }
    if (this.dom.recordBtnEl) {
      const isRec = Boolean(inPie && this.pieSession.isRecording?.());
      const isRep = Boolean(inPie && this.pieSession.isReplaying?.());
      if (isRec) {
        const sec = Math.floor(this.pieSession.getRecordingElapsedSec?.() || 0);
        const mm = String(Math.floor(sec / 60)).padStart(2, '0');
        const ss = String(sec % 60).padStart(2, '0');
        this.dom.recordBtnEl.textContent = `■ Stop (${mm}:${ss})`;
      } else {
        this.dom.recordBtnEl.textContent = '● Rec';
      }
      this.dom.recordBtnEl.classList.toggle('is-recording', isRec);
      this.dom.recordBtnEl.disabled = !inPie || isRep;
    }
    if (this.dom.playModeSelectEl) {
      this.dom.playModeSelectEl.disabled = inPie;
    }
    if (this.dom.exitResourceBtnEl) {
      this.dom.exitResourceBtnEl.classList.toggle('ed-hidden', !resEd || inPie);
    }
    if (this.dom.saveResourceBtnEl) {
      this.dom.saveResourceBtnEl.classList.toggle('ed-hidden', !resEd || inPie);
    }
  }

  getFocusTargetPos() {
    const focusTarget = this.activeResourceEditor?.anchorTransform?.pos
      || this.sceneWorkspace?.getSelectedWorldPos();
    return focusTarget ? [focusTarget[0], focusTarget[1] + 0.9, focusTarget[2]] : null;
  }

  _bindGlobalControls() {
    this.dom.playBtnEl?.addEventListener('click', () => {
      if (this.pieSession) {
        this.stopPlay();
      } else {
        this.startPlay();
      }
    });
    this.dom.recordBtnEl?.addEventListener('click', () => {
      this.pieSession?.toggleRecording?.();
    });
    this.dom.playModeSelectEl?.addEventListener('change', (e) => {
      const val = e.target?.value;
      if (val === 'standalone' || val === 'net_client') {
        this.playMode = val;
      }
    });
    this.dom.exitResourceBtnEl?.addEventListener('click', () => this.closeResourceEditor());
    this.dom.saveResourceBtnEl?.addEventListener('click', () => this.saveActiveResource());

    this._onKeyDown = (e) => {
      if (this.settingsModal?.isOpen || this._unsavedDialogOpen) return;

      const active = document.activeElement;
      const isTyping = active && (
        active.tagName === 'INPUT'
        || active.tagName === 'TEXTAREA'
        || active.tagName === 'SELECT'
        || active.isContentEditable
      );

      if (this.keybindings.matchesEvent('editor.exitMode', e)) {
        if (this.pieSession) {
          this.stopPlay();
        } else if (this.activeResourceEditor) {
          this.closeResourceEditor();
        }
        return;
      }

      if (this.keybindings.matchesEvent('editor.settings', e)) {
        e.preventDefault();
        this.openSettings();
        return;
      }

      if (this.keybindings.matchesEvent('editor.playToggle', e)) {
        e.preventDefault();
        if (this.pieSession) this.stopPlay();
        else this.startPlay();
        return;
      }

      if (this.keybindings.matchesEvent('editor.recordToggle', e)) {
        if (this.pieSession && !this.pieSession.isReplaying?.()) {
          e.preventDefault();
          this.pieSession.toggleRecording?.();
        }
        return;
      }

      if (this.keybindings.matchesEvent('editor.openScene', e)) {
        e.preventDefault();
        (async () => {
          if (this.activeResourceEditor) {
            const closed = await this.closeResourceEditor();
            if (!closed) return;
          }
          await this.sceneWorkspace?.openSceneFile();
        })();
        return;
      }

      if (this.keybindings.matchesEvent('editor.saveScene', e)) {
        e.preventDefault();
        if (this.activeResourceEditor) {
          this.saveActiveResource();
        } else {
          this.sceneWorkspace?.saveSceneFile({ saveAs: false });
        }
        return;
      }

      if (this.keybindings.matchesEvent('editor.saveSceneAs', e)) {
        e.preventDefault();
        this.sceneWorkspace?.saveSceneFile({ saveAs: true });
        return;
      }

      if (isTyping || this.pieSession) return;

      if (this.keybindings.matchesEvent('viewport.focus', e)) {
        const focusTarget = this.getFocusTargetPos();
        if (focusTarget) {
          this.cameraCtrl.focusOn(focusTarget);
        }
      } else if (this.keybindings.matchesEvent('viewport.delete', e) && !this.activeResourceEditor) {
        const sel = this.sceneWorkspace?.getSelectedObject?.();
        if (sel) {
          this.sceneWorkspace.deleteObject(sel.id);
        }
      }
    };
    window.addEventListener('keydown', this._onKeyDown);

    this._onResize = () => {
      this._applyPanelWidths();
      this._resizeCanvas();
    };
    window.addEventListener('resize', this._onResize);
    this._bindPanelSplitters();
  }

  _bindPanelSplitters() {
    const mainEl = this.dom.leftPanelEl?.parentElement;
    if (!mainEl || typeof document === 'undefined') return;
    this._mainEl = mainEl;
    this._leftWidthDefault = 260;
    this._rightWidthDefault = 290;
    this._leftWidth = this._loadPanelWidth('lastdance.editor.leftWidth', this._leftWidthDefault);
    this._rightWidth = this._loadPanelWidth('lastdance.editor.rightWidth', this._rightWidthDefault);
    this._applyPanelWidths();

    this._splitterDisposers = [];
    for (const side of ['left', 'right']) {
      const handle = document.createElement('div');
      handle.className = `ed-panel-splitter is-${side}`;
      handle.title = 'Drag to resize (double-click to reset)';
      mainEl.appendChild(handle);

      const onPointerDown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const startX = e.clientX;
        const startW = side === 'left' ? this._leftWidth : this._rightWidth;
        handle.classList.add('is-dragging');
        document.body.classList.add('ed-is-resizing');
        try {
          handle.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }

        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          if (side === 'left') {
            this._leftWidth = startW + dx;
          } else {
            this._rightWidth = startW - dx;
          }
          this._applyPanelWidths();
          this._resizeCanvas();
        };

        const onUp = (ev) => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          handle.classList.remove('is-dragging');
          document.body.classList.remove('ed-is-resizing');
          try {
            handle.releasePointerCapture(ev.pointerId);
          } catch {
            // ignore
          }
          this._savePanelWidth(
            side === 'left' ? 'lastdance.editor.leftWidth' : 'lastdance.editor.rightWidth',
            side === 'left' ? this._leftWidth : this._rightWidth
          );
          this._resizeCanvas();
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      };

      const onDblClick = () => {
        if (side === 'left') {
          this._leftWidth = this._leftWidthDefault;
          this._savePanelWidth('lastdance.editor.leftWidth', this._leftWidth);
        } else {
          this._rightWidth = this._rightWidthDefault;
          this._savePanelWidth('lastdance.editor.rightWidth', this._rightWidth);
        }
        this._applyPanelWidths();
        this._resizeCanvas();
      };

      handle.addEventListener('pointerdown', onPointerDown);
      handle.addEventListener('dblclick', onDblClick);
      this._splitterDisposers.push(() => {
        handle.removeEventListener('pointerdown', onPointerDown);
        handle.removeEventListener('dblclick', onDblClick);
        handle.remove();
      });
    }
  }

  _loadPanelWidth(key, fallback) {
    try {
      const raw = Number.parseFloat(window.localStorage?.getItem(key) || '');
      return Number.isFinite(raw) && raw > 0 ? raw : fallback;
    } catch {
      return fallback;
    }
  }

  _savePanelWidth(key, value) {
    try {
      window.localStorage?.setItem(key, String(Math.round(value)));
    } catch {
      // ignore
    }
  }

  _applyPanelWidths() {
    if (!this._mainEl) return;
    const minPanel = 180;
    const minCenter = 240;
    const totalW = this._mainEl.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const maxTotalPanels = Math.max(minPanel * 2, totalW - minCenter);

    let leftW = Math.max(minPanel, this._leftWidth ?? 260);
    let rightW = Math.max(minPanel, this._rightWidth ?? 290);
    if (leftW + rightW > maxTotalPanels) {
      const overflow = leftW + rightW - maxTotalPanels;
      const leftShrink = Math.min(leftW - minPanel, overflow * 0.5);
      const rightShrink = Math.min(rightW - minPanel, overflow - leftShrink);
      leftW -= leftShrink + Math.max(0, overflow - leftShrink - rightShrink);
      rightW -= rightShrink;
    }
    this._leftWidth = Math.max(minPanel, Math.round(leftW));
    this._rightWidth = Math.max(minPanel, Math.round(rightW));
    this._mainEl.style.setProperty('--ed-left-width', `${this._leftWidth}px`);
    this._mainEl.style.setProperty('--ed-right-width', `${this._rightWidth}px`);
  }

  _resizeCanvas() {
    const rect = this.dom.canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect ? rect.width : window.innerWidth));
    const h = Math.max(1, Math.floor(rect ? rect.height : window.innerHeight));
    this.gpu.resize(w, h);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._resizeCanvas();
    this.rafId = requestAnimationFrame(this._tick);
  }

  _tick = (now) => {
    if (!this.running) return;
    this._resizeCanvas();
    if (this._logDirty) this._renderLogPanel();

    const timeSec = (now - this.startTime) * 0.001;
    const deltaSec = Math.min(0.1, (now - this.lastFrameTime) * 0.001);
    this.lastFrameTime = now;

    const aspect = this.gpu.width / Math.max(1, this.gpu.height);

    const tUpdateStart = performance.now();
    if (this.pieSession) {
      this.pieSession.update(timeSec, deltaSec, aspect);
      const view = this.pieSession.getFrameView();
      const tRenderStart = performance.now();
      if (view?.scene && view?.cameras?.length > 0) {
        this.renderer.beginFrame(timeSec, deltaSec, this.frameId);
        this.renderer.render(view.scene, view.cameras, view.options || {});
      }
      const tRenderEnd = performance.now();
      this._cpuUpdateAccumMs += tRenderStart - tUpdateStart;
      this._cpuRenderAccumMs += tRenderEnd - tRenderStart;
      this._cpuFrames++;
    } else if (this.sceneWorkspace?.scene) {
      this.sceneWorkspace.update(deltaSec);
      this.activeResourceEditor?.update(deltaSec);
      const cam = this.cameraCtrl.update(aspect, deltaSec);
      const tRenderStart = performance.now();
      this.renderer.beginFrame(timeSec, deltaSec, this.frameId);
      this.sceneWorkspace.scene.streamingFocusNodeId = this.activeResourceEditor?.previewRootNodeId
        ?? this.sceneWorkspace.getSelectedObject()?.nodeId;
      this.renderer.render(this.sceneWorkspace.scene, [cam]);
      const tRenderEnd = performance.now();
      this._cpuUpdateAccumMs += tRenderStart - tUpdateStart;
      this._cpuRenderAccumMs += tRenderEnd - tRenderStart;
      this._cpuFrames++;
    }

    this.frameId++;
    this.fpsFrames++;
    if (now - this.lastFpsTime >= 500) {
      const windowSec = (now - this.lastFpsTime) * 0.001;
      this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.lastFpsTime));
      this.fpsFrames = 0;
      this.lastFpsTime = now;

      const frames = Math.max(1, this._cpuFrames);
      const cpuUpdate = this._cpuUpdateAccumMs / frames;
      const cpuRender = this._cpuRenderAccumMs / frames;
      this._cpuUpdateAccumMs = 0;
      this._cpuRenderAccumMs = 0;
      this._cpuFrames = 0;

      const snap = this.renderer?.profiler?.snapshot();
      const telemetry = this._collectResourceTelemetry(windowSec);
      this._perfSummary = {
        cpuTotal: cpuUpdate + cpuRender,
        cpuUpdate,
        cpuRender,
        gpuSupported: !!snap?.supported,
        gpuSpan: snap?.stats?.['GPU span']?.avg ?? null,
        gpuModules: snap?.supported ? this._summarizeGpuModules(snap) : [],
        ...telemetry,
      };
      this._renderStatus();
    }

    this.rafId = requestAnimationFrame(this._tick);
  };

  async dispose() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.refreshOnFocus) window.removeEventListener('focus',this.refreshOnFocus);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('resize', this._onResize);
    if (Array.isArray(this._splitterDisposers)) {
      for (const fn of this._splitterDisposers) fn();
      this._splitterDisposers.length = 0;
    }
    if (typeof document !== 'undefined') {
      document.body?.classList?.remove('ed-is-resizing');
    }
    if (this.resources) this.resources.streaming.onEvent = null;
    this._logPanelEl?.remove();
    this._logRows = null;
    this._logPanelEl = null;
    if (this.pieSession) await this.stopPlay();
    if (this.activeResourceEditor) await this.closeResourceEditor();
    if (this.cameraCtrl && typeof window !== 'undefined' && typeof window.electronAPI?.updateProjectSavedState === 'function') {
      try {
        await window.electronAPI.updateProjectSavedState({
          camera: {
            ...this.cameraCtrl.getState(),
            updatedAt: new Date().toISOString(),
          },
        });
      } catch (err) {
        console.warn('[EditorApp] Failed to persist camera state:', err);
      }
    }
    this.sceneWorkspace?.dispose();
    this.cameraCtrl?.dispose();
    this.renderer?.dispose();
    this.resources?.dispose();
    this.engineUniformBuffer?.destroy();
  }
}
