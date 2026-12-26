/**
 * terrain_cull.wgsl.js：地形多视锥精确 AABB 剔除 Compute Shader。
 *
 * 搭车现有 `ResetIndirectPass` 与 `MultiFrustumCullingPass`（同 Compute Pass 内追加 dispatch），
 * 复用 `uEngine`、`uScene` 与 `frustums[]`，零侵入 `SceneNode` / `DrawBucket` / `PVS`。
 */

import {
  EngineUniformSchema,
  SceneUniformSchema,
  FrustumSchema,
} from '../../rhi/StructSchema.js';

export const TERRAIN_PATCH_STRUCT_WGSL = /* wgsl */ `
struct TerrainPatch {
    aabbMin : vec4f, // (minX, minY, minZ, size)
    aabbMax : vec4f, // (maxX, maxY, maxZ, lod)
    hghtUv  : vec4f, // (scale, offX, offZ, 0)
    mateUv  : vec4f, // (scale, offX, offZ, 0)
    bakeUv  : vec4f, // (scale, offX, offZ, 0)
    slots   : vec4u, // (hghtSlot, mateSlot, aoSlot | (giSlot << 16), hiatusMask | (castShadow << 8))
};
`;

export function buildResetTerrainIndirectWGSL() {
  return /* wgsl */ `
struct IndirectDrawArgs {
    indexCount    : u32,
    instanceCount : atomic<u32>,
    firstIndex    : u32,
    baseVertex    : i32,
    firstInstance : u32,
};

struct TerrainResetParams {
    viewCount : u32,
    pad0      : u32,
    pad1      : u32,
    pad2      : u32,
};

@group(0) @binding(0) var<uniform> uReset : TerrainResetParams;
@group(0) @binding(1) var<storage, read_write> terrainIndirectArgs : array<IndirectDrawArgs>;

@compute @workgroup_size(64)
fn cs_reset_terrain_indirect(@builtin(global_invocation_id) gid : vec3u) {
    let idx = gid.x;
    if (idx >= uReset.viewCount) {
        return;
    }
    atomicStore(&terrainIndirectArgs[idx].instanceCount, 0u);
}
`;
}

export function buildTerrainCullingWGSL() {
  return /* wgsl */ `
${EngineUniformSchema.wgsl}

${SceneUniformSchema.wgsl}

${FrustumSchema.wgsl}

${TERRAIN_PATCH_STRUCT_WGSL}

struct IndirectDrawArgs {
    indexCount    : u32,
    instanceCount : atomic<u32>,
    firstIndex    : u32,
    baseVertex    : i32,
    firstInstance : u32,
};

struct TerrainCullParams {
    activePatchCount  : u32,
    viewCount         : u32,
    shadowViewMask    : u32,
    maxPatchesPerView : u32,
};

@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;

@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<uniform> uCull : TerrainCullParams;
@group(1) @binding(2) var<storage, read> frustums : array<Frustum>;
@group(1) @binding(3) var<storage, read> patches : array<TerrainPatch>;
@group(1) @binding(4) var<storage, read_write> indirectArgs : array<IndirectDrawArgs>;
@group(1) @binding(5) var<storage, read_write> visibleTerrainIds : array<u32>;

fn terrain_testPlaneAABB(plane : vec4f, bmin : vec3f, bmax : vec3f) -> bool {
    let p = vec3f(
        select(bmin.x, bmax.x, plane.x >= 0.0),
        select(bmin.y, bmax.y, plane.y >= 0.0),
        select(bmin.z, bmax.z, plane.z >= 0.0)
    );
    return (dot(plane.xyz, p) + plane.w) >= 0.0;
}

fn terrain_intersectsFrustumAABB(f : Frustum, bmin : vec3f, bmax : vec3f) -> bool {
    return terrain_testPlaneAABB(f.p0, bmin, bmax)
        && terrain_testPlaneAABB(f.p1, bmin, bmax)
        && terrain_testPlaneAABB(f.p2, bmin, bmax)
        && terrain_testPlaneAABB(f.p3, bmin, bmax)
        && terrain_testPlaneAABB(f.p4, bmin, bmax)
        && terrain_testPlaneAABB(f.p5, bmin, bmax);
}

@compute @workgroup_size(64)
fn cs_cull_terrain(@builtin(global_invocation_id) gid : vec3u) {
    let patchIdx = gid.x;
    if (patchIdx >= uCull.activePatchCount) {
        return;
    }

    let tp = patches[patchIdx];
    let bmin = tp.aabbMin.xyz;
    let bmax = tp.aabbMax.xyz;
    let castShadow = ((tp.slots.w >> 8u) & 1u) != 0u;
    let viewCount = min(uCull.viewCount, 32u);

    for (var v : u32 = 0u; v < viewCount; v++) {
        let isShadow = (uCull.shadowViewMask & (1u << v)) != 0u;
        if (isShadow && !castShadow) {
            continue;
        }
        if (terrain_intersectsFrustumAABB(frustums[v], bmin, bmax)) {
            let localSlot = atomicAdd(&indirectArgs[v].instanceCount, 1u);
            if (localSlot < uCull.maxPatchesPerView) {
                visibleTerrainIds[v * uCull.maxPatchesPerView + localSlot] = patchIdx;
            }
        }
    }
}
`;
}
