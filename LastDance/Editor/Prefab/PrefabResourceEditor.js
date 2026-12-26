/**
 * PrefabResourceEditor：原地（In-Place）Prefab 编辑器。
 *
 * 继承 `Core/ResourceEditor.js`，与 `AnimationResourceEditor` 保持一致的零场景污染隔离机制：
 * 1. 进入时隐藏原场景中的 Prefab 实例，并在相同世界变换处创建临时 `previewRootNodeId`；
 * 2. 左侧大纲锁定为当前 Prefab 内部节点树，屏蔽外部场景；
 * 3. 编辑期新增的所有对象（Empty / Box / PointLight 等）强制挂接在当前选中的 Prefab 内部节点
 *    或 `prefabRoot`（`rootId`）之下，绝不影响外部场景；
 * 4. 保存时导出方案 A 紧凑 `*.prefab.json`（顶层 `assets` + 数字下标 + 省略默认值），
 *    并热刷新场景内所有引用该 Prefab 的实例；
 * 5. 退出时彻底销毁临时预览子树，恢复原场景节点可见性。
 */

import { ResourceEditor } from '../Core/ResourceEditor.js';
import { INVALID_ID } from '../../src/scene/LevelPageAllocator.js';
import { Quat } from '../../src/math/Math.js';
import {
  serializePrefabData,
  resolveAssetRef,
  normalizeScale,
  normalizeQuat,
  topoSortNodes,
  resolveMeshMaterials,
} from '../../src/scene/SceneSerializer.js';
import { el, createSection, createVec3Row, createFieldRow, createNumberInput, createButton } from '../Core/UIKit.js';
import { FileIO } from '../Core/FileIO.js';

export class PrefabResourceEditor extends ResourceEditor {
  /**
   * @param {import('../Core/EditorApp.js').EditorApp} app
   */
  constructor(app) {
    super(app, { id: 'prefab', title: 'Prefab Editor (In-Place)' });

    /** @type {string | null} */
    this.prefabPath = null;
    this.prefabName = 'Prefab';
    this.rootId = 'root';
    /** @type {Array<object>} 扁平工作节点数组（均位于 rootId 子树下） */
    this.workingNodes = [];
    /** @type {string | null} */
    this.selectedLocalId = null;

    /** @type {number} 场景中隔离的临时预览根节点 */
    this.previewRootNodeId = INVALID_ID;
    /** @type {Map<string, number>} localId -> preview scene nodeId */
    this.localIdToNodeId = new Map();
    /** @type {Map<string, object>} localId -> loaded glbAsset */
    this._localIdToGlbAsset = new Map();
    /** @type {number[]} */
    this._previewChildNodeIds = [];
    /** @type {object[]} */
    this._previewAnimInsts = [];
    this._idCounter = 1;
    this._qTmp = new Float32Array(4);
  }

  /**
   * @param {{ targetObject?: object | null, prefabPath?: string, prefabDoc?: object }} context
   * @param {{ pos: number[], rot: number[], scale: number[] }} anchorTransform
   */
  async onEnter(context, anchorTransform) {
    const targetObj = context.targetObject || null;
    this.prefabPath = context.prefabPath || targetObj?.prefabPath || '/prefabs/untitled.prefab.json';

    let srcDoc = context.prefabDoc || targetObj?.prefabDoc || null;
    if (!srcDoc && this.prefabPath && await this.app.resources?.vfs?.existsAsync(this.prefabPath)) {
      srcDoc = await this.app.resources.vfs.readJSON(this.prefabPath);
    }
    if (!srcDoc) {
      srcDoc = {
        version: 1,
        type: 'prefab',
        name: 'NewPrefab',
        rootId: 'root',
        nodes: [{ id: 'root', name: 'PrefabRoot', components: {} }],
      };
    }

    this.prefabName = srcDoc.name || 'Prefab';
    this.rootId = srcDoc.rootId || srcDoc.nodes?.[0]?.id || 'root';
    this.workingNodes = (srcDoc.nodes || []).map((raw) => this._hydrateWorkingNode(raw, srcDoc.assets));
    if (this.workingNodes.length === 0) {
      this.workingNodes.push(this._hydrateWorkingNode({ id: this.rootId, name: 'PrefabRoot' }, {}));
    }
    this.selectedLocalId = this.rootId;
    this._idCounter = this.workingNodes.length + 1;

    // 在原实例完全相同的世界变换处创建隔离的临时预览容器根
    this.previewRootNodeId = this.scene.createNode({
      pos: anchorTransform.pos,
      rot: anchorTransform.rot,
      scale: anchorTransform.scale,
    });

    await this._rebuildPreviewTree();
    this._renderPanels();
    this.app.setStatus?.(`Editing Prefab (In-Place): ${this.prefabPath}`);
  }

