/**
 * SceneWorkspace：编辑器主场景工作区。
 * - 持有主 `Scene`、地面网格/坐标轴辅助线与场景对象列表（Box / GLB Skinned Character / 未来扩展特效与灯光）；
 * - 选中带骨架对象后可一键进入原地 `Resource Edit`（自动隐藏原节点并生成临时预览对象）；
 * - 支持加载 VFS 资产（如 `/Player_Child/Player_Child.glb`）或本地磁盘 `.glb` 放入场景。
 */

import { Scene } from '../../src/scene/Scene.js';
import { INVALID_ID } from '../../src/scene/LevelPageAllocator.js';
import { DefaultPBRShader, createBoxMesh } from '../../src/resource/ResourceManager.js';
import { MemoryFileSystem, normalizeLogicalPath } from '../../src/resource/VirtualFileSystem.js';
import { computeNodeWorldTransform } from '../../src/scene/PhysicsSync.js';
import {
  loadSceneFromData,
  serializeSceneData,
  serializePrefabData,
  expandNodesWithPrefabs,
  topoSortNodes,
  resolveMeshMaterials,
} from '../../src/scene/SceneSerializer.js';
import { createBlackboard } from '../../src/scene/EntityBlackboard.js';
import { Quat } from '../../src/math/Math.js';
import { Lines3D } from '../../src/scene/Lines3D.js';
import {
  NodeDebugDraw,
  normalizeNodeDebugDrawConfig,
  serializeNodeDebugDrawConfig,
} from '../../src/scene/NodeDebugDraw.js';
import { Primitives3D } from '../../src/scene/Primitives3D.js';
import {
  DEFAULT_NAVMESH_CONFIG,
  buildNavMeshFromSceneDoc,
  deserializeNavMeshDoc,
  extractNavMeshTriangles,
  extractNavMeshWireframe,
  serializeNavMeshDoc,
} from '../../../shared/navigation/NavMeshBuilder.js';
import { ViewportGizmos } from '../Core/ViewportGizmos.js';
import { FileIO } from '../Core/FileIO.js';
import { renderSceneHierarchy, renderSceneInspector } from './ScenePanels.js';

export class SceneWorkspace {
  /**
   * @param {import('../Core/EditorApp.js').EditorApp} app
   */
  constructor(app) {
    this.app = app;
    this.scene = null;
    this.gizmos = null;
    this.boxMesh = null;
    this.defaultMat = null;
    this.floorMat = null;

    /** @type {Array<{ id: string, name: string, nameLower: string, type: 'box' | 'skinned_glb' | 'empty', nodeId: number, glbAsset?: object, animInst?: object, rawBytes?: Uint8Array | null, vfsPath?: string | null, eulerDeg: number[] }>} */
    this.objects = [];
    /** @type {Map<string, object>} */
    this.objectMap = new Map();
    this.selectedId = null;
    this.searchQuery = '';
    this._idCounter = 1;
    this._qTmp = new Float32Array(4);
    this._hierarchyView = null;
    this._objectsRevision = 0;
    this._hierarchyDirty = false;
    this._hierarchyScrollToSelected = false;
    this._inspectorDirty = false;
    this._inspectorRenderedSnapshot = null;
    this._pendingAdded = 0;
    this._pendingRemoved = 0;
    /** @type {Set<string>} */
    this._hierarchyFreezeReasons = new Set();
    this.hierarchyBatchSize = 50;
    /** @type {MemoryFileSystem | null} */
    this._prefabMemFS = null;
    /** @type {Map<string, object>} vfsPath -> prefab JSON doc */
    this._prefabDocs = new Map();
    /** @type {string | null} */
    this.sceneVfsPath = null;
    /** @type {any} */
    this.sceneDoc = null;
    /** @type {any} */
    this.navMesh = null;
    /** @type {Primitives3D | null} */
    this.navMeshFill = null;
    /** @type {Lines3D | null} */
    this.navMeshLines = null;
    this.navMeshVisible = true;
    this.navMeshConfig = { ...DEFAULT_NAVMESH_CONFIG };
    this.navMeshStats = null;
    this.navMeshSavedPath = null;
    /** @type {'object' | 'scene'} */
    this.inspectorTab = 'object';
    /** @type {'nav'} */
    this.sceneSettingsTab = 'nav';
  }

  _disposeCurrentScene() {
    for (const obj of [...this.objects]) {
      this._disposeObjectRuntime(obj);
    }
    this.objects.length = 0;
    this.objectMap.clear();
    this.selectedId = null;
    this._objectsRevision++;
    this._pendingAdded = 0;
    this._pendingRemoved = 0;
    this._hierarchyDirty = true;
    this._inspectorDirty = true;
    this._inspectorRenderedSnapshot = null;

    this.navMesh = null;
    this.navMeshStats = null;
    this.navMeshSavedPath = null;
    this.navMeshConfig = { ...DEFAULT_NAVMESH_CONFIG };
    if (this.navMeshFill) {
      this.scene?.removeForwardRenderable?.(this.navMeshFill);
      this.navMeshFill.dispose();
      this.navMeshFill = null;
    }
    if (this.navMeshLines) {
      this.scene?.removeForwardRenderable?.(this.navMeshLines);
      this.navMeshLines.dispose();
      this.navMeshLines = null;
    }

    if (this.gizmos) {
      this.gizmos.dispose();
      this.gizmos = null;
    }

    const oldScene = this.scene;
    this.scene = null;
    oldScene?.dispose();
    this.app?.resources?.flushPendingDestroys?.();
  }

  async _createFreshScene(name = 'Editor_MainScene') {
    const { gpu, resources } = this.app;
    const scene = new Scene(gpu, { name, maxPages: 128, resources });
    await scene.init();

    scene.dirLight.direction = [-0.45, -0.82, -0.35];
    scene.dirLight.color = [1.0, 0.97, 0.92];
    scene.dirLight.intensity = 3.0;
    scene.dirLight.shadowExtent = 18;
    scene.ambient = { color: [0.26, 0.30, 0.38], intensity: 0.8 };

    scene.addPointLight({
      nodeId: INVALID_ID,
      localOffset: [-5, 4.5, 5],
      color: [0.4, 0.78, 1.0],
      intensity: 12.0,
      radius: 16.0,
    });
    scene.addPointLight({
      nodeId: INVALID_ID,
      localOffset: [5, 4.5, -5],
      color: [1.0, 0.62, 0.35],
      intensity: 12.0,
      radius: 16.0,
    });

    // 地面（非编辑对象，仅作阴影接收面）
    scene.createMeshNode({
      mesh: this.boxMesh,
      material: this.floorMat,
      pos: [0, -0.25, 0],
      scale: [40, 0.5, 40],
      castShadow: false,
    });

    const gizmos = new ViewportGizmos(gpu, scene);
    await gizmos.init({ halfExtent: 16, step: 1 });

    this.scene = scene;
    this.gizmos = gizmos;
    return scene;
  }

  async init() {
    const { resources, renderer } = this.app;

    this.boxMesh = createBoxMesh(resources, 'Editor_BoxMesh');
    this.floorMat = resources.createMaterial({
      label: 'Editor_FloorMat',
      effect: DefaultPBRShader,
      baseColor: [0.24, 0.26, 0.30, 1.0],
      metallic: 0.05,
      roughness: 0.88,
      persistent: true,
    });
    this.defaultMat = resources.createMaterial({
      label: 'Editor_DefaultMat',
      effect: DefaultPBRShader,
      baseColor: [0.58, 0.66, 0.78, 1.0],
      metallic: 0.15,
      roughness: 0.5,
      persistent: true,
    });

    const startupScene = typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search || '').get('scene')
      : null;
    const activeProject = this.app.activeProject || null;

    let loadedInitialScene = false;
    if (startupScene === 'net_arena') {
      await this.loadNetArenaScene();
      loadedInitialScene = true;
    }

