/**
 * GPU SceneNode 更新与 One-Pass Multi-Frustum Culling Compute 着色器（四层 BindGroup 统一契约）。
 */

import {
  EngineUniformSchema,
  SceneUniformSchema,
  SceneNodeSchema,
  NodePatchSchema,
  FrustumSchema,
} from '../../rhi/StructSchema.js';
import { COMMON_MATH_WGSL } from '../common/math.wgsl.js';

export function buildPatchNodesWGSL() {
  return /* wgsl */ `
${NodePatchSchema.wgsl}

${SceneNodeSchema.wgsl}

${COMMON_MATH_WGSL}

struct PatchParams {
    patchCount : u32,
    pad0 : u32,
    pad1 : u32,
    pad2 : u32,
};

@group(0) @binding(0) var<uniform> uPatch : PatchParams;
@group(0) @binding(1) var<storage, read> patches : array<NodePatch>;
@group(0) @binding(2) var<storage, read_write> nodes : array<SceneNode>;

@compute @workgroup_size(64)
fn cs_patch(@builtin(global_invocation_id) gid : vec3u) {
    let idx = gid.x;
    if (idx >= uPatch.patchCount) {
        return;
    }

    let p = patches[idx];
    let id = p.nodeId;
    nodes[id].localPos = p.localPos;
    nodes[id].parentIndex = p.parentIndex;
    nodes[id].localRot = p.localRot;
    nodes[id].localScale = p.localScale;
    nodes[id].localBounds = p.localBounds;
    nodes[id].flags = p.flags | NODE_FLAG_LOCAL_DIRTY;
    nodes[id].meshId = p.meshId;
    nodes[id].materialId = p.materialId;
    nodes[id].bucketId = p.bucketId;
    nodes[id].skinOffset = p.skinOffset;
    nodes[id].animFlags = p.animFlags;
    nodes[id].custom0 = p.custom0;
    nodes[id].custom1 = p.custom1;
}
`;
}

export function buildTransformUpdateWGSL() {
  return /* wgsl */ `
${EngineUniformSchema.wgsl}

${SceneUniformSchema.wgsl}

${SceneNodeSchema.wgsl}

${COMMON_MATH_WGSL}

struct LevelDispatchUniform {
    pageOffset : u32,
    pageCount  : u32,
    level      : u32,
    pad0       : u32,
};

// Tier 0: 全引擎全局 Uniform
@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;

// Tier 1: 当前 Scene 读写绑定
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read_write> nodes : array<SceneNode>;

// Tier 2: 层级页表调度
@group(2) @binding(0) var<uniform> uLevel : LevelDispatchUniform;
@group(2) @binding(1) var<storage, read> levelPageIds : array<u32>;
@group(2) @binding(2) var<storage, read> pageNodeIds : array<u32>;

@compute @workgroup_size(64)
fn cs_transform(
    @builtin(workgroup_id) wid : vec3u,
    @builtin(local_invocation_id) lid : vec3u
) {
    if (wid.x >= uLevel.pageCount) {
        return;
    }

    let pageId = levelPageIds[uLevel.pageOffset + wid.x];
    let nodeId = pageNodeIds[pageId * 64u + lid.x];
    if (nodeId == ENGINE_INVALID_ID) {
        return;
    }

    let node = nodes[nodeId];
    if ((node.flags & NODE_FLAG_ACTIVE) == 0u) {
        return;
    }

    let selfDirty = (node.flags & NODE_FLAG_LOCAL_DIRTY) != 0u;
    let hasParent = (node.parentIndex != ENGINE_INVALID_ID);
    var parentUpdated = false;
    if (hasParent) {
        parentUpdated = (nodes[node.parentIndex].lastUpdatedFrame == uEngine.frameId);
    }

    if (!selfDirty && !parentUpdated) {
        return;
    }

    let localMat = engine_composeTRS(node.localPos, node.localRot, node.localScale);
    var worldMat = localMat;
    if (hasParent) {
        worldMat = nodes[node.parentIndex].worldMatrix * localMat;
    }

    nodes[nodeId].worldMatrix = worldMat;
    nodes[nodeId].flags = node.flags & (~NODE_FLAG_LOCAL_DIRTY);
    nodes[nodeId].lastUpdatedFrame = uEngine.frameId;
}
`;
}

export function buildResetIndirectWGSL() {
  return /* wgsl */ `
struct IndirectDrawArgs {
    indexCount    : u32,
    instanceCount : atomic<u32>,
    firstIndex    : u32,
    baseVertex    : i32,
    firstInstance : u32,
};

struct ResetParams {
    totalArgs : u32,
    pad0 : u32,
    pad1 : u32,
    pad2 : u32,
};

@group(0) @binding(0) var<uniform> uReset : ResetParams;
@group(0) @binding(1) var<storage, read_write> indirectArgs : array<IndirectDrawArgs>;

@compute @workgroup_size(64)
fn cs_reset_indirect(@builtin(global_invocation_id) gid : vec3u) {
    let idx = gid.x;
    if (idx >= uReset.totalArgs) {
        return;
    }
    atomicStore(&indirectArgs[idx].instanceCount, 0u);
}
`;
}

