/**
 * SceneSerializer：LastDance 原生 `*.scene.json` 与 `*.prefab.json` (v1) 读写、Prefab 展开与 5 阶段加载器。
 *
 * 设计要点：
 * - 顶层集中 `assets` 资源表（`models` / `materials` / `prefabs` / `particles`），节点组件内仅存数字下标（方案 A，glTF 2.0 风格）；
 *   加载时同时兼容数字下标与直接以 `/` 开头的 VFS 路径。
 * - 稀疏序列化：等于默认值的字段（pos=[0,0,0]、rot=[0,0,0,1]/[0,0,0,-1]、scale=[1,1,1]、visible=true 等）不落盘，
 *   等比缩放自动简写为标量。
 * - Prefab 实例化采用命名空间展开 + 单层浅合并 Override + 循环引用检测（最大深度 8 层）。
 */

import { INVALID_ID } from './LevelPageAllocator.js';
import { Scene } from './Scene.js';
import { TerrainSystem } from './TerrainSystem.js';
import { Camera } from './Camera.js';
import { AnimSM } from '../anim/AnimSM.js';
import { createBlackboard } from './EntityBlackboard.js';
import { RenderSyncSystem } from './RenderSyncSystem.js';
import { NodeDebugDraw, serializeNodeDebugDrawConfig } from './NodeDebugDraw.js';
import { CharacterController } from './CharacterController.js';
import { DefaultPBRShader, createBoxMesh, createSphereMesh } from '../resource/ResourceManager.js';
import { normalizeLogicalPath } from '../resource/VirtualFileSystem.js';

const MAX_PREFAB_DEPTH = 8;
const EPS = 1e-6;

// --- 浮点与默认值工具 ---

function cleanFloat(v) {
  const n = Number(v) || 0;
  if (Math.abs(n) < EPS) return 0;
  return Math.round(n * 1e6) / 1e6;
}

function cleanVec(arr, len) {
  const out = new Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = cleanFloat(arr[i] ?? 0);
  }
  return out;
}

function vecEquals(a, b, eps = 1e-5) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > eps) return false;
  }
  return true;
}

export function normalizeScale(scale) {
  if (typeof scale === 'number') {
    return [scale, scale, scale];
  }
  if (Array.isArray(scale) && scale.length >= 3) {
    return [scale[0], scale[1], scale[2]];
  }
  return [1, 1, 1];
}

export function normalizeQuat(rot) {
  if (!Array.isArray(rot) || rot.length < 4) return [0, 0, 0, 1];
  let x = rot[0], y = rot[1], z = rot[2], w = rot[3];
  const len = Math.hypot(x, y, z, w);
  if (len < EPS) return [0, 0, 0, 1];
  const inv = 1 / len;
  x *= inv; y *= inv; z *= inv; w *= inv;
  // 规范化到 w >= 0 半球，消除 q 与 -q 的双倍覆盖歧义
  if (w < 0) {
    x = -x; y = -y; z = -z; w = -w;
  }
  return [cleanFloat(x), cleanFloat(y), cleanFloat(z), cleanFloat(w)];
}

// --- 顶层 Assets 资源表构建与解析（方案 A） ---

export class AssetTableBuilder {
  constructor() {
    /** @type {Record<'models' | 'materials' | 'prefabs' | 'particles', string[]>} */
    this.tables = {
      models: [],
      materials: [],
      prefabs: [],
      particles: [],
      animSMs: [],
    };
    /** @type {Record<string, Map<string, number>>} */
    this._maps = {
      models: new Map(),
      materials: new Map(),
      prefabs: new Map(),
      particles: new Map(),
      animSMs: new Map(),
    };
  }

  /**
   * @param {'models' | 'materials' | 'prefabs' | 'particles' | 'animSMs'} category
   * @param {string} logicalPath
   * @returns {number}
   */
  add(category, logicalPath) {
    const norm = normalizeLogicalPath(logicalPath);
    const map = this._maps[category];
    const hit = map.get(norm);
    if (hit !== undefined) return hit;
    const idx = this.tables[category].length;
    this.tables[category].push(norm);
    map.set(norm, idx);
    return idx;
  }

  build() {
    /** @type {Record<string, string[]>} */
    const out = {};
    for (const cat of /** @type {const} */ (['models', 'materials', 'animSMs', 'prefabs', 'particles'])) {
      if (this.tables[cat].length > 0) {
        out[cat] = [...this.tables[cat]];
      }
    }
    return out;
  }
}

/**
 * 解析资源引用：支持数字下标（方案 A）或直接以 '/' 开头的 VFS 路径
 * @param {object | undefined} assets
 * @param {'models' | 'materials' | 'prefabs' | 'particles'} category
 * @param {number | string | null | undefined} ref
 * @returns {string | null}
 */
export function resolveAssetRef(assets, category, ref) {
  if (ref === null || ref === undefined) return null;
  if (typeof ref === 'number') {
    const arr = assets?.[category];
    if (!Array.isArray(arr) || ref < 0 || ref >= arr.length) {
      throw new Error(`[SceneSerializer] Asset index ${ref} out of range for "${category}"`);
    }
    return normalizeLogicalPath(arr[ref]);
  }
  if (typeof ref === 'string' && ref.length > 0) {
    return normalizeLogicalPath(ref);
  }
  return null;
}

// --- 稀疏序列化（去默认值 + 索引化） ---