  _hydrateWorkingNode(raw, assets) {
    const comps = {};
    if (raw.components && typeof raw.components === 'object') {
      for (const [k, v] of Object.entries(raw.components)) {
        if (!v || typeof v !== 'object') continue;
        const copy = { ...v };
        if (k === 'mesh') {
          if (copy.model !== undefined || copy.src !== undefined) {
            copy.src = resolveAssetRef(assets, 'models', copy.model ?? copy.src);
            delete copy.model;
          }
          if (copy.material !== undefined) {
            copy.material = resolveAssetRef(assets, 'materials', copy.material);
          }
        } else if (k === 'animation' && copy.animSM !== undefined && copy.animSM !== null) {
          copy.animSM = resolveAssetRef(assets, 'animSMs', copy.animSM);
        }
        comps[k] = copy;
      }
    }
    return {
      id: raw.id,
      name: raw.name || raw.id,
      parent: raw.id === this.rootId ? null : (raw.parent ?? this.rootId),
      pos: raw.pos ? [...raw.pos] : [0, 0, 0],
      rot: raw.rot ? normalizeQuat(raw.rot) : [0, 0, 0, 1],
      eulerDeg: [0, 0, 0],
      scale: normalizeScale(raw.scale),
      visible: raw.visible !== undefined ? Boolean(raw.visible) : true,
      tags: Array.isArray(raw.tags) ? [...raw.tags] : [],
      components: comps,
    };
  }

  _clearPreviewChildren() {
    for (const anim of this._previewAnimInsts) {
      anim?.dispose?.();
    }
    this._previewAnimInsts.length = 0;

    for (let i = this._previewChildNodeIds.length - 1; i >= 0; i--) {
      const nid = this._previewChildNodeIds[i];
      if (nid !== INVALID_ID && nid !== this.previewRootNodeId) {
        this.scene.destroyNode(nid);
      }
    }
    this._previewChildNodeIds.length = 0;
    this.localIdToNodeId.clear();
  }

  async _rebuildPreviewTree() {
    this._clearPreviewChildren();
    this._localIdToGlbAsset.clear();
    if (this.previewRootNodeId === INVALID_ID) return;

    const ws = this.app.sceneWorkspace;
    const sorted = topoSortNodes(this.workingNodes);

    for (const n of sorted) {
      const isRoot = n.id === this.rootId;
      const parentNodeId = isRoot
        ? INVALID_ID
        : (this.localIdToNodeId.get(n.parent) ?? this.previewRootNodeId);

      let nid;
      const m = n.components.mesh;

      if (isRoot) {
        nid = this.previewRootNodeId;
        if (m?.src && this.app.resources) {
          const source = await this.app.resources.loadGLB(m.src, {
            persistent: true,
            lazyAnimations: true,
            mergeSubMeshes: true,
          });
          const glb = await resolveMeshMaterials(this.app.resources, source, m);
          this._localIdToGlbAsset.set(n.id, glb);
          if (glb.skeletons?.length > 0) {
            const anim = this.scene.animations.instantiateGLB(glb, {
              pos: [0, 0, 0],
              scale: [1, 1, 1],
              animIndex: 0,
              loop: n.components.animation?.loop !== false,
              castShadow: m.castShadow !== false,
              fallbackMaterial: ws?.defaultMat || null,
            });
            this.scene.reparent(anim.rootNodeId, this.previewRootNodeId);
            if (typeof n.components.animation?.clip === 'string') {
              anim.setClipAsync(n.components.animation.clip, { loop: n.components.animation.loop !== false });
            }
            this._previewChildNodeIds.push(anim.rootNodeId);
            this._previewAnimInsts.push(anim);
          } else if (glb.meshes?.[0]?.mesh) {
            const mg = glb.meshes[0];
            const meshNid = this.scene.createMeshNode({
              parentId: this.previewRootNodeId,
              mesh: mg.mesh,
              materials: mg.materials?.length ? mg.materials : [ws?.defaultMat],
              castShadow: m.castShadow !== false,
            });
            this._previewChildNodeIds.push(meshNid);
          }
        } else if (m?.primitive && ws?.boxMesh) {
          const meshNid = this.scene.createMeshNode({
            parentId: this.previewRootNodeId,
            mesh: ws.boxMesh,
            material: ws.defaultMat,
            castShadow: m.castShadow !== false,
          });
          this._previewChildNodeIds.push(meshNid);
        }
      } else {
        if (m?.primitive && ws?.boxMesh) {
          nid = this.scene.createMeshNode({
            parentId: parentNodeId,
            mesh: ws.boxMesh,
            material: ws.defaultMat,
            pos: n.pos,
            rot: n.rot,
            scale: n.scale,
            visible: n.visible,
            castShadow: m.castShadow !== false,
          });
        } else {
          nid = this.scene.createNode({
            parentId: parentNodeId,
            pos: n.pos,
            rot: n.rot,
            scale: n.scale,
            visible: n.visible,
          });
        }
        this._previewChildNodeIds.push(nid);
      }

      this.localIdToNodeId.set(n.id, nid);
    }

    await this.app.renderer?.warmUpScene?.(this.scene);
  }