    if (!loadedInitialScene && typeof window !== 'undefined' && typeof window.electronAPI?.readLastOpenedScene === 'function') {
      try {
        const lastScene = await window.electronAPI.readLastOpenedScene();
        if (lastScene?.text) {
          const label = lastScene.vfsPath || lastScene.name || lastScene.diskPath;
          this.app.setStatus(`Loading last opened scene ${label}...`);
          const doc = JSON.parse(lastScene.text);
          this.sceneVfsPath = lastScene.vfsPath || this._resolveVfsPathFromDiskPath(lastScene.diskPath);
          await this.loadSceneDoc(doc);
          const projPrefix = activeProject?.name ? `${activeProject.name} — ` : '';
          this.app.setStatus(`Loaded ${projPrefix}${label}`);
          loadedInitialScene = true;
        }
      } catch (err) {
        console.warn('[SceneWorkspace] Failed to auto-load last opened scene:', err);
      }
    }

    if (!loadedInitialScene) {
      if (activeProject?.defaultScene && await resources.vfs.existsAsync(activeProject.defaultScene)) {
        try {
          this.app.setStatus(`Loading default scene ${activeProject.defaultScene}...`);
          const text = await resources.vfs.readText(activeProject.defaultScene);
          const doc = JSON.parse(text);
          this.sceneVfsPath = activeProject.defaultScene;
          await this.loadSceneDoc(doc);
          this.app.setStatus(`Loaded ${activeProject.name} — ${activeProject.defaultScene}`);
          loadedInitialScene = true;
        } catch (err) {
          console.warn('[SceneWorkspace] Failed to auto-load project default scene:', err);
          this.app.setStatus(`Failed to load ${activeProject.defaultScene}: ${err.message}`);
        }
      }
    }