function serializeComponent(compName, comp, assets, builder) {
  if (!comp || typeof comp !== 'object') return undefined;

  if (compName === 'mesh') {
    /** @type {Record<string, any>} */
    const out = {};
    if (comp.primitive) {
      out.primitive = comp.primitive;
    } else {
      const modelPath = resolveAssetRef(assets, 'models', comp.model ?? comp.src);
      if (modelPath) out.model = builder.add('models', modelPath);
    }
    const matPath = resolveAssetRef(assets, 'materials', comp.material);
    if (matPath) out.material = builder.add('materials', matPath);
    if (comp.mergeSubMeshes === false) out.mergeSubMeshes = false;
    if (comp.castShadow === false) out.castShadow = false;
    if (comp.materialOverrides && typeof comp.materialOverrides === 'object') {
      const ov = {};
      let hasOv = false;
      for (const [k, v] of Object.entries(comp.materialOverrides)) {
        const p = resolveAssetRef(assets, 'materials', v);
        if (p) {
          ov[k] = builder.add('materials', p);
          hasOv = true;
        }
      }
      if (hasOv) out.materialOverrides = ov;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  if (compName === 'prefab') {
    const pPath = resolveAssetRef(assets, 'prefabs', comp.ref ?? comp.src);
    if (!pPath) return undefined;
    /** @type {Record<string, any>} */
    const out = { ref: builder.add('prefabs', pPath) };
    if (comp.overrides && Object.keys(comp.overrides).length > 0) {
      out.overrides = comp.overrides;
    }
    return out;
  }

  if (compName === 'animation') {
    /** @type {Record<string, any>} */
    const out = {};
    if (comp.animSM !== undefined && comp.animSM !== null) {
      const smPath = resolveAssetRef(assets, 'animSMs', comp.animSM);
      if (smPath) out.animSM = builder.add('animSMs', smPath);
    }
    if (comp.clip !== undefined && comp.clip !== null) out.clip = comp.clip;
    if (comp.loop === false) out.loop = false;
    if (comp.playing === false) out.playing = false;
    if (comp.speed !== undefined && Math.abs(comp.speed - 1.0) > EPS) out.speed = cleanFloat(comp.speed);
    if (comp.sampleRate !== undefined && comp.sampleRate !== 30) out.sampleRate = comp.sampleRate;
    if (comp.rootMotionMode) out.rootMotionMode = comp.rootMotionMode;
    if (comp.rootBone !== undefined && comp.rootBone !== null) out.rootBone = comp.rootBone;
    if (Array.isArray(comp.sockets) && comp.sockets.length > 0) {
      out.sockets = comp.sockets.map((s) => {
        /** @type {Record<string, any>} */
        const item = { bone: s.bone, targetNode: s.targetNode };
        if (s.localPos && !vecEquals(s.localPos, [0, 0, 0])) item.localPos = cleanVec(s.localPos, 3);
        if (s.localRot) {
          const q = normalizeQuat(s.localRot);
          if (!vecEquals(q, [0, 0, 0, 1])) item.localRot = q;
        }
        return item;
      });
    }
    return Object.keys(out).length > 0 ? out : {};
  }

  if (compName === 'pointLight') {
    /** @type {Record<string, any>} */
    const out = {};
    if (comp.color && !vecEquals(comp.color, [1, 1, 1])) out.color = cleanVec(comp.color, 3);
    if (comp.intensity !== undefined && Math.abs(comp.intensity - 10) > EPS) out.intensity = cleanFloat(comp.intensity);
    if (comp.radius !== undefined && Math.abs(comp.radius - 8) > EPS) out.radius = cleanFloat(comp.radius);
    if (comp.localOffset && !vecEquals(comp.localOffset, [0, 0, 0])) out.localOffset = cleanVec(comp.localOffset, 3);
    return out;
  }

  if (compName === 'particle') {
    const out = { ...comp };
    if (out.effect !== undefined && out.effect !== null) {
      const effPath = typeof out.effect === 'number' || (typeof out.effect === 'string' && out.effect.startsWith('/'))
        ? resolveAssetRef(assets, 'particles', out.effect)
        : null;
      if (effPath) out.effect = builder.add('particles', effPath);
    }
    if (out.localOffset && vecEquals(out.localOffset, [0, 0, 0])) delete out.localOffset;
    if (out.targetOffset && vecEquals(out.targetOffset, [0, 0, 0])) delete out.targetOffset;
    return out;
  }

  if (compName === 'rigidBody') {
    /** @type {Record<string, any>} */
    const out = {};
    if (comp.motionType && comp.motionType !== 'static') out.motionType = comp.motionType;
    if (comp.layer) out.layer = comp.layer;
    if (comp.sync && comp.sync !== 'auto') out.sync = comp.sync;
    if (comp.shape) out.shape = comp.shape;
    if (comp.friction !== undefined) out.friction = cleanFloat(comp.friction);
    if (comp.restitution !== undefined) out.restitution = cleanFloat(comp.restitution);
    if (comp.mass !== undefined) out.mass = cleanFloat(comp.mass);
    return out;
  }

  if (compName === 'camera') {
    /** @type {Record<string, any>} */
    const out = {};
    if (comp.isMain) out.isMain = true;
    if (comp.fovYDeg !== undefined && Math.abs(comp.fovYDeg - 60) > EPS) out.fovYDeg = cleanFloat(comp.fovYDeg);
    if (comp.near !== undefined && Math.abs(comp.near - 0.1) > EPS) out.near = cleanFloat(comp.near);
    if (comp.far !== undefined && Math.abs(comp.far - 200) > EPS) out.far = cleanFloat(comp.far);
    if (comp.renderTarget) out.renderTarget = comp.renderTarget;
    return out;
  }

  if (compName === 'nodeDebugDraw') {
    return serializeNodeDebugDrawConfig(comp);
  }

  return { ...comp };
}

function serializeNode(node, sourceAssets, builder) {
  /** @type {Record<string, any>} */
  const out = { id: node.id };
  if (node.name && node.name !== node.id) out.name = node.name;
  if (node.parent !== undefined && node.parent !== null) out.parent = node.parent;

  if (node.pos) {
    const p = cleanVec(node.pos, 3);
    if (!vecEquals(p, [0, 0, 0])) out.pos = p;
  }
  if (node.rot) {
    const q = normalizeQuat(node.rot);
    if (!vecEquals(q, [0, 0, 0, 1])) out.rot = q;
  }
  if (node.scale !== undefined) {
    const s = cleanVec(normalizeScale(node.scale), 3);
    if (!vecEquals(s, [1, 1, 1])) {
      // 等比非 1 缩放简写为单标量
      if (Math.abs(s[0] - s[1]) < EPS && Math.abs(s[1] - s[2]) < EPS) {
        out.scale = s[0];
      } else {
        out.scale = s;
      }
    }
  }
  if (node.visible === false) out.visible = false;
  if (Array.isArray(node.tags) && node.tags.length > 0) out.tags = [...node.tags];
  if (node.custom && Object.keys(node.custom).length > 0) out.custom = node.custom;

  if (node.components && typeof node.components === 'object') {
    /** @type {Record<string, any>} */
    const comps = {};
    for (const [k, v] of Object.entries(node.components)) {
      const serialized = serializeComponent(k, v, sourceAssets, builder);
      if (serialized !== undefined) {
        comps[k] = serialized;
      }
    }
    if (Object.keys(comps).length > 0) out.components = comps;
  }
  return out;
}

/**
 * 将内存场景数据规范化序列化为紧凑 `*.scene.json` 对象（方案 A：集中 assets 表 + 默认值省略）
 * @param {object} sceneData
 */
export function serializeSceneData(sceneData) {
  const builder = new AssetTableBuilder();
  const srcAssets = sceneData.assets || {};
  const serializedNodes = (sceneData.nodes || []).map((n) => serializeNode(n, srcAssets, builder));
  const assets = builder.build();

  /** @type {Record<string, any>} */
  const out = {
    version: 1,
    type: 'scene',
  };
  if (sceneData.name) out.name = sceneData.name;
  if (sceneData.settings && Object.keys(sceneData.settings).length > 0) out.settings = sceneData.settings;
  if (sceneData.environment && Object.keys(sceneData.environment).length > 0) out.environment = sceneData.environment;
  if (sceneData.physics && sceneData.physics.enabled) out.physics = sceneData.physics;
  if (Object.keys(assets).length > 0) out.assets = assets;
  out.nodes = serializedNodes;
  if (sceneData.editor && Object.keys(sceneData.editor).length > 0) out.editor = sceneData.editor;
  return out;
}

/**
 * 将内存预制体数据规范化序列化为紧凑 `*.prefab.json` 对象（方案 A）
 * @param {object} prefabData
 */
export function serializePrefabData(prefabData) {
  const builder = new AssetTableBuilder();
  const srcAssets = prefabData.assets || {};
  const serializedNodes = (prefabData.nodes || []).map((n) => serializeNode(n, srcAssets, builder));
  const assets = builder.build();

  /** @type {Record<string, any>} */
  const out = {
    version: 1,
    type: 'prefab',
  };
  if (prefabData.name) out.name = prefabData.name;
  if (prefabData.rootId) out.rootId = prefabData.rootId;
  if (Object.keys(assets).length > 0) out.assets = assets;
  out.nodes = serializedNodes;
  return out;
}

// --- Prefab 展开、Override 合并与差量计算 ---

function resolveNodeRefsInComponent(compName, comp, assets) {
  if (!comp || typeof comp !== 'object') return comp;
  const copy = { ...comp };
  if (compName === 'mesh') {
    if (copy.model !== undefined || copy.src !== undefined) {
      copy.src = resolveAssetRef(assets, 'models', copy.model ?? copy.src);
      delete copy.model;
    }
    if (copy.material !== undefined) {
      copy.material = resolveAssetRef(assets, 'materials', copy.material);
    }
    if (copy.materialOverrides && typeof copy.materialOverrides === 'object') {
      const resolved = {};
      for (const [k, v] of Object.entries(copy.materialOverrides)) {
        const p = resolveAssetRef(assets, 'materials', v);
        if (p) resolved[k] = p;
      }
      copy.materialOverrides = resolved;
    }
  } else if (compName === 'prefab') {
    copy.src = resolveAssetRef(assets, 'prefabs', copy.ref ?? copy.src);
    delete copy.ref;
  } else if (compName === 'particle' && copy.effect !== undefined) {
    if (typeof copy.effect === 'number' || (typeof copy.effect === 'string' && copy.effect.startsWith('/'))) {
      copy.effect = resolveAssetRef(assets, 'particles', copy.effect);
    }
  } else if (compName === 'animation' && copy.animSM !== undefined && copy.animSM !== null) {
    copy.animSM = resolveAssetRef(assets, 'animSMs', copy.animSM);
  }
  return copy;
}

function normalizeExpandedNode(rawNode, assets) {
  const comps = {};
  if (rawNode.components && typeof rawNode.components === 'object') {
    for (const [k, v] of Object.entries(rawNode.components)) {
      if (v !== null && v !== undefined) {
        comps[k] = resolveNodeRefsInComponent(k, v, assets);
      }
    }
  }
  return {
    id: rawNode.id,
    name: rawNode.name || rawNode.id,
    parent: rawNode.parent ?? null,
    pos: rawNode.pos ? [...rawNode.pos] : [0, 0, 0],
    rot: rawNode.rot ? normalizeQuat(rawNode.rot) : [0, 0, 0, 1],
    scale: normalizeScale(rawNode.scale),
    visible: rawNode.visible !== undefined ? Boolean(rawNode.visible) : true,
    tags: Array.isArray(rawNode.tags) ? [...rawNode.tags] : [],
    custom: rawNode.custom ? { ...rawNode.custom } : null,
    components: comps,
  };
}

function applyNodeOverride(baseNode, override) {
  if (!override || typeof override !== 'object') return baseNode;
  if (override.name !== undefined) baseNode.name = override.name;
  if (override.pos !== undefined) baseNode.pos = [...override.pos];
  if (override.rot !== undefined) baseNode.rot = normalizeQuat(override.rot);
  if (override.scale !== undefined) baseNode.scale = normalizeScale(override.scale);
  if (override.visible !== undefined) baseNode.visible = Boolean(override.visible);
  if (override.tags !== undefined) baseNode.tags = [...override.tags];
  if (override.custom !== undefined) baseNode.custom = override.custom ? { ...override.custom } : null;
  if (override.components && typeof override.components === 'object') {
    for (const [compName, compPatch] of Object.entries(override.components)) {
      if (compPatch === null) {
        delete baseNode.components[compName];
      } else if (compPatch && typeof compPatch === 'object') {
        baseNode.components[compName] = {
          ...(baseNode.components[compName] || {}),
          ...compPatch,
        };
      }
    }
  }
  return baseNode;
}

/**
 * 递归展开节点列表中的所有 `components.prefab`（支持 VFS 读取与 Override 浅合并）
 * @param {object[]} rawNodes
 * @param {object | undefined} assets
 * @param {{ readPrefab: (path: string) => Promise<object> }} resolver
 * @param {Set<string>} [visitingPaths]
 * @param {number} [depth]
 * @returns {Promise<object[]>}
 */
export async function expandNodesWithPrefabs(rawNodes, assets, resolver, visitingPaths = new Set(), depth = 0) {
  if (depth > MAX_PREFAB_DEPTH) {
    throw new Error(`[SceneSerializer] Exceeded max prefab nesting depth (${MAX_PREFAB_DEPTH})`);
  }

  /** @type {object[]} */
  const result = [];

  for (const raw of rawNodes || []) {
    const host = normalizeExpandedNode(raw, assets);
    const prefabComp = host.components.prefab;
    if (!prefabComp || !prefabComp.src) {
      result.push(host);
      continue;
    }

    const prefabPath = normalizeLogicalPath(prefabComp.src);
    if (visitingPaths.has(prefabPath)) {
      throw new Error(`[SceneSerializer] Circular prefab reference detected: ${prefabPath}`);
    }

    const prefabDoc = await resolver.readPrefab(prefabPath);
    if (prefabDoc.version !== undefined && prefabDoc.version !== 1) {
      throw new Error(`[SceneSerializer] Unsupported prefab version ${prefabDoc.version} in ${prefabPath}`);
    }

    const nextVisiting = new Set(visitingPaths);
    nextVisiting.add(prefabPath);

    const expandedSubtree = await expandNodesWithPrefabs(
      prefabDoc.nodes || [],
      prefabDoc.assets,
      resolver,
      nextVisiting,
      depth + 1
    );
    if (expandedSubtree.length === 0) {
      delete host.components.prefab;
      result.push(host);
      continue;
    }

    const rootId = prefabDoc.rootId || expandedSubtree[0].id;
    const overrides = prefabComp.overrides || {};
    const idRemap = new Map();
    for (const sub of expandedSubtree) {
      idRemap.set(sub.id, sub.id === rootId ? host.id : `${host.id}/${sub.id}`);
    }

    for (const sub of expandedSubtree) {
      const localId = sub.id;
      const mappedId = idRemap.get(localId);

      // 重映射内部节点引用（sockets / particle.targetNode）
      if (sub.components.animation?.sockets) {
        sub.components.animation = {
          ...sub.components.animation,
          sockets: sub.components.animation.sockets.map((s) => ({
            ...s,
            targetNode: idRemap.get(s.targetNode) ?? s.targetNode,
          })),
        };
      }
      if (sub.components.particle?.targetNode) {
        sub.components.particle = {
          ...sub.components.particle,
          targetNode: idRemap.get(sub.components.particle.targetNode) ?? sub.components.particle.targetNode,
        };
      }

      if (localId === rootId) {
        // 宿主节点变换与父节点优先，未显式填写时继承 Prefab 根节点
        const mergedRoot = {
          ...sub,
          id: host.id,
          name: raw.name ?? sub.name,
          parent: raw.parent !== undefined ? raw.parent : null,
          pos: raw.pos ? [...raw.pos] : [...sub.pos],
          rot: raw.rot ? normalizeQuat(raw.rot) : [...sub.rot],
          scale: raw.scale !== undefined ? normalizeScale(raw.scale) : [...sub.scale],
          visible: raw.visible !== undefined ? Boolean(raw.visible) : sub.visible,
          tags: raw.tags ? [...raw.tags] : [...sub.tags],
          components: { ...sub.components },
        };
        for (const [k, v] of Object.entries(host.components)) {
          if (k !== 'prefab') mergedRoot.components[k] = v;
        }
        applyNodeOverride(mergedRoot, overrides[rootId]);
        result.push(mergedRoot);
      } else {
        const cloned = {
          ...sub,
          id: mappedId,
          parent: sub.parent ? (idRemap.get(sub.parent) ?? host.id) : host.id,
        };
        applyNodeOverride(cloned, overrides[localId]);
        result.push(cloned);
      }
    }
  }

  return result;
}

/**
 * 拓扑排序：保证父节点永远先于子节点创建（满足 LevelPageAllocator 层级不变量）
 * @param {object[]} nodes
 * @returns {object[]}
 */
export function topoSortNodes(nodes) {
  const byId = new Map();
  for (const n of nodes) {
    if (byId.has(n.id)) {
      throw new Error(`[SceneSerializer] Duplicate node id "${n.id}"`);
    }
    byId.set(n.id, n);
  }

  const state = new Map(); // 0/undefined=unvisited, 1=visiting, 2=done
  const sorted = [];

  const visit = (n) => {
    const st = state.get(n.id);
    if (st === 2) return;
    if (st === 1) {
      throw new Error(`[SceneSerializer] Cycle detected in node parent hierarchy at "${n.id}"`);
    }
    state.set(n.id, 1);
    if (n.parent !== null && n.parent !== undefined) {
      const parentNode = byId.get(n.parent);
      if (!parentNode) {
        throw new Error(`[SceneSerializer] Node "${n.id}" references missing parent "${n.parent}"`);
      }
      visit(parentNode);
    }
    state.set(n.id, 2);
    sorted.push(n);
  };

  for (const n of nodes) {
    visit(n);
  }
  return sorted;
}

// Resolve per-instance overrides without mutating the shared GLB. Both the editor
// and runtime call this before creating mesh nodes (including skinned groups).
export async function resolveMeshMaterials(resources, glb, mesh, assets = null) {
  if (!glb || !mesh || (mesh.material == null && !mesh.materialOverrides)) return glb;
  const resolve = ref => typeof ref === 'number' ? assets?.materials?.[ref] : ref;
  const common = resolve(mesh.material);
  const overrides = mesh.materialOverrides ?? {};
  const replacements = new Map();
  await Promise.all(glb.materials.map(async (mat, index) => {
    const file = resolve(overrides[mat.label] ?? overrides[index]) ?? common;
    if (file) replacements.set(mat, await resources.loadMaterial(file, { awaitTextures: false }));
  }));
  const replace = mat => replacements.get(mat) ?? mat;
  return {
    ...glb,
    materials: glb.materials.map(replace),
    meshes: glb.meshes.map(group => ({
      ...group,
      materials: group.materials.map(replace),
      primitives: group.primitives.map(prim => ({ ...prim, material: replace(prim.material) })),
    })),
  };
}

// --- 5 阶段确定性 Scene 加载器 ---

/**
 * 从 VFS 路径加载 `*.scene.json` 并装配完整 Scene 与关联组件
 * @param {import('../rhi/GPUContext.js').GPUContext} gpu
 * @param {import('../resource/ResourceManager.js').ResourceManager} resources
 * @param {string} logicalPath
 * @param {{ particleEffects?: Record<string, object> }} [options]
 */
export async function loadSceneFromFile(gpu, resources, logicalPath, options = {}) {
  const normPath = normalizeLogicalPath(logicalPath);
  const sceneDoc = await resources.vfs.readJSON(normPath);
  return loadSceneFromData(gpu, resources, sceneDoc, options);
}

/**
 * 从已解析的 `*.scene.json` 数据对象加载并装配完整 Scene
 * @param {import('../rhi/GPUContext.js').GPUContext} gpu
 * @param {import('../resource/ResourceManager.js').ResourceManager} resources
 * @param {object} sceneDoc
 * @param {{ particleEffects?: Record<string, object> }} [options]
 */
export async function loadSceneFromData(gpu, resources, sceneDoc, options = {}) {
  const t0 = performance.now();
  if (sceneDoc.version !== undefined && sceneDoc.version !== 1) {
    throw new Error(`[SceneSerializer] Unsupported scene version: ${sceneDoc.version}`);
  }

  // 阶段 1：递归展开 Prefab 并拓扑排序
  const prefabCache = new Map();
  const resolver = {
    readPrefab: async (path) => {
      if (prefabCache.has(path)) return prefabCache.get(path);
      const doc = await resources.vfs.readJSON(path);
      prefabCache.set(path, doc);
      return doc;
    },
  };
  const skipPrefabs = Boolean(options.skipPrefabs);
  const rawNodes = skipPrefabs
    ? (sceneDoc.nodes || []).filter((n) => !n?.components?.prefab)
    : (sceneDoc.nodes || []);
  const expanded = await expandNodesWithPrefabs(rawNodes, sceneDoc.assets, resolver);
  const sortedNodes = topoSortNodes(expanded);

  // 阶段 2：去重并并行预热资产
  const modelPaths = new Set();
  const materialPaths = new Set();
  const animSMPaths = new Set();
  let needsPhysics = options.loadPhysics !== false && Boolean(sceneDoc.physics?.enabled);
  let needsBox = false;
  let needsSphere = false;

  for (const n of sortedNodes) {
    if (n.components.animation?.animSM) {
      animSMPaths.add(n.components.animation.animSM);
    }
    const m = n.components.mesh;
    if (m) {
      if (m.src) modelPaths.add(m.src);
      if (m.primitive === 'box') needsBox = true;
      if (m.primitive === 'sphere') needsSphere = true;
      if (m.material) materialPaths.add(m.material);
      if (m.materialOverrides) {
        for (const p of Object.values(m.materialOverrides)) {
          materialPaths.add(p);
        }
      }
    }
    if (options.loadPhysics !== false && (n.components.rigidBody || n.components.characterController || n.components.kcc)) {
      needsPhysics = true;
    }
  }

  /** @type {Map<string, any>} */
  const loadedModels = new Map();
  /** @type {Map<string, any>} */
  const loadedMaterials = new Map();
  /** @type {Map<string, Function>} */
  const loadedAnimSMs = new Map();

  const persistentModels = Boolean(options.persistentModels);
  const tolerant = Boolean(options.tolerant);
  await Promise.all([
    ...Array.from(modelPaths).map(async (p) => {
      try {
        loadedModels.set(p, await resources.loadGLB(p, {
          persistent: persistentModels,
          lazyAnimations: true,
          mergeSubMeshes: true,
        }));
      } catch (err) {
        if (!tolerant) throw err;
        console.warn(`[SceneSerializer] Skipping missing/invalid model ${p}:`, err.message);
      }
    }),
    ...Array.from(materialPaths).map(async (p) => {
      try {
        loadedMaterials.set(p, await resources.loadMaterial(p, { awaitTextures: false }));
      } catch (err) {
        if (!tolerant) throw err;
        console.warn(`[SceneSerializer] Skipping missing/invalid material ${p}:`, err.message);
      }
    }),
    ...Array.from(animSMPaths).map(async (p) => {
      try {
        loadedAnimSMs.set(p, await resources.loadAnimSM(p));
      } catch (err) {
        if (!tolerant) throw err;
        console.warn(`[SceneSerializer] Skipping missing/invalid AnimSM ${p}:`, err.message);
      }
    }),
  ]);

  // 阶段 3：创建 Scene 与批量建 Node
  const tPreloadEnd = performance.now();
  const scene = new Scene(gpu, {
    name: sceneDoc.name || 'LoadedScene',
    maxPages: sceneDoc.settings?.maxPages ?? 128,
    resources,
  });
  await scene.init();

  const env = sceneDoc.environment;
  if (env?.dirLight) Object.assign(scene.dirLight, env.dirLight);
  if (env?.ambient) Object.assign(scene.ambient, env.ambient);
  if (env?.gravity) scene.gravity = [...env.gravity];
  if (env?.wind) {
    const dir = env.wind.direction || scene.wind;
    const spd = env.wind.speed !== undefined ? env.wind.speed : scene.wind[3];
    scene.wind = [dir[0] ?? 1, dir[1] ?? 0, dir[2] ?? 0, spd ?? 0];
  }

  // 可选烘焙光照与地形纹理数组配置（P0-2 / P0-3）
  const tBakeStart = performance.now();
  const bakeCfg = sceneDoc.bake;
  if (bakeCfg) {
    if (bakeCfg.env) scene.setBakeEnv(bakeCfg.env);
    if (Array.isArray(bakeCfg.instanceBakeST) && bakeCfg.instanceBakeST.length >= 4) {
      scene.setInstanceBakeSTTable(bakeCfg.instanceBakeST);
    }
    const loadBakeTex = (p) => (p ? resources.loadTexture(p, { colorSpace: 'linear', mipmapped: true }).catch(() => null) : Promise.resolve(null));
    if (bakeCfg.terrainTextureArrays) {
      const [alb, cmb] = await Promise.all([
        loadBakeTex(bakeCfg.terrainTextureArrays.alb),
        loadBakeTex(bakeCfg.terrainTextureArrays.cmb),
      ]);
      scene.setTerrainTextureArrays({ alb, cmb });
    }
    if (Array.isArray(bakeCfg.tiles)) {
      await Promise.all(bakeCfg.tiles.map(async (t) => {
        const [aoShadowTex, shUf3Tex, shUn3Tex] = await Promise.all([
          loadBakeTex(t.aoShadow),
          loadBakeTex(t.shUf3),
          loadBakeTex(t.shUn3),
        ]);
        scene.setBakeTile(t.id ?? 0, { aoShadowTex, shUf3Tex, shUn3Tex });
      }));
    }
  }

  // 可选四叉树流式地形配置（owge.terrain.v1）
  const tTerrainStart = performance.now();
  const terrainCfg = sceneDoc.terrain;
  if (terrainCfg?.meta) {
    const terrain = new TerrainSystem(gpu, resources, terrainCfg);
    await terrain.load(terrainCfg.meta);
    scene.terrain = terrain;
  }
  const tNodesStart = performance.now();

  const boxMesh = needsBox ? createBoxMesh(resources, 'SceneBoxMesh') : null;
  const sphereMesh = needsSphere ? createSphereMesh(resources, 'SceneSphereMesh') : null;
  let fallbackMat = null;
  const getFallbackMat = () => {
    if (!fallbackMat) {
      fallbackMat = resources.createMaterial({ label: 'SceneFallbackMat', effect: DefaultPBRShader });
    }
    return fallbackMat;
  };

  /** @type {Map<string, number>} */
  const idToNodeId = new Map();
  /** @type {Map<number, string>} */
  const nodeIdToId = new Map();
  /** @type {Map<string, any>} */
  const animInstances = new Map();
  /** @type {Map<string, AnimSM>} */
  const animSMs = new Map();
  /** @type {Map<string, import('./EntityBlackboard.js').EntityBlackboard>} */
  const blackboards = new Map();
  const renderSync = new RenderSyncSystem(scene);
  /** @type {Array<{ id: string, camera: Camera, isMain: boolean }>} */
  const cameras = [];
  /** @type {Map<string, NodeDebugDraw>} */
  const debugDraws = new Map();
  /** @type {Map<string, CharacterController>} */
  const characterControllers = new Map();

  for (const n of sortedNodes) {
    const parentId = n.parent !== null ? (idToNodeId.get(n.parent) ?? INVALID_ID) : INVALID_ID;
    const meshComp = n.components.mesh;
    let nodeId = INVALID_ID;

    if (meshComp?.src) {
      const baseGlb = loadedModels.get(meshComp.src);
      const glbAsset = baseGlb ? await resolveMeshMaterials(resources, baseGlb, meshComp) : null;
      const animComp = n.components.animation;
      if (glbAsset?.skeletons?.length > 0 && animComp) {
        const animInst = scene.animations.instantiateGLB(glbAsset, {
          pos: n.pos,
          rot: n.rot,
          scale: n.scale,
          animIndex: typeof animComp.clip === 'number' ? animComp.clip : 0,
          speed: animComp.speed ?? 1.0,
          loop: animComp.loop !== false,
          sampleRate: animComp.sampleRate ?? 30,
          rootMotionMode: animComp.rootMotionMode ?? null,
          rootBone: animComp.rootBone ?? null,
          castShadow: meshComp.castShadow !== false,
          fallbackMaterial: getFallbackMat(),
        });
        if (parentId !== INVALID_ID) {
          scene.reparent(animInst.rootNodeId, parentId);
        }
        if (animComp.playing === false) animInst.playing = false;
        if (animComp.animSM && loadedAnimSMs.has(animComp.animSM)) {
          const SMClass = loadedAnimSMs.get(animComp.animSM);
          const probe = new AnimSM(SMClass, null, { validate: false });
          const clipNames = new Set();
          for (const sDef of Object.values(probe.script?.states || {})) {
            if (sDef?.clip) clipNames.add(sDef.clip);
            for (const s of sDef?.samples || []) {
              const c = Array.isArray(s) ? s[1] : s?.clip;
              if (c) clipNames.add(c);
            }
          }
          for (const ly of probe.script?.layers || []) {
            if (ly?.clip) clipNames.add(ly.clip);
          }
          await Promise.all(
            Array.from(clipNames).map((cn) =>
              resources.ensureGLBAnimationClipAsync(glbAsset, cn, {
                sampleRate: animInst.sampleRate,
                rootMotionMode: animInst.rootMotionMode,
                rootBone: animInst.rootBone,
              }).catch(() => null)
            )
          );
          const bb = createBlackboard({ entityId: n.id });
          const sm = new AnimSM(SMClass, animInst, {
            validate: false,
            onEvent: (ev, payload) => bb.events.emit(ev, payload),
          });
          sm.bindSource(bb);
          blackboards.set(n.id, bb);
          renderSync.bind(animInst.rootNodeId, bb);
          animSMs.set(n.id, sm);
        } else if (typeof animComp.clip === 'string') {
          animInst.setClipAsync(animComp.clip, { loop: animComp.loop !== false });
        }
        nodeId = animInst.rootNodeId;
        animInstances.set(n.id, animInst);
      } else {
        nodeId = scene.createNode({
          parentId,
          pos: n.pos,
          rot: n.rot,
          scale: n.scale,
          visible: n.visible,
        });
        for (const mGroup of glbAsset?.meshes || []) {
          if (!mGroup?.mesh) continue;
          const mats = (mGroup.materials || []).map((m) => m || getFallbackMat());
          scene.createMeshNode({
            parentId: nodeId,
            mesh: mGroup.mesh,
            materials: mats.length > 0 ? mats : [getFallbackMat()],
            bakeTileId: meshComp.bakeTileId ?? 0,
            custom0: meshComp.bakeSTIndex ?? 0,
            castShadow: meshComp.castShadow !== false,
          });
        }
      }
    } else if (meshComp?.primitive) {
      const mesh = meshComp.primitive === 'sphere' ? sphereMesh : boxMesh;
      const mat = meshComp.material ? loadedMaterials.get(meshComp.material) : getFallbackMat();
      nodeId = scene.createMeshNode({
        parentId,
        mesh,
        material: mat,
        pos: n.pos,
        rot: n.rot,
        scale: n.scale,
        visible: n.visible,
        castShadow: meshComp.castShadow !== false,
      });
    } else {
      nodeId = scene.createNode({
        parentId,
        pos: n.pos,
        rot: n.rot,
        scale: n.scale,
        visible: n.visible,
      });
    }

    if (!n.visible) {
      scene.setNodeVisible(nodeId, false, true);
    }
    idToNodeId.set(n.id, nodeId);
    nodeIdToId.set(nodeId, n.id);
  }

  // 阶段 4：装配跨节点引用组件（sockets / pointLight / particle / camera / physics）
  let physics = null;
  if (needsPhysics) {
    const [crashcat, { PhysicsSync }] = await Promise.all([
      import('../../../shared/thirdparty/crashcat.js'),
      import('./PhysicsSync.js'),
    ]);
    crashcat.registerAll();
    const worldSettings = crashcat.createWorldSettings();
    const bpMoving = crashcat.addBroadphaseLayer(worldSettings);
    const bpStatic = crashcat.addBroadphaseLayer(worldSettings);
    const objMoving = crashcat.addObjectLayer(worldSettings, bpMoving);
    const objStatic = crashcat.addObjectLayer(worldSettings, bpStatic);
    crashcat.enableCollision(worldSettings, objMoving, objStatic);
    crashcat.enableCollision(worldSettings, objMoving, objMoving);
    worldSettings.gravity = sceneDoc.physics?.gravity ?? scene.gravity;
    const world = crashcat.createWorld(worldSettings);
    const sync = new PhysicsSync(scene, world);
    physics = { crashcat, world, sync, objMoving, objStatic, bodies: new Map(), kccs: new Map() };
  }

  const netSyncNodes = [];

  for (const n of sortedNodes) {
    const nodeId = idToNodeId.get(n.id);
    const c = n.components;

    if (c.netSync) {
      netSyncNodes.push({ id: n.id, nodeId, config: c.netSync });
    }

    if (c.animation?.sockets && animInstances.has(n.id)) {
      const animInst = animInstances.get(n.id);
      for (const s of c.animation.sockets) {
        const targetNodeId = idToNodeId.get(s.targetNode);
        if (targetNodeId !== undefined) {
          animInst.attachSocket(s.bone, targetNodeId, {
            localPos: s.localPos || [0, 0, 0],
            localRot: s.localRot || [0, 0, 0, 1],
          });
        }
      }
    }

    if (c.pointLight) {
      scene.addPointLight({
        nodeId,
        localOffset: c.pointLight.localOffset ?? [0, 0, 0],
        color: c.pointLight.color ?? [1, 1, 1],
        intensity: c.pointLight.intensity ?? 10.0,
        radius: c.pointLight.radius ?? 8.0,
      });
    }

    if (c.particle) {
      const eff = typeof c.particle.effect === 'string' && options.particleEffects?.[c.particle.effect]
        ? options.particleEffects[c.particle.effect]
        : c.particle.effect;
      if (eff && typeof eff === 'object') {
        const targetNodeId = c.particle.targetNode ? (idToNodeId.get(c.particle.targetNode) ?? INVALID_ID) : INVALID_ID;
        await scene.createParticleEmitter({
          ...c.particle,
          effect: eff,
          nodeId,
          targetNodeId,
        });
      }
    }

    if (c.camera) {
      const cam = new Camera({
        name: n.name,
        fovY: ((c.camera.fovYDeg ?? 60) * Math.PI) / 180,
        near: c.camera.near ?? 0.1,
        far: c.camera.far ?? 200.0,
        eye: n.pos,
      });
      cameras.push({ id: n.id, camera: cam, isMain: Boolean(c.camera.isMain) });
    }

    if (c.nodeDebugDraw) {
      const dd = new NodeDebugDraw(gpu, scene, {
        nodeId,
        label: `NodeDebugDraw_${n.id}`,
        config: c.nodeDebugDraw,
      });
      await dd.init();
      debugDraws.set(n.id, dd);
    }

    if (physics && c.rigidBody) {
      const { crashcat, world, sync, objMoving, objStatic } = physics;
      const mtName = (c.rigidBody.motionType || 'static').toUpperCase();
      const mtEnum = /** @type {any} */ (crashcat.MotionType);
      const motionType = mtEnum[mtName] ?? mtEnum.STATIC;
      const layer = c.rigidBody.layer === 'moving' || mtName !== 'STATIC' ? objMoving : objStatic;
      const sh = c.rigidBody.shape || { type: 'box', autoScale: true };
      let shape;
      if (sh.type === 'sphere') {
        shape = crashcat.sphere.create({ radius: sh.radius ?? 0.5 });
      } else if (sh.type === 'capsule') {
        shape = crashcat.capsule.create({
          radius: sh.radius ?? 0.35,
          halfHeightOfCylinder: sh.halfHeightOfCylinder ?? 0.45,
        });
      } else {
        const he = sh.halfExtents || (sh.autoScale ? [n.scale[0] * 0.5, n.scale[1] * 0.5, n.scale[2] * 0.5] : [0.5, 0.5, 0.5]);
        shape = crashcat.box.create({ halfExtents: he });
      }
      const body = crashcat.rigidBody.create(world, {
        motionType,
        shape,
        objectLayer: layer,
        position: n.pos,
        quaternion: n.rot,
      });
      sync.bindBody(nodeId, body, { sync: c.rigidBody.sync ?? 'auto' });
      physics.bodies.set(n.id, body);
    }

    const ccCfg = c.characterController || c.kcc;
    if (physics && ccCfg) {
      const cc = new CharacterController({
        scene,
        nodeId,
        physics,
        config: ccCfg,
        spawnPos: n.pos,
        spawnRot: n.rot,
        anim: animInstances.get(n.id) ?? null,
        animSM: animSMs.get(n.id) ?? null,
        blackboard: blackboards.get(n.id) ?? null,
      });
      if (!characterControllers.size) scene.streamingPlayerNodeId = nodeId;
      characterControllers.set(n.id, cc);
      if (cc.character) {
        physics.kccs.set(n.id, cc.character);
      }
    }
  }

  const tEnd = performance.now();
  const profile = {
    totalMs: +(tEnd - t0).toFixed(1),
    preloadMs: +(tPreloadEnd - t0).toFixed(1),
    bakeMs: +(tTerrainStart - tBakeStart).toFixed(1),
    terrainMs: +(tNodesStart - tTerrainStart).toFixed(1),
    nodesMs: +(tEnd - tNodesStart).toFixed(1),
    models: modelPaths.size,
    materials: materialPaths.size,
    nodes: sortedNodes.length,
  };
  return {
    scene,
    sceneDoc,
    profile,
    sortedNodes,
    loadedModels,
    physics,
    cameras,
    animations: animInstances,
    animSMs,
    blackboards,
    renderSync,
    debugDraws,
    characterControllers,
    idToNodeId,
    nodeIdToId,
    netSyncNodes,
    getNodeId: (id) => idToNodeId.get(id) ?? INVALID_ID,
    getAnim: (id) => animInstances.get(id) ?? null,
    getAnimSM: (id) => animSMs.get(id) ?? null,
    getBlackboard: (id) => blackboards.get(id) ?? null,
    getDebugDraw: (id) => debugDraws.get(id) ?? null,
    getCharacterController: (id) => characterControllers.get(id) ?? null,
    updateDebugDraws(dt = 0, opts = {}) {
      for (const dd of debugDraws.values()) {
        dd.updateFromScene(dt, opts);
      }
    },
    dispose() {
      for (const cc of characterControllers.values()) cc.dispose();
      characterControllers.clear();
      for (const dd of debugDraws.values()) dd.dispose();
      debugDraws.clear();
      for (const bb of blackboards.values()) bb.dispose();
      blackboards.clear();
      renderSync.clear();
      for (const anim of animInstances.values()) {
        anim.dispose();
      }
      animInstances.clear();
      physics?.sync?.clear();
      scene.dispose();
    },
  };
}