  /**
   * 在 Prefab 内部新增子节点：强制挂在当前选中的 Prefab 内部节点（缺省为 `prefabRoot`）之下，
   * 绝不创建到外部场景，避免污染整个场景。
   *
   * @param {'box' | 'empty' | 'pointLight'} kind
   * @param {{ name?: string, pos?: number[], scale?: number[], parentLocalId?: string }} [options]
   */
  async addChildNode(kind = 'box', options = {}) {
    // 严格校验父节点必须属于当前 Prefab 内部节点，缺省强制回退到 this.rootId
    const requestedParent = options.parentLocalId ?? this.selectedLocalId ?? this.rootId;
    const validParent = this.workingNodes.some((n) => n.id === requestedParent)
      ? requestedParent
      : this.rootId;

    const idx = this._idCounter++;
    const localId = `${kind}_${idx}`;
    const name = options.name || `${kind[0].toUpperCase()}${kind.slice(1)}_${idx}`;
    const components = {};
    if (kind === 'box') {
      components.mesh = { primitive: 'box' };
    } else if (kind === 'pointLight') {
      components.pointLight = { color: [1, 0.9, 0.7], intensity: 8.0, radius: 6.0 };
    }

    const newNode = {
      id: localId,
      name,
      parent: validParent,
      pos: options.pos ? [...options.pos] : [0, 0.5, 0],
      rot: [0, 0, 0, 1],
      eulerDeg: [0, 0, 0],
      scale: options.scale ? normalizeScale(options.scale) : [0.5, 0.5, 0.5],
      visible: true,
      tags: [],
      components,
    };

    this.workingNodes.push(newNode);
    this.selectedLocalId = localId;
    this.dirty = true;

    await this._rebuildPreviewTree();
    this._renderPanels();
    return newNode;
  }

  deleteChildNode(localId) {
    if (!localId || localId === this.rootId) return false;
    // 连同其所有子孙一起删除
    const toRemove = new Set([localId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of this.workingNodes) {
        if (!toRemove.has(n.id) && toRemove.has(n.parent)) {
          toRemove.add(n.id);
          changed = true;
        }
      }
    }
    this.workingNodes = this.workingNodes.filter((n) => !toRemove.has(n.id));
    if (toRemove.has(this.selectedLocalId)) {
      this.selectedLocalId = this.rootId;
    }
    this.dirty = true;
    this._rebuildPreviewTree().then(() => this._renderPanels());
    return true;
  }

  setNodeTransform(localId, { pos, eulerDeg, scale }) {
    const node = this.workingNodes.find((n) => n.id === localId);
    if (!node) return;
    if (pos) node.pos = [...pos];
    if (eulerDeg) {
      node.eulerDeg = [...eulerDeg];
      const d2r = Math.PI / 180;
      const q = Quat.fromEulerXYZ(this._qTmp, eulerDeg[0] * d2r, eulerDeg[1] * d2r, eulerDeg[2] * d2r);
      node.rot = [q[0], q[1], q[2], q[3]];
    }
    if (scale) node.scale = [...scale];
    this.dirty = true;

    // 同步更新临时预览节点（root 节点保持在 anchorTransform，仅子节点做相对偏移更新）
    if (localId !== this.rootId) {
      const nid = this.localIdToNodeId.get(localId);
      if (nid !== undefined && nid !== INVALID_ID) {
        this.scene.setLocalTransform(nid, { pos: node.pos, rot: node.rot, scale: node.scale });
      }
    }
  }

  exportPrefabDoc() {
    return serializePrefabData({
      name: this.prefabName,
      rootId: this.rootId,
      nodes: this.workingNodes.map((n) => ({
        id: n.id,
        name: n.name,
        parent: n.id === this.rootId ? null : n.parent,
        pos: n.pos,
        rot: n.rot,
        scale: n.scale,
        visible: n.visible,
        tags: n.tags,
        components: n.components,
      })),
    });
  }