    if (!loadedInitialScene) {
      if (!this.scene) {
        await this._createFreshScene('Editor_MainScene');
      }
      if (!activeProject || activeProject.isBuiltin) {
        // 参照台阶（方便原地编辑 Root Motion 时直接参照真实高度）
        this.addBox({ name: 'Ref_Step_0.3m', pos: [2.8, 0.15, 0], scale: [1.2, 0.3, 2.6] });
        this.addBox({ name: 'Ref_Step_0.6m', pos: [4.0, 0.30, 0], scale: [1.2, 0.6, 2.6] });

        // 若 VFS 中存在 PlayerChild.prefab.json，优先通过 Prefab（显式组合 .glb + AnimSM + Blackboard）装配默认角色
        const defaultPrefab = '/Player_Child/PlayerChild.prefab.json';
        const defaultGlb = '/Player_Child/Player_Child.glb';
        if (await resources.vfs.existsAsync(defaultPrefab)) {
          try {
            this.app.setStatus(`Loading ${defaultPrefab}...`);
            await this.spawnPrefab(defaultPrefab, { pos: [0, 0, 0], scale: [1.35, 1.35, 1.35] });
          } catch (err) {
            console.warn('[SceneWorkspace] Failed to auto-load default Prefab:', err);
          }
        } else if (await resources.vfs.existsAsync(defaultGlb)) {
          try {
            this.app.setStatus(`Loading ${defaultGlb}...`);
            await this.spawnGLBFromVFS(defaultGlb, { pos: [0, 0, 0], scale: [1.35, 1.35, 1.35] });
          } catch (err) {
            console.warn('[SceneWorkspace] Failed to auto-load default GLB:', err);
          }
        }
      } else {
        this.app.setStatus(`Project "${activeProject.name}" loaded (no default scene found)`);
      }
      await renderer.warmUpScene(this.scene);
      this.refreshPanels();
    }
  }

  /**
   * 一键切换到零模型加载的 30m × 20m NetArena 网络同步测试场景。
   */
  async loadNetArenaScene() {
    const vfsPath = '/scenes/net_arena.scene.json';
    let doc = null;
    if (await this.app.resources?.vfs?.existsAsync(vfsPath)) {
      const text = await this.app.resources.vfs.readText(vfsPath);
      doc = JSON.parse(text);
    } else {
      doc = {
        version: 1,
        name: 'NetArena_30x20',
        nodes: [
          { id: 'wall_north', name: 'Wall_North', pos: [0, 0.75, -10.25], scale: [30.5, 1.5, 0.5], components: { mesh: { primitive: 'box' } } },
          { id: 'wall_south', name: 'Wall_South', pos: [0, 0.75, 10.25], scale: [30.5, 1.5, 0.5], components: { mesh: { primitive: 'box' } } },
          { id: 'wall_west', name: 'Wall_West', pos: [-15.25, 0.75, 0], scale: [0.5, 1.5, 20], components: { mesh: { primitive: 'box' } } },
          { id: 'wall_east', name: 'Wall_East', pos: [15.25, 0.75, 0], scale: [0.5, 1.5, 20], components: { mesh: { primitive: 'box' } } },
          { id: 'pillar_left', name: 'Pillar_Left', pos: [-4.5, 1.5, 0], scale: [1.6, 3.0, 1.6], components: { mesh: { primitive: 'box' } } },
          { id: 'pillar_right', name: 'Pillar_Right', pos: [4.5, 1.5, 0], scale: [1.6, 3.0, 1.6], components: { mesh: { primitive: 'box' } } },
          { id: 'platform_left', name: 'Platform_Left', pos: [-10.5, 0.25, 0], scale: [4.0, 0.5, 6.0], components: { mesh: { primitive: 'box' } } },
          { id: 'platform_right', name: 'Platform_Right', pos: [10.5, 0.25, 0], scale: [4.0, 0.5, 6.0], components: { mesh: { primitive: 'box' } } },
        ],
      };
    }
    this.sceneVfsPath = vfsPath;
    await this.loadSceneDoc(doc);
    this.app.setStatus(doc.name || 'NetArena_30x20');
  }

  addBox({
    material = this.defaultMat,
    name = null,
    pos = [0, 0.5, 0],
    rot = [0, 0, 0, 1],
    scale = [1, 1, 1],
    dynamic = false,
    select = !dynamic,
    scrollIntoView = !dynamic,
    immediate = !dynamic,
    silent = false,
  } = {}) {
    const id = `obj_${this._idCounter++}`;
    const nodeId = this.scene.createMeshNode({
      mesh: this.boxMesh,
      material,
      pos,
      rot,
      scale,
      castShadow: true,
    });
    const entryName = name || `Box_${this._idCounter - 1}`;
    const r2d = 180 / Math.PI;
    const [qx, qy, qz, qw] = rot;
    const sinrCosp = 2 * (qw * qx + qy * qz);
    const cosrCosp = 1 - 2 * (qx * qx + qy * qy);
    const sinp = Math.max(-1, Math.min(1, 2 * (qw * qy - qz * qx)));
    const sinyCosp = 2 * (qw * qz + qx * qy);
    const cosyCosp = 1 - 2 * (qy * qy + qz * qz);
    const entry = {
      id,
      name: entryName,
      nameLower: entryName.toLowerCase(),
      type: 'box',
      nodeId,
      eulerDeg: [
        Math.round(Math.atan2(sinrCosp, cosrCosp) * r2d * 100) / 100,
        Math.round(Math.asin(sinp) * r2d * 100) / 100,
        Math.round(Math.atan2(sinyCosp, cosyCosp) * r2d * 100) / 100,
      ],
    };
    return this.registerObject(entry, { select, scrollIntoView, immediate, silent });
  }

  async spawnGLBFromVFS(
    logicalPath,
    {
      mesh = null,
      assets = null,
      pos = [0, 0, 0],
      scale = [1, 1, 1],
      dynamic = false,
      select = !dynamic,
      scrollIntoView = !dynamic,
      immediate = !dynamic,
      silent = false,
    } = {}
  ) {
    const glbAsset = await this.app.resources.loadGLB(logicalPath, {
      persistent: true,
      lazyAnimations: true,
      mergeSubMeshes: true,
    });
    const resolved = await resolveMeshMaterials(this.app.resources, glbAsset, mesh, assets);
    return this._spawnGLBAsset(resolved, {
      name: logicalPath.split('/').pop(),
      pos,
      scale,
      vfsPath: logicalPath,
      rawBytes: null,
      bakeTileId: mesh?.bakeTileId ?? 0,
      bakeSTIndex: mesh?.bakeSTIndex ?? 0,
      dynamic,
      select,
      scrollIntoView,
      immediate,
      silent,
    });
  }

  async importLocalGLB() {
    const picked = await FileIO.pickLocalBinaryFile({ accept: '.glb' });
    if (!picked) return null;

    // 若选中的文件位于资产根目录内，优先直接走 VFS 路径加载以保留相对 externalAnimations / manifest.json
    if (picked.diskPath && typeof window !== 'undefined' && window.lastdanceFS?.getRoot) {
      try {
        const root = String(await window.lastdanceFS.getRoot()).replace(/\\/g, '/').replace(/\/+$/, '');
        const normDisk = String(picked.diskPath).replace(/\\/g, '/');
        if (root && normDisk.startsWith(root + '/')) {
          const vfsPath = normDisk.slice(root.length);
          if (await this.app.resources.vfs.existsAsync(vfsPath)) {
            return await this.spawnGLBFromVFS(vfsPath, { pos: [0, 0, 0], scale: [1, 1, 1] });
          }
        }
      } catch {
        // 回退至索引匹配或内存覆盖挂载
      }
    }

    // Electron 39 下 <input type="file"> 不再暴露 file.path，按文件名 + 字节大小匹配本地 VFS 资产
    const localFS = this.app.resources.electronLocalFS;
    if (localFS?._index) {
      const suffix = `/${picked.name}`;
      for (const [vfsPath, meta] of localFS._index.entries()) {
        if (vfsPath.endsWith(suffix) && meta.size === picked.bytes.byteLength) {
          return await this.spawnGLBFromVFS(vfsPath, { pos: [0, 0, 0], scale: [1, 1, 1] });
        }
      }
    }

    const virtualPath = `/__editor_local__/${Date.now()}_${picked.name}`;
    this.app.resources.vfs.mountMemoryFile?.(virtualPath, picked.bytes);
    // 若 MemoryFS 未挂载为 overlay，直接调用 parse/loadGLBFromBuffer 或临时挂载
    let glbAsset;
    if (await this.app.resources.vfs.existsAsync(virtualPath)) {
      glbAsset = await this.app.resources.loadGLB(virtualPath, {
        persistent: true,
        lazyAnimations: true,
        mergeSubMeshes: true,
      });
    } else {
      // 直接挂载内存文件系统 overlay（VirtualFileSystem 路由不剥离前缀，需存入完整 virtualPath）
      const { MemoryFileSystem } = await import('../../src/resource/VirtualFileSystem.js');
      if (!this._localMemFS) {
        this._localMemFS = new MemoryFileSystem('EditorLocalOverlay');
        this.app.resources.vfs.mount('/__editor_local__/', this._localMemFS, 100);
      }
      this._localMemFS.setFile(virtualPath, picked.bytes);
      glbAsset = await this.app.resources.loadGLB(virtualPath, {
        persistent: true,
        lazyAnimations: true,
        mergeSubMeshes: true,
      });
    }
    const obj = this._spawnGLBAsset(glbAsset, {
      name: picked.name,
      pos: [0, 0, 0],
      scale: [1, 1, 1],
      vfsPath: null,
      rawBytes: picked.bytes,
    });
    this.app.setStatus(`Imported ${picked.name}`);
    return obj;
  }

  _spawnGLBAsset(
    glbAsset,
    {
      name,
      pos,
      scale,
      vfsPath,
      rawBytes,
      bakeTileId = 0,
      bakeSTIndex = 0,
      dynamic = false,
      select = !dynamic,
      scrollIntoView = !dynamic,
      immediate = !dynamic,
      silent = false,
    }
  ) {
    const id = `obj_${this._idCounter++}`;
    let nodeId = INVALID_ID;
    let animInst = null;
    let type = 'empty';

    if (glbAsset.skeletons?.length > 0) {
      type = 'skinned_glb';
      animInst = this.scene.animations.instantiateGLB(glbAsset, {
        pos,
        scale,
        animIndex: 0,
        loop: true,
        castShadow: true,
        fallbackMaterial: this.defaultMat,
      });
      // Scene View 默认静止在首帧（t=0），避免退出编辑模式或 PIE 时需要遍历重置
      animInst.playing = false;
      const names = glbAsset.allAnimationNames || [];
      const idle = names.find((n) => n === 'Wait_Normal' || n === 'Wait') || names[0];
      if (idle) {
        animInst.setClipAsync(idle, { time: 0, loop: true });
      }
      nodeId = animInst.rootNodeId;
    } else if (glbAsset.meshes?.length > 0) {
      type = 'box';
      const firstMesh = glbAsset.meshes[0];
      nodeId = this.scene.createMeshNode({
        mesh: firstMesh.mesh || firstMesh.primitives?.[0]?.mesh,
        materials: firstMesh.materials || [firstMesh.primitives?.[0]?.material || this.defaultMat],
        bakeTileId,
        custom0: bakeSTIndex,
        pos,
        scale,
        castShadow: true,
      });
    } else {
      nodeId = this.scene.createNode({ pos, scale });
    }

    const entryName = name || `Asset_${this._idCounter - 1}`;
    const entry = {
      id,
      name: entryName,
      nameLower: entryName.toLowerCase(),
      type,
      nodeId,
      glbAsset,
      animInst,
      vfsPath,
      rawBytes,
      eulerDeg: [0, 0, 0],
    };
    return this.registerObject(entry, { select, scrollIntoView, immediate, silent });
  }

  /**
   * 统一注册单个动态/用户创建的对象到 SceneWorkspace。
   * 动态流式加载默认不抢占选区与滚动，并走节流合并刷新（冻结期间仅累积待刷新计数）。
   */
  registerObject(entry, { select = false, scrollIntoView = false, immediate = false, silent = false } = {}) {
    if (!entry) return null;
    if (!entry.id) entry.id = `obj_${this._idCounter++}`;
    if (entry.nameLower == null && typeof entry.name === 'string') {
      entry.nameLower = entry.name.toLowerCase();
    }
    this.objects.push(entry);
    this.objectMap.set(entry.id, entry);
    this._objectsRevision++;

    let selectionChanged = false;
    if (select && this.selectedId !== entry.id) {
      this.selectedId = entry.id;
      selectionChanged = true;
    }

    if (!silent) {
      this._notifyObjectsDelta({
        added: [entry],
        selectionChanged,
        scrollIntoView,
        immediate,
      });
    }
    return entry;
  }

  /**
   * 批量注册多个对象（如 HTTP 场景块流式加载），默认入队并按每帧 50 条分帧同步到 Hierarchy。
   */
  registerObjects(entries, { selectLast = false, scrollIntoView = false, immediate = false, silent = false } = {}) {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    const added = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry) continue;
      if (!entry.id) entry.id = `obj_${this._idCounter++}`;
      if (entry.nameLower == null && typeof entry.name === 'string') {
        entry.nameLower = entry.name.toLowerCase();
      }
      this.objects.push(entry);
      this.objectMap.set(entry.id, entry);
      added.push(entry);
    }
    if (added.length === 0) return added;
    this._objectsRevision++;

    let selectionChanged = false;
    if (selectLast) {
      const lastId = added[added.length - 1].id;
      if (this.selectedId !== lastId) {
        this.selectedId = lastId;
        selectionChanged = true;
      }
    }

    if (!silent) {
      this._notifyObjectsDelta({
        added,
        selectionChanged,
        scrollIntoView,
        immediate,
      });
    }
    return added;
  }

  getSelectedObject() {
    return this.selectedId ? (this.objectMap.get(this.selectedId) || null) : null;
  }

  getSelectedWorldPos() {
    const obj = this.getSelectedObject();
    if (!obj || obj.nodeId === INVALID_ID) return null;
    return Array.from(computeNodeWorldTransform(this.scene, obj.nodeId).pos);
  }

  selectObject(id, { scrollIntoView = false } = {}) {
    const changed = this.selectedId !== id;
    this.selectedId = id;
    if (this.app.activeResourceEditor) return;
    if (this._hierarchyView?.isMounted()) {
      this._hierarchyView.setSelectedId(id, { scrollIntoView });
      if (changed || this._needsInspectorRender()) {
        this._renderInspectorNow();
      }
    } else {
      this.refreshPanels({ inspectorChanged: true, scrollIntoView });
    }
  }

  /**
   * O(N) 批量删除对象：
   * - 删除其他对象时保持当前选区与 Inspector DOM 不变（不打断正在进行的输入）；
   * - 动态删除当前选中对象时清空选区，避免用户误编辑邻近对象；用户主动删除则回退到邻近项；
   * - 若被删对象正处于 ResourceEditor 编辑中，仅解绑原 targetNodeId 并提示，允许继续编辑保存。
   */
  deleteObjects(ids, { dynamic = false, immediate = !dynamic, silent = false } = {}) {
    if (!ids) return 0;
    const idSet = ids instanceof Set ? ids : new Set(ids);
    if (idSet.size === 0) return 0;

    let removedCount = 0;
    let selectedDeletedIdx = -1;
    const deletedIds = [];
    const activeEd = this.app?.activeResourceEditor || null;
    const remaining = [];

    for (let i = 0; i < this.objects.length; i++) {
      const obj = this.objects[i];
      if (!idSet.has(obj.id)) {
        remaining.push(obj);
        continue;
      }
      if (this.selectedId === obj.id) {
        selectedDeletedIdx = remaining.length;
      }
      if (activeEd && (activeEd.targetObject === obj || activeEd.targetObject?.id === obj.id)) {
        activeEd.targetNodeId = INVALID_ID;
        activeEd.targetObject = null;
        this.app?.setStatus?.(`Target "${obj.name}" was removed from scene; in-place edits can still be saved.`);
      }
      this._disposeObjectRuntime(obj);
      this.objectMap.delete(obj.id);
      deletedIds.push(obj.id);
      removedCount++;
    }

    if (removedCount === 0) return 0;
    this.objects = remaining;
    this._objectsRevision++;

    let selectionChanged = false;
    if (selectedDeletedIdx !== -1) {
      const nextId = dynamic
        ? null
        : (remaining[Math.min(selectedDeletedIdx, remaining.length - 1)]?.id || null);
      this.selectedId = nextId;
      selectionChanged = true;
    }

    if (!silent) {
      this._notifyObjectsDelta({
        removedIds: deletedIds,
        selectionChanged,
        immediate,
      });
    }
    return removedCount;
  }

  deleteObject(id, opts = {}) {
    return this.deleteObjects([id], opts) > 0;
  }

  _disposeObjectRuntime(obj) {
    if (!obj) return;
    if (obj.nodeDebugDraw) {
      obj.nodeDebugDraw.dispose();
      obj.nodeDebugDraw = null;
    }
    if (obj.animInst) {
      obj.animInst.dispose();
      obj.animInst = null;
    }
    if (Array.isArray(obj.prefabChildAnims)) {
      for (const a of obj.prefabChildAnims) a?.dispose?.();
      obj.prefabChildAnims.length = 0;
    }
    if (Array.isArray(obj.prefabChildNodeIds)) {
      for (let i = obj.prefabChildNodeIds.length - 1; i >= 0; i--) {
        const cid = obj.prefabChildNodeIds[i];
        if (cid !== INVALID_ID && cid !== obj.nodeId) {
          this.scene.destroyNode(cid);
        }
      }
      obj.prefabChildNodeIds.length = 0;
    }
    if (obj.nodeId !== INVALID_ID) {
      this.scene.destroyNode(obj.nodeId);
      obj.nodeId = INVALID_ID;
    }
  }

  _ensurePrefabMemFS() {
    if (!this._prefabMemFS) {
      this._prefabMemFS = new MemoryFileSystem('EditorPrefabOverlay');
      this.app.resources.vfs.mountOverlay(this._prefabMemFS, 1200);
    }
    return this._prefabMemFS;
  }

  registerPrefabDoc(logicalPath, prefabDoc) {
    const norm = normalizeLogicalPath(logicalPath);
    const compact = serializePrefabData(prefabDoc);
    this._prefabDocs.set(norm, compact);
    this._ensurePrefabMemFS().setFile(norm, JSON.stringify(compact, null, 2));
    return compact;
  }

  async _readPrefabDoc(logicalPath) {
    const norm = normalizeLogicalPath(logicalPath);
    if (this._prefabDocs.has(norm)) return this._prefabDocs.get(norm);
    const doc = await this.app.resources.vfs.readJSON(norm);
    this._prefabDocs.set(norm, doc);
    return doc;
  }

  async _buildPrefabInstanceNodes(rootNodeId, prefabPath, overrides = {}) {
    const prefabDoc = await this._readPrefabDoc(prefabPath);
    const expanded = await expandNodesWithPrefabs(
      [{ id: '__root__', components: { prefab: { src: prefabPath, overrides } } }],
      undefined,
      { readPrefab: (p) => this._readPrefabDoc(p) }
    );
    const sorted = topoSortNodes(expanded);
    const idToNode = new Map();
    const childNodeIds = [];
    const childAnims = [];
    const editableResources = [];
    const componentEntries = [];
    let primaryGlbAsset = null;
    let primaryAnimSMPath = null;
    let primaryKccConfig = null;
    let primaryNodeDebugDrawConfig = null;

    for (const n of sorted) {
      const isRoot = n.id === '__root__';
      const parentId = isRoot ? INVALID_ID : (idToNode.get(n.parent) ?? rootNodeId);
      let nid;
      const m = n.components.mesh;
      let nodeGlbAsset = null;

      if (isRoot) {
        nid = rootNodeId;
        if (m?.src) {
          const source = await this.app.resources.loadGLB(m.src, { persistent: true, lazyAnimations: true, mergeSubMeshes: true });
          const glb = await resolveMeshMaterials(this.app.resources, source, m);
          nodeGlbAsset = glb;
          if (!primaryGlbAsset) primaryGlbAsset = glb;
          const animSMPath = typeof n.components.animation?.animSM === 'string' ? n.components.animation.animSM : null;
          if (!primaryAnimSMPath && animSMPath) primaryAnimSMPath = animSMPath;
          if (glb.skeletons?.length > 0) {
            editableResources.push({
              kind: 'animation',
              nodeName: n.name || n.id,
              path: m.src,
              glbAsset: glb,
            });
            if (animSMPath) {
              editableResources.push({
                kind: 'animsm',
                nodeName: n.name || n.id,
                path: animSMPath,
                glbAsset: glb,
                animSMPath,
              });
            }
            const anim = this.scene.animations.instantiateGLB(glb, {
              pos: [0, 0, 0],
              scale: [1, 1, 1],
              animIndex: 0,
              loop: n.components.animation?.loop !== false,
              castShadow: m.castShadow !== false,
              fallbackMaterial: this.defaultMat,
            });
            // Scene View 默认静止在首帧（t=0），避免退出编辑模式或 PIE 时需要遍历重置
            anim.playing = false;
            this.scene.reparent(anim.rootNodeId, rootNodeId);
            if (typeof n.components.animation?.clip === 'string') {
              anim.setClipAsync(n.components.animation.clip, { time: 0, loop: n.components.animation.loop !== false });
            } else if (glb.allAnimationNames?.length > 0) {
              const previewClip = glb.allAnimationNames.find((cn) => cn === 'Wait' || cn === 'Wait_Normal') || glb.allAnimationNames[0];
              if (previewClip) anim.setClipAsync(previewClip, { time: 0, loop: true });
            }
            childNodeIds.push(anim.rootNodeId);
            childAnims.push(anim);
          } else if (glb.meshes?.[0]?.mesh) {
            const mg = glb.meshes[0];
            const meshNid = this.scene.createMeshNode({
              parentId: rootNodeId,
              mesh: mg.mesh,
              materials: mg.materials?.length ? mg.materials : [this.defaultMat],
              castShadow: m.castShadow !== false,
            });
            childNodeIds.push(meshNid);
          }
        } else if (m?.primitive) {
          const meshNid = this.scene.createMeshNode({
            parentId: rootNodeId,
            mesh: this.boxMesh,
            material: this.defaultMat,
            castShadow: m.castShadow !== false,
          });
          childNodeIds.push(meshNid);
        }
      } else {
        if (m?.primitive) {
          nid = this.scene.createMeshNode({
            parentId,
            mesh: this.boxMesh,
            material: this.defaultMat,
            pos: n.pos,
            rot: n.rot,
            scale: n.scale,
            visible: n.visible,
            castShadow: m.castShadow !== false,
          });
        } else {
          nid = this.scene.createNode({
            parentId,
            pos: n.pos,
            rot: n.rot,
            scale: n.scale,
            visible: n.visible,
          });
        }
        childNodeIds.push(nid);
      }

      if (n.components && Object.keys(n.components).length > 0) {
        componentEntries.push({
          nodeId: n.id,
          nodeName: n.name || n.id,
          isRoot,
          components: n.components,
          glbAsset: nodeGlbAsset,
        });
      }
      const ccComp = n.components.characterController || n.components.kcc;
      if (ccComp && !primaryKccConfig) {
        primaryKccConfig = { ...ccComp };
      }
      if (n.components.nodeDebugDraw && !primaryNodeDebugDrawConfig) {
        primaryNodeDebugDrawConfig = normalizeNodeDebugDrawConfig(n.components.nodeDebugDraw);
      }
      if (n.components.particle?.effect) {
        editableResources.push({
          kind: 'particle',
          nodeName: n.name || n.id,
          path: String(n.components.particle.effect),
        });
      }
      idToNode.set(n.id, nid);
    }

    return {
      prefabDoc,
      childNodeIds,
      childAnims,
      glbAsset: primaryGlbAsset,
      animSMPath: primaryAnimSMPath,
      kccConfig: primaryKccConfig,
      nodeDebugDrawConfig: primaryNodeDebugDrawConfig,
      editableResources,
      componentEntries,
    };
  }

  async attachNodeDebugDraw(obj, rawConfig = {}) {
    if (!obj || obj.nodeId === INVALID_ID) return null;
    const cfg = normalizeNodeDebugDrawConfig(rawConfig);
    obj.nodeDebugDrawConfig = cfg;
    if (obj.nodeDebugDraw) {
      obj.nodeDebugDraw.setConfig(cfg);
      obj.nodeDebugDraw.updateFromScene(0, { recordTrail: false, forceRebuild: true });
      return obj.nodeDebugDraw;
    }
    const dd = new NodeDebugDraw(this.app.gpu, this.scene, {
      nodeId: obj.nodeId,
      label: `Editor_NodeDebugDraw_${obj.id}`,
      config: cfg,
    });
    await dd.init();
    obj.nodeDebugDraw = dd;
    this.app?.pieSession?.setNodeDebugDrawConfig?.(cfg);
    return dd;
  }

  updateNodeDebugDrawConfig(obj, nextConfig) {
    if (!obj) return;
    const cfg = normalizeNodeDebugDrawConfig(nextConfig);
    obj.nodeDebugDrawConfig = cfg;
    if (obj.nodeDebugDraw) {
      obj.nodeDebugDraw.setConfig(cfg);
    }
    this.app?.pieSession?.setNodeDebugDrawConfig?.(cfg);
  }

  removeNodeDebugDraw(obj) {
    if (!obj) return;
    if (obj.nodeDebugDraw) {
      obj.nodeDebugDraw.dispose();
      obj.nodeDebugDraw = null;
    }
    obj.nodeDebugDrawConfig = null;
    this.app?.pieSession?.setNodeDebugDrawConfig?.(null);
    this.refreshPanels();
  }

  async spawnPrefab(
    logicalPath,
    {
      name = null,
      pos = [0, 0, 0],
      rot = [0, 0, 0, 1],
      scale = [1, 1, 1],
      overrides = {},
      nodeDebugDraw = null,
      dynamic = false,
      select = !dynamic,
      scrollIntoView = !dynamic,
      immediate = !dynamic,
      silent = false,
    } = {}
  ) {
    const normPath = normalizeLogicalPath(logicalPath);
    const id = `obj_${this._idCounter++}`;
    const rootNodeId = this.scene.createNode({ pos, rot, scale });
    const { prefabDoc, childNodeIds, childAnims, glbAsset, animSMPath, kccConfig, nodeDebugDrawConfig, editableResources, componentEntries } =
      await this._buildPrefabInstanceNodes(rootNodeId, normPath, overrides);

    const entryName = name || prefabDoc.name || normPath.split('/').pop().replace(/\.prefab\.json$/i, '');
    const mergedDebugDrawConfig = nodeDebugDraw
      ? normalizeNodeDebugDrawConfig(nodeDebugDraw)
      : nodeDebugDrawConfig;
    const entry = {
      id,
      name: entryName,
      nameLower: entryName.toLowerCase(),
      type: 'prefab',
      nodeId: rootNodeId,
      prefabPath: normPath,
      prefabDoc,
      prefabOverrides: overrides || {},
      prefabChildNodeIds: childNodeIds,
      prefabChildAnims: childAnims,
      glbAsset,
      animSMPath,
      kccConfig,
      nodeDebugDrawConfig: mergedDebugDrawConfig || null,
      nodeDebugDraw: null,
      editableResources,
      componentEntries,
      blackboard: createBlackboard({ entityId: id }),
      eulerDeg: [0, 0, 0],
    };
    if (mergedDebugDrawConfig) {
      await this.attachNodeDebugDraw(entry, mergedDebugDrawConfig);
    }
    await this.app.renderer.warmUpScene(this.scene);
    return this.registerObject(entry, { select, scrollIntoView, immediate, silent });
  }

  async importLocalPrefab() {
    const picked = await FileIO.pickLocalTextFile({ accept: '.prefab.json,.json' });
    if (!picked) return null;
    const doc = JSON.parse(picked.text);
    const baseName = picked.name.endsWith('.prefab.json') ? picked.name : `${picked.name.replace(/\.json$/i, '')}.prefab.json`;
    const vfsPath = `/prefabs/${baseName}`;
    this.registerPrefabDoc(vfsPath, doc);
    const entry = await this.spawnPrefab(vfsPath);
    this.app.setStatus(`Imported Prefab: ${vfsPath}`);
    return entry;
  }

  async saveSelectedAsPrefab() {
    const obj = this.getSelectedObject();
    if (!obj || obj.type === 'prefab') return null;

    const p0 = obj.nodeId * 3;
    const q0 = obj.nodeId * 4;
    const pos = [this.scene.localPos[p0], this.scene.localPos[p0 + 1], this.scene.localPos[p0 + 2]];
    const rot = [this.scene.localRot[q0], this.scene.localRot[q0 + 1], this.scene.localRot[q0 + 2], this.scene.localRot[q0 + 3]];
    const scale = [this.scene.localScale[p0], this.scene.localScale[p0 + 1], this.scene.localScale[p0 + 2]];

    const components = {};
    if (obj.type === 'box') {
      components.mesh = { primitive: 'box' };
    } else if (obj.type === 'skinned_glb' && obj.vfsPath) {
      components.mesh = { model: obj.vfsPath };
      components.animation = { clip: obj.animInst?.currentClip?.label || null };
    }

    const safeName = (obj.name || obj.id).replace(/[^a-zA-Z0-9_-]+/g, '_');
    const prefabPath = `/prefabs/${safeName}.prefab.json`;
    const prefabDoc = this.registerPrefabDoc(prefabPath, {
      name: obj.name || safeName,
      rootId: 'root',
      nodes: [{ id: 'root', name: obj.name || 'Root', components }],
    });

    await FileIO.saveTextFile(JSON.stringify(prefabDoc, null, 2), {
      defaultName: `${safeName}.prefab.json`,
      vfsLogicalPath: prefabPath,
      overwriteVfs: true,
    });

    this.deleteObject(obj.id);
    const instance = await this.spawnPrefab(prefabPath, { name: obj.name, pos, rot, scale });
    this.app.setStatus(`Saved Prefab: ${prefabPath}`);
    return instance;
  }

  async reloadPrefabInstances(prefabPath, updatedDoc) {
    const normPath = normalizeLogicalPath(prefabPath);
    const compact = this.registerPrefabDoc(normPath, updatedDoc);
    let refreshed = 0;

    for (const obj of this.objects) {
      if (obj.type !== 'prefab' || obj.prefabPath !== normPath) continue;
      if (Array.isArray(obj.prefabChildAnims)) {
        for (const a of obj.prefabChildAnims) a?.dispose?.();
        obj.prefabChildAnims.length = 0;
      }
      if (Array.isArray(obj.prefabChildNodeIds)) {
        for (let i = obj.prefabChildNodeIds.length - 1; i >= 0; i--) {
          const cid = obj.prefabChildNodeIds[i];
          if (cid !== INVALID_ID && cid !== obj.nodeId) {
            this.scene.destroyNode(cid);
          }
        }
        obj.prefabChildNodeIds.length = 0;
      }
      const built = await this._buildPrefabInstanceNodes(obj.nodeId, normPath, obj.prefabOverrides || {});
      obj.prefabDoc = compact;
      obj.prefabChildNodeIds = built.childNodeIds;
      obj.prefabChildAnims = built.childAnims;
      obj.glbAsset = built.glbAsset;
      obj.animSMPath = built.animSMPath;
      obj.kccConfig = built.kccConfig;
      obj.editableResources = built.editableResources;
      obj.componentEntries = built.componentEntries;
      refreshed++;
    }

    if (refreshed > 0) {
      await this.app.renderer.warmUpScene(this.scene);
      this.app.setStatus(`Reloaded ${refreshed} prefab instance(s) of ${normPath}`);
    }
    return refreshed;
  }

  exportSceneDoc() {
    const nodes = [];
    for (const obj of this.objects) {
      const p0 = obj.nodeId * 3;
      const q0 = obj.nodeId * 4;
      const pos = [this.scene.localPos[p0], this.scene.localPos[p0 + 1], this.scene.localPos[p0 + 2]];
      const rot = [this.scene.localRot[q0], this.scene.localRot[q0 + 1], this.scene.localRot[q0 + 2], this.scene.localRot[q0 + 3]];
      const scale = [this.scene.localScale[p0], this.scene.localScale[p0 + 1], this.scene.localScale[p0 + 2]];

      const components = {};
      if (obj.type === 'prefab' && obj.prefabPath) {
        components.prefab = {
          ref: obj.prefabPath,
          ...(obj.prefabOverrides && Object.keys(obj.prefabOverrides).length > 0 ? { overrides: obj.prefabOverrides } : {}),
        };
      } else if (obj.type === 'box') {
        components.mesh = { primitive: 'box' };
      } else if (obj.type === 'skinned_glb' && obj.vfsPath) {
        components.mesh = { model: obj.vfsPath };
        components.animation = { clip: obj.animInst?.currentClip?.label || null };
      }
      if (obj.nodeDebugDrawConfig) {
        components.nodeDebugDraw = serializeNodeDebugDrawConfig(obj.nodeDebugDrawConfig);
      }

      nodes.push({
        id: obj.id,
        name: obj.name,
        pos,
        rot,
        scale,
        components,
      });
    }

    return serializeSceneData({
      name: this.scene.name,
      environment: {
        dirLight: {
          direction: [...this.scene.dirLight.direction],
          color: [...this.scene.dirLight.color],
          intensity: this.scene.dirLight.intensity,
          shadowExtent: this.scene.dirLight.shadowExtent,
        },
        ambient: {
          color: [...this.scene.ambient.color],
          intensity: this.scene.ambient.intensity,
        },
      },
      nodes,
    });
  }

  async saveSceneFile({ saveAs = false } = {}) {
    const doc = this.exportSceneDoc();
    const res = await FileIO.saveTextFile(JSON.stringify(doc, null, 2), {
      defaultName: `${this.scene.name || 'scene'}.scene.json`,
      vfsLogicalPath: this.sceneVfsPath,
      overwriteVfs: !saveAs && Boolean(this.sceneVfsPath),
    });
    if (res.saved) {
      this.app.setStatus(`Saved Scene: ${res.path}`);
    }
    return res;
  }

  _resolveSiblingNavMeshVfsPath() {
    if (this.sceneVfsPath) {
      return this.sceneVfsPath.replace(/(\.scene)?\.json$/i, '.navmesh.json');
    }
    const baseName = (this.scene?.name || 'scene').replace(/[^a-zA-Z0-9_-]/g, '_');
    return `/scenes/${baseName}.navmesh.json`;
  }

  /**
   * 按同目录约定自动查找并加载 <scene>.navmesh.json（回填 navMeshConfig 与预览线框）。
   */
  async loadSiblingNavMesh() {
    const vfs = this.app.resources?.vfs;
    const navVfsPath = this._resolveSiblingNavMeshVfsPath();
    if (!vfs || !await vfs.existsAsync(navVfsPath)) {
      return false;
    }

    try {
      const text = await vfs.readText(navVfsPath);
      const restored = deserializeNavMeshDoc(JSON.parse(text));
      this.navMesh = restored.navMesh;
      this.navMeshConfig = { ...DEFAULT_NAVMESH_CONFIG, ...(restored.config || {}) };
      this.navMeshSavedPath = navVfsPath;

      let polyCount = 0;
      let vertexCount = 0;
      for (const tile of Object.values(restored.navMesh.tiles || {})) {
        polyCount += tile.polys?.length || 0;
        vertexCount += (tile.vertices?.length || 0) / 3;
      }
      this.navMeshStats = {
        boxCount: restored.colliders.length,
        polyCount,
        vertexCount,
        buildMs: 0,
      };

      await this._updateNavMeshPreview(restored.navMesh);
      return true;
    } catch (err) {
      console.warn(`[SceneWorkspace] Failed to load sibling navmesh (${navVfsPath}):`, err);
      return false;
    }
  }

  async _updateNavMeshPreview(navMesh) {
    const fill = extractNavMeshTriangles(navMesh);
    if (!this.navMeshFill) {
      this.navMeshFill = new Primitives3D(this.app.gpu, {
        label: 'Editor_NavMeshFill',
        depthTest: true,
        depthWrite: false,
        shading: 0.0,
      });
      await this.navMeshFill.init();
      this.scene.addForwardRenderable(this.navMeshFill);
    }
    this.navMeshFill.setTriangles(fill.positions, fill.colors, fill.numTriangles);
    this.navMeshFill.visible = this.navMeshVisible;

    const wire = extractNavMeshWireframe(navMesh);
    if (!this.navMeshLines) {
      this.navMeshLines = new Lines3D(this.app.gpu, { label: 'Editor_NavMeshPreview', depthTest: true });
      await this.navMeshLines.init();
      this.scene.addForwardRenderable(this.navMeshLines);
    }
    this.navMeshLines.setLines(wire.vertices, wire.colors, wire.numLines);
    this.navMeshLines.visible = this.navMeshVisible;
  }

  /**
   * 烘焙当前场景 NavMesh，在视口以 Lines3D 预览，并导出 .navmesh.json 至场景同目录。
   * @param {{ save?: boolean, config?: object }} [options]
   */
  async buildNavMesh({ save = true, config = undefined } = {}) {
    const doc = this.exportSceneDoc();
    const { navMesh, config: usedConfig, colliders, stats } = buildNavMeshFromSceneDoc(doc, {
      config: config || this.navMeshConfig,
      includeDefaultFloor: true,
      floorPos: [0, -0.25, 0],
      floorScale: [40, 0.5, 40],
    });
    this.navMesh = navMesh;
    this.navMeshStats = stats;

    await this._updateNavMeshPreview(navMesh);

    let savedPath = null;
    if (save) {
      const navDoc = serializeNavMeshDoc({
        sceneName: this.scene.name || 'scene',
        navMesh,
        config: usedConfig,
        colliders,
      });
      const vfsPath = this._resolveSiblingNavMeshVfsPath();
      const defaultName = vfsPath.split('/').pop() || 'scene.navmesh.json';
      const res = await FileIO.saveTextFile(JSON.stringify(navDoc, null, 2), {
        defaultName,
        vfsLogicalPath: vfsPath,
        overwriteVfs: true,
      });
      if (res.saved) savedPath = res.path;
    }
    this.navMeshSavedPath = savedPath;

    const suffix = savedPath ? ` -> ${savedPath}` : '';
    this.app.setStatus(`NavMesh Built: ${stats.polyCount} polys, ${stats.vertexCount} verts (${stats.buildMs}ms)${suffix}`);
    this.refreshPanels();
    return { navMesh, stats, savedPath };
  }

  setNavMeshVisible(visible) {
    this.navMeshVisible = Boolean(visible);
    const show = this.navMeshVisible && Boolean(this.navMesh);
    if (this.navMeshFill) {
      this.navMeshFill.visible = show;
    }
    if (this.navMeshLines) {
      this.navMeshLines.visible = show;
    }
  }

  resetNavMeshConfig() {
    this.navMeshConfig = { ...DEFAULT_NAVMESH_CONFIG };
    this.refreshPanels();
  }

  _resolveVfsPathFromDiskPath(diskPath) {
    if (!diskPath || typeof diskPath !== 'string') return null;
    const assetsDir = this.app.activeProject?.assetsDir;
    if (!assetsDir) return null;
    const normDisk = diskPath.replaceAll('\\', '/');
    const normAssets = assetsDir.replaceAll('\\', '/').replace(/\/+$/, '');
    const isWin = typeof navigator !== 'undefined' && /Win/i.test(navigator.platform || '');
    const cmpDisk = isWin ? normDisk.toLowerCase() : normDisk;
    const cmpAssets = isWin ? normAssets.toLowerCase() : normAssets;
    if (cmpDisk.startsWith(`${cmpAssets}/`)) {
      return `/${normDisk.slice(normAssets.length + 1)}`;
    }
    return null;
  }

  async openSceneFile() {
    const picked = await FileIO.pickLocalTextFile({
      accept: '.scene.json,.json',
      title: 'Open Scene',
      scopeToProject: true,
      rememberDirKey: 'lastOpenSceneDir',
    });
    if (!picked) return null;
    const doc = JSON.parse(picked.text);
    const vfsPath = this._resolveVfsPathFromDiskPath(picked.diskPath);
    this.sceneVfsPath = vfsPath;
    await this.loadSceneDoc(doc);
    if (typeof window !== 'undefined' && window.electronAPI?.updateProjectSavedState) {
      const diskPath = picked.diskPath ? picked.diskPath.replaceAll('\\', '/') : null;
      const lastSlash = diskPath ? diskPath.lastIndexOf('/') : -1;
      const dir = lastSlash > 0 ? diskPath.slice(0, lastSlash) : null;
      window.electronAPI.updateProjectSavedState({
        lastOpenedScene: {
          diskPath,
          vfsPath,
          dir,
          name: picked.name,
          updatedAt: new Date().toISOString(),
        },
      }).catch((err) => console.warn('[SceneWorkspace] Failed to persist lastOpenedScene:', err));
    }
    this.app.setStatus(`Opened Scene: ${picked.name}`);
    return doc;
  }

  async loadSceneDoc(sceneDoc) {
    if (this.app?.pieSession) {
      await this.app.stopPlay();
    }
    this._disposeCurrentScene();
    this.sceneDoc = sceneDoc;

    // 1. 纯引擎侧统一加载 Scene（环境、烘焙、地形、并行预热模型/材质、批量建节点）
    const tDoc0 = performance.now();
    this.app.setStatus(`Loading scene ${sceneDoc.name || ''}...`);
    const loaded = await loadSceneFromData(this.app.gpu, this.app.resources, sceneDoc, {
      loadPhysics: false,
      persistentModels: false,
      skipPrefabs: true,
      tolerant: true,
    });
    const tLoaded = performance.now();
    this.scene = loaded.scene;

    // 挂载编辑器视口网格辅助线
    const gizmos = new ViewportGizmos(this.app.gpu, this.scene);
    await gizmos.init({ halfExtent: 16, step: 1 });
    this.gizmos = gizmos;
    const tGizmos = performance.now();

    // 2. 加载完成后统一分析引擎场景对象，批量填充编辑器 Panel 列表
    await this._populateObjectsFromLoadedScene(loaded, sceneDoc);
    const tPop = performance.now();

    await this.loadSiblingNavMesh();
    const tNav = performance.now();
    await this.app.renderer?.warmUpScene?.(this.scene);
    const tWarm = performance.now();
    this.refreshPanels({ itemsChanged: true });
    const tPanel = performance.now();
    const p = loaded.profile || {};
    const msg = `[StartupProfile] loadSceneDoc=${(tPanel - tDoc0).toFixed(1)}ms (engineLoad=${(tLoaded - tDoc0).toFixed(1)} [preload=${p.preloadMs}, bake=${p.bakeMs}, terrain=${p.terrainMs}, nodes=${p.nodesMs}], gizmos=${(tGizmos - tLoaded).toFixed(1)}, populate=${(tPop - tGizmos).toFixed(1)}, nav=${(tNav - tPop).toFixed(1)}, warmUpScene=${(tWarm - tNav).toFixed(1)}, refreshPanels=${(tPanel - tWarm).toFixed(1)})`;
    console.log(msg);
    this.app.log(msg, 'info');
  }

  /**
   * 场景加载完成后，统一扫描引擎已建好的节点/动画/调试绘制对象，填充编辑器 objects 与 Panel 列表
   */
  async _populateObjectsFromLoadedScene(loaded, sceneDoc) {
    const r2d = 180 / Math.PI;
    const quatToEulerDeg = (rot) => {
      const [qx, qy, qz, qw] = rot || [0, 0, 0, 1];
      const sinrCosp = 2 * (qw * qx + qy * qz);
      const cosrCosp = 1 - 2 * (qx * qx + qy * qy);
      const sinp = Math.max(-1, Math.min(1, 2 * (qw * qy - qz * qx)));
      const sinyCosp = 2 * (qw * qz + qx * qy);
      const cosyCosp = 1 - 2 * (qy * qy + qz * qz);
      return [
        Math.round(Math.atan2(sinrCosp, cosrCosp) * r2d * 100) / 100,
        Math.round(Math.asin(sinp) * r2d * 100) / 100,
        Math.round(Math.atan2(sinyCosp, cosyCosp) * r2d * 100) / 100,
      ];
    };

    for (const n of loaded.sortedNodes || []) {
      const nodeId = loaded.idToNodeId.get(n.id);
      if (nodeId === undefined || nodeId === INVALID_ID) continue;
      const comps = n.components || {};
      // 跳过纯相机等非可视编辑占位节点
      if (comps.camera && !comps.mesh) continue;

      const id = `obj_${this._idCounter++}`;
      const eulerDeg = quatToEulerDeg(n.rot);
      const debugDraw = loaded.debugDraws.get(n.id) || null;
      const debugDrawConfig = comps.nodeDebugDraw ? normalizeNodeDebugDrawConfig(comps.nodeDebugDraw) : null;

      if (comps.mesh?.src) {
        const glbAsset = loaded.loadedModels.get(comps.mesh.src) || null;
        const animInst = loaded.animations.get(n.id) || null;
        const entryName = n.name || comps.mesh.src.split('/').pop();
        const entry = {
          id,
          name: entryName,
          nameLower: entryName.toLowerCase(),
          type: animInst ? 'skinned' : 'static',
          nodeId,
          glbAsset,
          animInst,
          vfsPath: comps.mesh.src,
          rawBytes: null,
          eulerDeg,
          debugDraw,
          debugDrawConfig,
        };
        this.objects.push(entry);
        this.objectMap.set(id, entry);
      } else if (comps.mesh?.primitive) {
        const entryName = n.name || n.id || `Box_${this._idCounter - 1}`;
        const entry = {
          id,
          name: entryName,
          nameLower: entryName.toLowerCase(),
          type: comps.mesh.primitive,
          nodeId,
          eulerDeg,
          debugDraw,
          debugDrawConfig,
        };
        this.objects.push(entry);
        this.objectMap.set(id, entry);
      }
    }

    // 补充可原地编辑的 Prefab 实例（保留 PrefabResourceEditor 所需的 prefabDoc / editableResources 元数据）
    const assets = sceneDoc.assets || {};
    for (const raw of sceneDoc.nodes || []) {
      const comps = raw.components || {};
      if (!comps.prefab) continue;
      const ref = comps.prefab.ref ?? comps.prefab.src;
      const pPath = typeof ref === 'number' ? assets.prefabs?.[ref] : ref;
      if (!pPath) continue;
      const pos = raw.pos || [0, 0, 0];
      const rot = raw.rot || [0, 0, 0, 1];
      const scale = typeof raw.scale === 'number' ? [raw.scale, raw.scale, raw.scale] : (raw.scale || [1, 1, 1]);
      await this.spawnPrefab(pPath, {
        name: raw.name || raw.id,
        pos,
        rot,
        scale,
        overrides: comps.prefab.overrides || {},
        nodeDebugDraw: comps.nodeDebugDraw || null,
        silent: true,
      });
    }

    this.selectedId = this.objects.length > 0 ? this.objects[this.objects.length - 1].id : null;
    this._objectsRevision++;
  }

  setObjectTransform(obj, { pos, eulerDeg, scale }) {
    if (!obj || obj.nodeId === INVALID_ID) return;
    let rot;
    if (eulerDeg) {
      obj.eulerDeg = [...eulerDeg];
      const d2r = Math.PI / 180;
      rot = Quat.fromEulerXYZ(this._qTmp, eulerDeg[0] * d2r, eulerDeg[1] * d2r, eulerDeg[2] * d2r);
    }
    this.scene.setLocalTransform(obj.nodeId, { pos, rot, scale });
    if (obj.nodeDebugDraw) {
      obj.nodeDebugDraw.updateFromScene(0, { recordTrail: false });
    }
  }

  beginHierarchyFreeze(reason = 'manual') {
    const wasFrozen = this.isHierarchyFrozen();
    this._hierarchyFreezeReasons.add(reason);
    if (!wasFrozen) {
      this._hierarchyView?.updatePendingBadge?.();
    }
  }

  endHierarchyFreeze(reason = 'manual') {
    if (!this._hierarchyFreezeReasons.delete(reason)) return;
    if (this._hierarchyFreezeReasons.size === 0) {
      this._hierarchyView?.updatePendingBadge?.();
      // 解冻后立即推进 1 帧步长（默认 50 条），剩余由 update() 每帧平滑追平
      this.stepHierarchySync();
    }
  }

  isHierarchyFrozen() {
    return this._hierarchyFreezeReasons.size > 0;
  }

  getPendingHierarchyDelta() {
    if (this._hierarchyView?.isMounted()) {
      const c = this._hierarchyView.getPendingCounts();
      return { added: c.added, removed: c.removed, total: c.added + c.removed };
    }
    return {
      added: this._pendingAdded,
      removed: this._pendingRemoved,
      total: this._pendingAdded + this._pendingRemoved,
    };
  }

  _getInspectorSnapshot() {
    return {
      selectedId: this.selectedId,
      selectedObj: this.getSelectedObject(),
      inspectorTab: this.inspectorTab,
      sceneSettingsTab: this.sceneSettingsTab,
    };
  }

  _needsInspectorRender() {
    const prev = this._inspectorRenderedSnapshot;
    if (!prev) return true;
    const cur = this._getInspectorSnapshot();
    return (
      prev.selectedId !== cur.selectedId ||
      prev.selectedObj !== cur.selectedObj ||
      prev.inspectorTab !== cur.inspectorTab ||
      prev.sceneSettingsTab !== cur.sceneSettingsTab
    );
  }

  _renderInspectorNow() {
    if (!this.app?.dom?.rightPanelEl) return;
    renderSceneInspector(this.app.dom.rightPanelEl, this);
    this._inspectorRenderedSnapshot = this._getInspectorSnapshot();
    this._inspectorDirty = false;
  }

  _notifyObjectsDelta({ added = [], removedIds = [], selectionChanged = false, scrollIntoView = false, immediate = false } = {}) {
    if (selectionChanged) {
      this._inspectorDirty = true;
    }

    if (this.app?.activeResourceEditor) {
      this._hierarchyDirty = true;
      this._pendingAdded += added.length;
      this._pendingRemoved += removedIds.length;
      return;
    }

    if (!this._hierarchyView?.isMounted()) {
      this._hierarchyDirty = true;
      this._pendingAdded += added.length;
      this._pendingRemoved += removedIds.length;
      if (immediate) {
        this.flushPendingPanelRefresh({ force: true, ignoreFreeze: true });
      }
      return;
    }

    if (immediate) {
      // 用户主动增删（如 + Add Box / 手动 Delete）直接插队立即生效
      this._hierarchyView.applyImmediateDelta({ added, removedIds, scrollIntoView });
      if (this._inspectorDirty || this._needsInspectorRender()) {
        this._renderInspectorNow();
      }
      return;
    }

    // 后台/HTTP 动态增删仅 O(Δ) 入队，由每帧 update() 按固定步长（50 条）分帧同步
    this._hierarchyView.enqueueDelta({ added, removedIds });
    if (this._inspectorDirty || this._needsInspectorRender()) {
      this._renderInspectorNow();
    }
  }

  /**
   * 每帧推进一次 Hierarchy 分帧同步（固定每帧最多同步 hierarchyBatchSize 条，默认 50 条）。
   * 冻结态下暂停消费队列，仅在选中对象失效时刷新 Inspector。
   * @returns {boolean} 本帧是否执行了 Hierarchy 同步
   */
  stepHierarchySync(batchSize = this.hierarchyBatchSize) {
    if (this.app?.activeResourceEditor) return false;

    if (this.isHierarchyFrozen()) {
      this._hierarchyView?.updatePendingBadge?.();
      if (this._inspectorDirty || this._needsInspectorRender()) {
        this._renderInspectorNow();
      }
      return false;
    }

    let stepped = false;
    if (!this._hierarchyView?.isMounted()) {
      if ((this._hierarchyDirty || this._inspectorDirty) && this.app?.dom?.leftPanelEl) {
        this._hierarchyView?.dispose();
        this._hierarchyView = renderSceneHierarchy(this.app.dom.leftPanelEl, this);
        this._hierarchyView.setSelectedId(this.selectedId, { scrollIntoView: this._hierarchyScrollToSelected });
        this._hierarchyDirty = false;
        this._hierarchyScrollToSelected = false;
        this._pendingAdded = 0;
        this._pendingRemoved = 0;
        stepped = true;
      }
    } else if (this._hierarchyView.hasPendingWork()) {
      stepped = this._hierarchyView.stepSync(batchSize);
    }

    if (this._inspectorDirty || this._needsInspectorRender()) {
      this._renderInspectorNow();
    }
    return stepped;
  }

  /**
   * 立即追平所有挂起的 Hierarchy / Inspector 变更（用户点击 Refresh 或切换场景时调用）。
   * @returns {boolean} 是否实际刷新了 Hierarchy
   */
  flushPendingPanelRefresh({ force = true, ignoreFreeze = true } = {}) {
    if (this.app?.activeResourceEditor) return false;

    if (!ignoreFreeze && this.isHierarchyFrozen()) {
      this._hierarchyView?.updatePendingBadge?.();
      if (this._inspectorDirty || this._needsInspectorRender()) {
        this._renderInspectorNow();
      }
      return false;
    }

    let hierarchyFlushed = false;
    const wantScroll = this._hierarchyScrollToSelected;
    if (this._hierarchyView?.isMounted()) {
      if (this._hierarchyDirty) {
        this._hierarchyView.syncItems({ preserveAnchor: !wantScroll, force });
        hierarchyFlushed = true;
      } else if (this._hierarchyView.hasPendingWork()) {
        hierarchyFlushed = this._hierarchyView.flushAll({ preserveAnchor: !wantScroll });
      }
      this._hierarchyView.setSelectedId(this.selectedId, { scrollIntoView: wantScroll });
      this._hierarchyView.updatePendingBadge?.(0, 0);
    } else if (this.app?.dom?.leftPanelEl) {
      this._hierarchyView?.dispose();
      this._hierarchyView = renderSceneHierarchy(this.app.dom.leftPanelEl, this);
      this._hierarchyView.setSelectedId(this.selectedId, { scrollIntoView: wantScroll });
      hierarchyFlushed = true;
    }

    this._hierarchyDirty = false;
    this._hierarchyScrollToSelected = false;
    this._pendingAdded = 0;
    this._pendingRemoved = 0;

    if (this._inspectorDirty || this._needsInspectorRender()) {
      this._renderInspectorNow();
    }
    return hierarchyFlushed;
  }

  refreshPanels({ itemsChanged = false, inspectorChanged = !itemsChanged, scrollIntoView = false, immediate = true } = {}) {
    if (itemsChanged) {
      this._hierarchyDirty = true;
      if (scrollIntoView) this._hierarchyScrollToSelected = true;
    }
    if (inspectorChanged) {
      this._inspectorDirty = true;
    }
    if (this.app?.activeResourceEditor) return;
    if (immediate) {
      this.flushPendingPanelRefresh({ force: true, ignoreFreeze: true });
    } else {
      this.stepHierarchySync();
    }
  }

  update(_deltaSec) {
    // 场景中普通对象由 GPUAnimationSystem 自动步进；每帧按固定步长（50 条）推进 Hierarchy 分帧同步
    this.stepHierarchySync();
  }

  dispose() {
    this._hierarchyFreezeReasons.clear();
    this._hierarchyView?.dispose();
    this._hierarchyView = null;
    this._disposeCurrentScene();
  }
}
