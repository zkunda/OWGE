/**
 * terrain_surface.wgsl.js：四叉树地形 G-Buffer 与 Shadow 渲染着色器。
 *
 * BindGroup 约定：
 * - @group(0): Engine Tier        (uEngine)
 * - @group(1): Terrain View Tier  (uScene, uView[dyn], visibleTerrainIds[], uTerrainDraw[dyn])
 * - @group(2): Terrain Data Tier  (uTerrainParams, terrainPatches[], terrainMaterials[],
 *                                  heightPool, materialPool, aoPool, giPool, terrainSampler)
 * - @group(3): Scene Bake Tier    (直接复用 scene.getBakeGroup3(0)，读取 90 层 terrainAlbArray / terrainCmbArray)
 */

import {
  EngineUniformSchema,
  SceneUniformSchema,
  ViewUniformSchema,
  BakeEnvUniformSchema,
} from '../../rhi/StructSchema.js';
import { COMMON_MATH_WGSL } from '../common/math.wgsl.js';
import { TERRAIN_PATCH_STRUCT_WGSL } from '../compute/terrain_cull.wgsl.js';

export function buildTerrainSurfaceWGSL(passMode = 'gbuffer') {
  const isGBuffer = passMode === 'gbuffer';

  const fsBlock = isGBuffer
    ? /* wgsl */ `
struct GBufferOut {
    @location(0) rt0_albedoAO  : vec4f,
    @location(1) rt1_octNormal : vec2f,
    @location(2) rt2_pbrFlags  : vec4f,
    @location(3) rt3_emissive  : vec4f,
};

fn terrain_reconstructNormal(rg : vec2f) -> vec3f {
    let xy = rg * 2.0 - 1.0;
    let z = sqrt(max(1.0 - dot(xy, xy), 0.0));
    return vec3f(xy, z);
}

fn terrain_evalGeomericsChannel(l0 : f32, l1 : vec3f, nWorld : vec3f) -> f32 {
    let r0 = l0 * 0.2820948;
    let l1Len = max(length(l1), 1e-5);
    let r1 = l1Len * 0.1628680;
    let q = clamp(dot(nWorld, l1 / l1Len) * 0.5 + 0.5, 0.0, 1.0);
    let p = 1.0 + 2.0 * clamp(r1 / max(r0, 1e-5), 0.0, 1.0);
    let a = clamp((r0 - r1) / max(r0 + r1, 1e-5), 0.0, 1.0);
    return mix(2.0 * (r0 + r1) * pow(q, p), r0, a);
}

fn terrain_evalMonoSH(bakeTexUv : vec2f, giBase : i32, nWorld : vec3f) -> vec3f {
    let y00 : f32 = 0.2820948;
    // Terrain bake_gi (bc6h-rgb-float, 6 slices interleaved):
    //   0: localL0, 1: localDir (.brg -> XYZ, signed)
    //   2: skyVis (.r), 3: skyDir (.brg -> XYZ, signed)
    //   4: bounceRaw, 5: bounceDir (.brg -> XYZ, signed)
    let localL0 = max(textureSampleLevel(giPool, terrainSampler, bakeTexUv, giBase + 0, 0.0).rgb, vec3f(0.0)) * uBakeEnv.bakeLightScale;
    let localDir = textureSampleLevel(giPool, terrainSampler, bakeTexUv, giBase + 1, 0.0).brg;

    let skyVis = max(textureSampleLevel(giPool, terrainSampler, bakeTexUv, giBase + 2, 0.0).r, 0.0);
    let skyDir = textureSampleLevel(giPool, terrainSampler, bakeTexUv, giBase + 3, 0.0).brg;

    let bounceRaw = max(textureSampleLevel(giPool, terrainSampler, bakeTexUv, giBase + 4, 0.0).rgb, vec3f(0.0));
    let bounceDir = textureSampleLevel(giPool, terrainSampler, bakeTexUv, giBase + 5, 0.0).brg;

    let skyScale = uBakeEnv.envScale * y00;
    let skyV1 = skyDir * skyVis;
    let skyL0 = (skyVis * uBakeEnv.skyShL0
               + skyV1.x * uBakeEnv.skyShL1x
               + skyV1.y * uBakeEnv.skyShL1y
               + skyV1.z * uBakeEnv.skyShL1z) * skyScale;
    let skyL1x = (skyV1.x * uBakeEnv.skyShL0 + skyVis * uBakeEnv.skyShL1x) * skyScale;
    let skyL1y = (skyV1.y * uBakeEnv.skyShL0 + skyVis * uBakeEnv.skyShL1y) * skyScale;
    let skyL1z = (skyV1.z * uBakeEnv.skyShL0 + skyVis * uBakeEnv.skyShL1z) * skyScale;

    let bounceTint = (uBakeEnv.sunColor * uBakeEnv.dirBounceScale
                    + uBakeEnv.skyShL0 * (y00 * uBakeEnv.skyBounceScale)) * uBakeEnv.envScale;
    let bounceL0 = bounceRaw * bounceTint;

    let L0  = localL0 + skyL0 + bounceL0;
    let L1x = localL0 * localDir.x + skyL1x + bounceL0 * bounceDir.x;
    let L1y = localL0 * localDir.y + skyL1y + bounceL0 * bounceDir.y;
    let L1z = localL0 * localDir.z + skyL1z + bounceL0 * bounceDir.z;

    let irr = vec3f(
        terrain_evalGeomericsChannel(L0.r, vec3f(L1x.r, L1y.r, L1z.r), nWorld),
        terrain_evalGeomericsChannel(L0.g, vec3f(L1x.g, L1y.g, L1z.g), nWorld),
        terrain_evalGeomericsChannel(L0.b, vec3f(L1x.b, L1y.b, L1z.b), nWorld)
    );
    return max(irr, vec3f(0.0));
}

@fragment
fn fs_terrain_gbuffer(in : TerrainVertexOut) -> GBufferOut {
    let tp = terrainPatches[in.patchIdx];
    let texDim = i32(uTerrain.scaleInfo.y);
    let margin = uTerrain.scaleInfo.z;
    let activeTexels = uTerrain.scaleInfo.w;
    let validRatio = uTerrain.gridInfo.yz;

    // 1. 采样 materialPool (rgba8uint): layer 2s = 4 材质 ID, layer 2s+1 = 4 权重
    let mUv = clamp(in.localUv * tp.mateUv.x + tp.mateUv.yz, vec2f(0.0), vec2f(1.0));
    let mCoord = clamp(vec2i(floor(vec2f(margin) + mUv * activeTexels + 0.5)), vec2i(0), vec2i(texDim - 1));
    let mLayer = i32(tp.slots.y * 2u);
    let ids = textureLoad(materialPool, mCoord, mLayer, 0);
    let rawW = textureLoad(materialPool, mCoord, mLayer + 1, 0);

    var w4 = vec4f(rawW) / 255.0;
    let wSum = w4.x + w4.y + w4.z + w4.w;
    if (wSum > 1e-4) {
        w4 /= wSum;
    } else {
        w4 = vec4f(1.0, 0.0, 0.0, 0.0);
    }

    let idArr = array<u32, 4>(ids.x, ids.y, ids.z, ids.w);
    let wArr = array<f32, 4>(w4.x, w4.y, w4.z, w4.w);

    let dPosDx = dpdx(in.worldPos.xz);
    let dPosDy = dpdy(in.worldPos.xz);

    var albedo = vec3f(0.0);
    var rough = 0.0;
    var tanN = vec3f(0.0);
    var totalW = 0.0;

    for (var i : u32 = 0u; i < 4u; i++) {
        let w = wArr[i];
        let matId = idArr[i];
        if (w <= 0.002 || matId >= 90u) {
            continue;
        }
        let uvScale = terrainMaterials[matId].xy;
        let worldUv = in.worldPos.xz * uvScale;
        let arrUv = fract(worldUv) * validRatio;
        let gradX = dPosDx * uvScale * validRatio;
        let gradY = dPosDy * uvScale * validRatio;

        let alb = textureSampleGrad(terrainAlbArray, bakeSampler, arrUv, i32(matId), gradX, gradY).rgb;
        let cmb = textureSampleGrad(terrainCmbArray, bakeSampler, arrUv, i32(matId), gradX, gradY);

        albedo += alb * w;
        rough += cmb.b * w;
        tanN += terrain_reconstructNormal(cmb.rg) * w;
        totalW += w;
    }

    if (totalW > 1e-4) {
        let invW = 1.0 / totalW;
        albedo *= invW;
        rough *= invW;
        tanN = normalize(tanN);
    } else {
        albedo = vec3f(0.28, 0.36, 0.22);
        rough = 0.85;
        tanN = vec3f(0.0, 0.0, 1.0);
    }

    // 将切线空间法线映射到地形几何法线坐标系 (T 沿 +X, B 沿 +Z, N 为几何法线)
    let N = normalize(in.worldNormal);
    let T = normalize(vec3f(1.0, 0.0, 0.0) - N * N.x);
    let B = normalize(cross(N, T));
    let normalWS = normalize(T * tanN.x + B * tanN.y + N * tanN.z);

    var ao = 1.0;
    var emissive = vec3f(0.0);

    if (uTerrain.gridInfo.w > 0.5 && uBakeEnv.bakeGiRate > 0.0) {
        let aoSlot = tp.slots.z & 0xFFFFu;
        let giSlot = (tp.slots.z >> 16u) & 0xFFFFu;
        let bUv = clamp(in.localUv * tp.bakeUv.x + tp.bakeUv.yz, vec2f(0.0), vec2f(1.0));
        let bakeTexUv = (vec2f(margin) + bUv * activeTexels) / uTerrain.scaleInfo.y;

        if (aoSlot < 0xFFFFu) {
            let aoShadow = textureSampleLevel(aoPool, terrainSampler, bakeTexUv, i32(aoSlot), 0.0).rg;
            let bakeAo = mix(1.0, aoShadow.r, uBakeEnv.bakeAoRate);
            ao = clamp(ao * bakeAo, 0.0, 1.0);
        }
        if (giSlot < 0xFFFFu) {
            let giIrr = terrain_evalMonoSH(bakeTexUv, i32(giSlot * 6u), normalWS);
            let blendedIrr = mix(uBakeEnv.ambientFallback * ao, giIrr, uBakeEnv.bakeGiRate);
            emissive += albedo * blendedIrr;
        }
    }

    var out : GBufferOut;
    out.rt0_albedoAO = vec4f(albedo, ao);
    out.rt1_octNormal = engine_encodeOct(normalWS);
    out.rt2_pbrFlags = vec4f(0.0, clamp(rough, 0.04, 1.0), 0.0, 0.0);
    out.rt3_emissive = vec4f(emissive, 1.0);
    return out;
}
`
    : /* wgsl */ `
@fragment
fn fs_terrain_shadow(in : TerrainVertexOut) {
    // 深度专用 Pass（Reversed-Z）
}
`;

  return /* wgsl */ `
${EngineUniformSchema.wgsl}

${SceneUniformSchema.wgsl}

${ViewUniformSchema.wgsl}

${BakeEnvUniformSchema.wgsl}

${COMMON_MATH_WGSL}

${TERRAIN_PATCH_STRUCT_WGSL}

struct TerrainDrawUniform {
    viewBaseOffset : u32,
    pad0           : u32,
    pad1           : u32,
    pad2           : u32,
};

struct TerrainParams {
    scaleInfo : vec4f, // (heightScale, texDim, margin, activeTexels)
    gridInfo  : vec4f, // (gridSegments, validUvRatioX, validUvRatioY, enableBakeLighting)
};

// Tier 0: Engine
@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;

// Tier 1: Terrain View & Visible Patch List
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<uniform> uView : ViewUniforms;
@group(1) @binding(2) var<storage, read> visibleTerrainIds : array<u32>;
@group(1) @binding(3) var<uniform> uTerrainDraw : TerrainDrawUniform;

// Tier 2: Terrain Chunk Pools & Patch Table
@group(2) @binding(0) var<uniform> uTerrain : TerrainParams;
@group(2) @binding(1) var<storage, read> terrainPatches : array<TerrainPatch>;
@group(2) @binding(2) var<storage, read> terrainMaterials : array<vec4f>;
@group(2) @binding(3) var heightPool : texture_2d_array<u32>;
@group(2) @binding(4) var materialPool : texture_2d_array<u32>;
@group(2) @binding(5) var aoPool : texture_2d_array<f32>;
@group(2) @binding(6) var giPool : texture_2d_array<f32>;
@group(2) @binding(7) var terrainSampler : sampler;

// Tier 3: 复用 SceneBakeGroup3（90 层 MaterialAlb / MaterialCmb + BakeEnv）
@group(3) @binding(0) var<uniform> uBakeEnv : BakeEnvUniforms;
@group(3) @binding(1) var<storage, read> instanceBakeST : array<vec4f>;
@group(3) @binding(2) var bakeAoShadowTex : texture_2d<f32>;
@group(3) @binding(3) var bakeShUf3Tex    : texture_2d_array<f32>;
@group(3) @binding(4) var bakeShUn3Tex    : texture_2d_array<f32>;
@group(3) @binding(5) var bakeSampler     : sampler;
@group(3) @binding(6) var terrainAlbArray : texture_2d_array<f32>;
@group(3) @binding(7) var terrainCmbArray : texture_2d_array<f32>;

struct TerrainVertexOut {
    @builtin(position) clipPos : vec4f,
    @location(0) worldPos      : vec3f,
    @location(1) worldNormal   : vec3f,
    @location(2) localUv       : vec2f,
    @location(3) @interpolate(flat) patchIdx : u32,
};

fn sampleHeightBilinear(hUv : vec2f, hSlot : i32) -> f32 {
    let heightScale = uTerrain.scaleInfo.x;
    let texDim = i32(uTerrain.scaleInfo.y);
    let margin = uTerrain.scaleInfo.z;
    let activeTexels = uTerrain.scaleInfo.w;

    let fCoord = vec2f(margin) + hUv * activeTexels;
    let c0 = clamp(vec2i(floor(fCoord)), vec2i(0), vec2i(texDim - 1));
    let c1 = clamp(c0 + vec2i(1, 1), vec2i(0), vec2i(texDim - 1));
    let frac = clamp(fCoord - vec2f(c0), vec2f(0.0), vec2f(1.0));

    let h00 = f32(textureLoad(heightPool, vec2i(c0.x, c0.y), hSlot, 0).r);
    let h10 = f32(textureLoad(heightPool, vec2i(c1.x, c0.y), hSlot, 0).r);
    let h01 = f32(textureLoad(heightPool, vec2i(c0.x, c1.y), hSlot, 0).r);
    let h11 = f32(textureLoad(heightPool, vec2i(c1.x, c1.y), hSlot, 0).r);

    let hx0 = mix(h00, h10, frac.x);
    let hx1 = mix(h01, h11, frac.x);
    return mix(hx0, hx1, frac.y) * (heightScale / 65535.0);
}

@vertex
fn vs_terrain(
    @location(0) gridCoord : vec2f,
    @builtin(instance_index) instIdx : u32
) -> TerrainVertexOut {
    let patchIdx = visibleTerrainIds[uTerrainDraw.viewBaseOffset + instIdx];
    let tp = terrainPatches[patchIdx];

    let segs = uTerrain.gridInfo.x;
    let hiatus = tp.slots.w & 0xFu;

    // T-Junction 防裂缝：若某条邻边是更粗 LOD，将该边上的奇数顶点对齐到偶数顶点
    var g = gridCoord;
    let gx = u32(round(g.x));
    let gz = u32(round(g.y));
    let maxSeg = u32(round(segs));

    if ((hiatus & 1u) != 0u && gx == 0u && (gz & 1u) != 0u) { g.y -= 1.0; }
    if ((hiatus & 2u) != 0u && gx == maxSeg && (gz & 1u) != 0u) { g.y -= 1.0; }
    if ((hiatus & 4u) != 0u && gz == 0u && (gx & 1u) != 0u) { g.x -= 1.0; }
    if ((hiatus & 8u) != 0u && gz == maxSeg && (gx & 1u) != 0u) { g.x -= 1.0; }

    let localUv = g / segs;
    let worldX = tp.aabbMin.x + localUv.x * tp.aabbMin.w;
    let worldZ = tp.aabbMin.z + localUv.y * tp.aabbMin.w;

    let hSlot = i32(tp.slots.x);
    let hUv = localUv * tp.hghtUv.x + tp.hghtUv.yz;
    let worldY = sampleHeightBilinear(hUv, hSlot);

    // 中心差分计算几何法线（步长 1 个高度纹素）
    let du = 1.0 / uTerrain.scaleInfo.w;
    let stepWorld = (tp.aabbMin.w / max(tp.hghtUv.x, 1e-4)) * du;
    let hL = sampleHeightBilinear(hUv - vec2f(du, 0.0), hSlot);
    let hR = sampleHeightBilinear(hUv + vec2f(du, 0.0), hSlot);
    let hD = sampleHeightBilinear(hUv - vec2f(0.0, du), hSlot);
    let hU = sampleHeightBilinear(hUv + vec2f(0.0, du), hSlot);
    let worldNormal = normalize(vec3f(hL - hR, 2.0 * stepWorld, hD - hU));

    let worldPos = vec3f(worldX, worldY, worldZ);

    var out : TerrainVertexOut;
    out.clipPos = uView.viewProj * vec4f(worldPos, 1.0);
    out.worldPos = worldPos;
    out.worldNormal = worldNormal;
    out.localUv = localUv;
    out.patchIdx = patchIdx;
    return out;
}

${fsBlock}
`;
}