  async save() {
    const doc = this.exportPrefabDoc();
    const defaultName = (this.prefabPath?.split('/').pop()) || `${this.prefabName}.prefab.json`;
    const res = await FileIO.saveTextFile(JSON.stringify(doc, null, 2), {
      defaultName,
      vfsLogicalPath: this.prefabPath,
      overwriteVfs: Boolean(this.prefabPath),
    });

    if (this.app.sceneWorkspace && this.prefabPath) {
      await this.app.sceneWorkspace.reloadPrefabInstances(this.prefabPath, doc);
    }
    this.dirty = false;
    this.app.setStatus?.(`Saved Prefab: ${res.path || this.prefabPath}`);
    return doc;
  }

  setNodeKccParam(localId, key, value) {
    const node = this.workingNodes.find((n) => n.id === localId);
    if (!node) return;
    const num = Number(value);
    if (!Number.isFinite(num)) return;
    if (!node.components) node.components = {};
    node.components.kcc = {
      radius: 0.35,
      halfHeightOfCylinder: 0.45,
      ...(node.components.kcc || {}),
      [key]: num,
    };
    this.dirty = true;
    this.app._updateHeaderUI?.();
  }

  ensureNodeKcc(localId) {
    const node = this.workingNodes.find((n) => n.id === localId);
    if (!node) return;
    if (!node.components) node.components = {};
    if (!node.components.kcc) {
      node.components.kcc = {
        radius: 0.35,
        halfHeightOfCylinder: 0.45,
        runSpeed: 5.5,
        sprintSpeed: 8.5,
        groundAccel: 12.0,
        groundDecel: 22.0,
        airAccel: 10.0,
        airDecel: 4.0,
      };
      this.dirty = true;
      this._renderPanels();
      this.app._updateHeaderUI?.();
    }
  }

  setNodeAnimSMPath(localId, nextPath) {
    const node = this.workingNodes.find((n) => n.id === localId);
    if (!node) return;
    const trimmed = String(nextPath || '').trim();
    if (!node.components) node.components = {};
    if (trimmed) {
      node.components.animation = {
        ...(node.components.animation || {}),
        animSM: trimmed,
      };
    } else if (node.components.animation) {
      delete node.components.animation.animSM;
    }
    this.dirty = true;
    this._renderPanels();
    this.app._updateHeaderUI?.();
  }

  async pickAnimSMForNode(localId) {
    const picked = await FileIO.pickLocalTextFile({ accept: '.js' });
    if (!picked) return;
    let resolvedPath = null;
    if (picked.diskPath && typeof window !== 'undefined' && window.lastdanceFS?.getRoot) {
      try {
        const root = String(await window.lastdanceFS.getRoot()).replace(/\\/g, '/').replace(/\/+$/, '');
        const normDisk = String(picked.diskPath).replace(/\\/g, '/');
        if (root && normDisk.startsWith(root + '/')) {
          resolvedPath = normDisk.slice(root.length);
        }
      } catch {
        // ignore
      }
    }
    if (!resolvedPath && this.app.resources?.electronLocalFS?._index) {
      const suffix = `/${picked.name}`;
      for (const vfsPath of this.app.resources.electronLocalFS._index.keys()) {
        if (vfsPath.endsWith(suffix)) {
          resolvedPath = vfsPath;
          break;
        }
      }
    }
    this.setNodeAnimSMPath(localId, resolvedPath || picked.name);
  }

  async onExit() {
    this._clearPreviewChildren();
    if (this.previewRootNodeId !== INVALID_ID) {
      this.scene.destroyNode(this.previewRootNodeId);
      this.previewRootNodeId = INVALID_ID;
    }
    this.workingNodes.length = 0;
    this.selectedLocalId = null;
  }

  _getDepth(node) {
    let d = 0;
    let cur = node;
    const guard = new Set();
    while (cur && cur.parent && !guard.has(cur.id)) {
      guard.add(cur.id);
      cur = this.workingNodes.find((n) => n.id === cur.parent);
      d++;
    }
    return d;
  }