export function buildCullingWGSL() {
  return /* wgsl */ `
${EngineUniformSchema.wgsl}

${SceneUniformSchema.wgsl}

${SceneNodeSchema.wgsl}

${FrustumSchema.wgsl}

${COMMON_MATH_WGSL}

struct IndirectDrawArgs {
    indexCount    : u32,
    instanceCount : atomic<u32>,
    firstIndex    : u32,
    baseVertex    : i32,
    firstInstance : u32,
};

struct CullingParams {
    totalInstancesPerView : u32,
    activePageCount       : u32,
    shadowViewMask        : u32,
    pad1                  : u32,
};

// Tier 0: 全引擎全局 Uniform
@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;

// Tier 1: 当前 Scene 只读共享绑定
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read> nodes : array<SceneNode>;

// Tier 2: Culling 输入视锥与输出列表（Storage Buffer 共 1 + 7 = 8 个，符合默认配额）
@group(2) @binding(0) var<uniform> uCull : CullingParams;
@group(2) @binding(1) var<storage, read> activePageIds : array<u32>;
@group(2) @binding(2) var<storage, read> pageNodeIds : array<u32>;
@group(2) @binding(3) var<storage, read> frustums : array<Frustum>;
@group(2) @binding(4) var<storage, read> bucketBaseOffsets : array<u32>;
@group(2) @binding(5) var<storage, read_write> indirectArgs : array<IndirectDrawArgs>;
@group(2) @binding(6) var<storage, read_write> visibleInstanceIds : array<u32>;
@group(2) @binding(7) var<storage, read_write> nodeVisibility : array<u32>;

fn engine_testPlane(plane : vec4f, center : vec3f, radius : f32) -> bool {
    return (dot(plane.xyz, center) + plane.w) >= -radius;
}

fn engine_intersectsFrustum(f : Frustum, center : vec3f, radius : f32) -> bool {
    return engine_testPlane(f.p0, center, radius)
        && engine_testPlane(f.p1, center, radius)
        && engine_testPlane(f.p2, center, radius)
        && engine_testPlane(f.p3, center, radius)
        && engine_testPlane(f.p4, center, radius)
        && engine_testPlane(f.p5, center, radius);
}

@compute @workgroup_size(64)
fn cs_cull(
    @builtin(workgroup_id) wid : vec3u,
    @builtin(local_invocation_id) lid : vec3u
) {
    if (wid.x >= uCull.activePageCount) {
        return;
    }

    let pageId = activePageIds[wid.x];
    let nodeId = pageNodeIds[pageId * 64u + lid.x];
    if (nodeId == ENGINE_INVALID_ID) {
        return;
    }

    let node = nodes[nodeId];
    if ((node.flags & NODE_FLAG_ACTIVE) == 0u || node.bucketId == ENGINE_INVALID_ID) {
        nodeVisibility[nodeId] = 0u;
        return;
    }

    let worldCenter = (node.worldMatrix * vec4f(node.localBounds.xyz, 1.0)).xyz;
    let sx = length(node.worldMatrix[0].xyz);
    let sy = length(node.worldMatrix[1].xyz);
    let sz = length(node.worldMatrix[2].xyz);
    let worldRadius = node.localBounds.w * max(sx, max(sy, sz));

    let canMain = (node.flags & NODE_FLAG_VISIBLE) != 0u;
    let canShadow = (node.flags & NODE_FLAG_CAST_SHADOW) != 0u;

    var visMask : u32 = 0u;
    let viewCount = min(uScene.viewCount, 32u);
    for (var i : u32 = 0u; i < viewCount; i++) {
        let isShadowView = (uCull.shadowViewMask & (1u << i)) != 0u;
        if (!isShadowView && !canMain) { continue; }
        if (isShadowView && !canShadow) { continue; }
        if (engine_intersectsFrustum(frustums[i], worldCenter, worldRadius)) {
            visMask |= (1u << i);
        }
    }

    nodeVisibility[nodeId] = visMask;

    // 高 16 位编码该 SceneNode 对应的连续 SubMesh DrawBucket 数量（0 或 1 均为单 SubMesh）
    let subCount = max(1u, node.flags >> 16u);
    var mask = visMask;
    while (mask != 0u) {
        let viewId = countTrailingZeros(mask);
        mask &= (mask - 1u);

        for (var s : u32 = 0u; s < subCount; s++) {
            let bId = node.bucketId + s;
            let argIdx = viewId * uScene.bucketCount + bId;
            let localSlot = atomicAdd(&indirectArgs[argIdx].instanceCount, 1u);
            let globalSlot = viewId * uCull.totalInstancesPerView
                           + bucketBaseOffsets[bId]
                           + localSlot;
            visibleInstanceIds[globalSlot] = nodeId;
        }
    }
}
`;
}