  _renderPanels() {
    const left = this.app.dom?.leftPanelEl;
    const right = this.app.dom?.rightPanelEl;
    if (!left || !right) return;

    // 左侧：仅显示 Prefab 内部树，屏蔽外部场景
    left.innerHTML = '';
    const listWrap = el('div', { className: 'ed-section-body' });
    for (const n of this.workingNodes) {
      const depth = this._getDepth(n);
      const prefix = depth > 0 ? `${'  '.repeat(depth)}└ ` : '◆ ';
      const row = el('div', {
        className: `ed-list-row${n.id === this.selectedLocalId ? ' is-selected' : ''}`,
        text: `${prefix}${n.name}${n.id === this.rootId ? ' (Root)' : ''}`,
        onClick: () => {
          this.selectedLocalId = n.id;
          this._renderPanels();
        },
      });
      listWrap.appendChild(row);
    }

    const toolbar = el('div', { className: 'ed-toolbar-row' },
      createButton('+ Box', () => this.addChildNode('box')),
      createButton('+ Empty', () => this.addChildNode('empty')),
      createButton('+ Light', () => this.addChildNode('pointLight'))
    );

    left.appendChild(createSection(`Prefab: ${this.prefabName}`, toolbar, listWrap));

    // 右侧：Prefab 内部节点 Inspector
    right.innerHTML = '';
    const sel = this.workingNodes.find((n) => n.id === this.selectedLocalId);
    if (!sel) return;

    right.appendChild(createSection('Prefab Node Transform',
      el('div', { className: 'ed-kv', text: `Local ID: ${sel.id} | Parent: ${sel.parent || '(Prefab Root)'}` }),
      createVec3Row('Position', sel.pos, (v) => this.setNodeTransform(sel.id, { pos: v }), { step: 0.1 }),
      createVec3Row('Rotation', sel.eulerDeg || [0, 0, 0], (v) => this.setNodeTransform(sel.id, { eulerDeg: v }), { step: 5 }),
      createVec3Row('Scale', sel.scale, (v) => this.setNodeTransform(sel.id, { scale: v }), { step: 0.05 })
    ));

    const glbAsset = this._localIdToGlbAsset.get(sel.id) || null;
    const hasMeshOrAnim = Boolean(sel.components?.mesh?.src || sel.components?.animation || glbAsset);
    if (hasMeshOrAnim) {
      const animSMVal = sel.components?.animation?.animSM || '';
      const smInput = el('input', {
        type: 'text',
        className: 'ed-input',
        placeholder: '/path/to/MyChar.animSM.js',
        value: animSMVal,
      });
      smInput.addEventListener('change', () => this.setNodeAnimSMPath(sel.id, smInput.value));

      const animSecChildren = [
        el('div', { className: 'ed-kv', text: `Model: ${sel.components?.mesh?.src || '(none)'}` }),
        el('div', { className: 'ed-row' },
          el('label', { className: 'ed-label', text: 'AnimSM' }),
          el('div', { className: 'ed-control' }, smInput)
        ),
        el('div', { className: 'ed-toolbar-row' },
          createButton('Browse...', () => this.pickAnimSMForNode(sel.id)),
          createButton('Clear', () => this.setNodeAnimSMPath(sel.id, ''))
        ),
      ];

      right.appendChild(createSection('Animation & AnimSM', ...animSecChildren));
    }

    const kcc = sel.components?.kcc || null;
    if (kcc) {
      const mkNum = (label, key, fallback, { min = 0, max = 200, step = 0.5 } = {}) =>
        createFieldRow(label, createNumberInput(kcc[key] ?? fallback, {
          min,
          max,
          step,
          onChange: (v) => this.setNodeKccParam(sel.id, key, v),
        }));
      right.appendChild(createSection('KCC & Locomotion',
        mkNum('Radius', 'radius', 0.35, { min: 0.05, max: 5, step: 0.05 }),
        mkNum('Half Height', 'halfHeightOfCylinder', 0.45, { min: 0.05, max: 5, step: 0.05 }),
        mkNum('Run Speed', 'runSpeed', 5.5, { min: 0.1, max: 50, step: 0.5 }),
        mkNum('Sprint Speed', 'sprintSpeed', 8.5, { min: 0.1, max: 50, step: 0.5 }),
        mkNum('Ground Accel', 'groundAccel', 12.0, { min: 0.5, max: 200, step: 1.0 }),
        mkNum('Ground Decel', 'groundDecel', 22.0, { min: 0.5, max: 200, step: 1.0 }),
        mkNum('Air Accel', 'airAccel', 10.0, { min: 0, max: 200, step: 1.0 }),
        mkNum('Air Decel', 'airDecel', 4.0, { min: 0, max: 200, step: 1.0 })
      ));
    } else if (hasMeshOrAnim) {
      right.appendChild(createSection('KCC & Locomotion',
        createButton('Add KCC Component', () => this.ensureNodeKcc(sel.id))
      ));
    }

    if (sel.id !== this.rootId) {
      right.appendChild(createSection('Node Actions',
        createButton('Delete Child Node', () => this.deleteChildNode(sel.id), { variant: 'danger' })
      ));
    }
  }
}
