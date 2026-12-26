/**
 * ShaderAssembler：结构化 WGSL 拼接器与 Hook 框架。
 *
 * 四层 BindGroup 契约（禁止用户在 Hook 内自行声明 @group/@binding）：
 * - @group(0): Engine Tier         (uEngine)
 * - @group(1): Scene + View Tier   (uScene, nodes[], boneMatrices[], uView, visibleInstanceIds[], uDrawOffset)
 * - @group(2): Material Tier       (uMaterial, 6 textures, matSampler)
 * - @group(3): Reserved Tier       (预留给 IBL / SSAO / 全局特效)
 */

import {
  EngineUniformSchema,
  SceneUniformSchema,
  ViewUniformSchema,
  SceneNodeSchema,
  MaterialDataSchema,
  BakeEnvUniformSchema,
  ParticleSchema,
  EmitterUniformSchema,
} from '../rhi/StructSchema.js';
import { COMMON_MATH_WGSL } from '../shaders/common/math.wgsl.js';
import { PARTICLE_DISPATCH_STRUCTS_WGSL, PARTICLE_COMMON_WGSL, PARTICLE_PREPARE_WGSL_BODY } from '../shaders/common/particle.wgsl.js';

const FORBIDDEN_HOOK_PATTERNS = [
  { regex: /@vertex\b/, message: 'User hook must not declare @vertex' },
  { regex: /@fragment\b/, message: 'User hook must not declare @fragment' },
  { regex: /@compute\b/, message: 'User hook must not declare @compute' },
  { regex: /@group\s*\(/, message: 'User hook must not declare @group' },
  { regex: /@binding\s*\(/, message: 'User hook must not declare @binding' },
  { regex: /\bvar\s*<\s*(storage|uniform)\b/, message: 'User hook must not declare storage/uniform variables' },
  { regex: /\bfn\s+(vs_main|fs_main|fs_shadow)\b/, message: 'User hook must not redefine engine entry points' },
  { regex: /\bfn\s+engine_/, message: 'User hook must not use reserved engine_ function prefix' },
];

const SURFACE_FIXED_STRUCTS_WGSL = /* wgsl */ `
struct DrawOffsetUniform {
    firstInstance : u32,
    pad0 : u32,
    pad1 : u32,
    pad2 : u32,
};

struct BaseVertexInput {
    @location(0) position : vec3f,
    @location(1) normal   : vec3f,
    @location(2) uv       : vec2f,
    @location(3) tangent  : vec4f,
};

struct SkinnedVertexInput {
    @location(0) position : vec3f,
    @location(1) normal   : vec3f,
    @location(2) uv       : vec2f,
    @location(3) tangent  : vec4f,
    @location(4) joints   : vec4u,
    @location(5) weights  : vec4f,
};

struct ExtVertexInput {
    @location(6) uv1    : vec2f,
    @location(7) uvBake : vec2f,
    @location(8) color0 : vec4f,
    @location(9) color1 : vec4f,
};

struct VertexInput {
    position : vec3f,
    normal   : vec3f,
    uv       : vec2f,
    tangent  : vec4f,
    uv1      : vec2f,
    uvBake   : vec2f,
    color0   : vec4f,
    color1   : vec4f,
};

struct VertexSurface {
    localPos     : vec3f,
    localNormal  : vec3f,
    localTangent : vec3f,
    uv           : vec2f,
    uv1          : vec2f,
    uvBake       : vec2f,
    color0       : vec4f,
    color1       : vec4f,
    worldOffset  : vec3f,
};

struct VertexOut {
    @builtin(position) clipPos : vec4f,
    @location(0) worldPos      : vec3f,
    @location(1) worldNormal   : vec3f,
    @location(2) worldTangent  : vec4f,
    @location(3) uv            : vec2f,
    @location(4) @interpolate(flat) nodeId : u32,
    @location(5) uv1           : vec2f,
    @location(6) uvBake        : vec2f,
    @location(7) color0        : vec4f,
    @location(8) color1        : vec4f,
};

struct SurfaceOutput {
    albedo         : vec3f,
    alpha          : f32,
    normalWS       : vec3f,
    metallic       : f32,
    roughness      : f32,
    ao             : f32,
    emissive       : vec3f,
    shadingModelId : u32,
    flags          : u32,
};

struct GBufferOut {
    @location(0) rt0_albedoAO  : vec4f,
    @location(1) rt1_octNormal : vec2f,
    @location(2) rt2_pbrFlags  : vec4f,
    @location(3) rt3_emissive  : vec4f,
};
`;

const SURFACE_FIXED_BINDINGS_WGSL = /* wgsl */ `
// Tier 0: 全引擎全局共享
@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;

// Tier 1: Scene + ViewDraw 合并槽位（节点/骨骼矩阵 + 当前视角与 Indirect 实例寻址）
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read> nodes : array<SceneNode>;
@group(1) @binding(2) var<storage, read> boneMatrices : array<mat4x4f>;
@group(1) @binding(3) var<uniform> uView : ViewUniforms;
@group(1) @binding(4) var<storage, read> visibleInstanceIds : array<u32>;
@group(1) @binding(5) var<uniform> uDrawOffset : DrawOffsetUniform;

// Tier 2: 当前材质参数与 8 槽贴图（0:UBO, 1..6:基础6槽, 7:sampler, 8..9:custom2/custom3）
@group(2) @binding(0) var<uniform> uMaterial : MaterialData;
@group(2) @binding(1) var albedoTex    : texture_2d<f32>;
@group(2) @binding(2) var normalTex    : texture_2d<f32>;
@group(2) @binding(3) var mrTex        : texture_2d<f32>;
@group(2) @binding(4) var emissiveTex  : texture_2d<f32>;
@group(2) @binding(5) var customTex0   : texture_2d<f32>;
@group(2) @binding(6) var customTex1   : texture_2d<f32>;
@group(2) @binding(7) var matSampler   : sampler;
@group(2) @binding(8) var customTex2   : texture_2d<f32>;
@group(2) @binding(9) var customTex3   : texture_2d<f32>;

// Tier 3: Geometry Pass 场景烘焙图集与地形纹理数组（按需读取，无烘焙时绑全局默认哑对象）
@group(3) @binding(0) var<uniform> uBakeEnv : BakeEnvUniforms;
@group(3) @binding(1) var<storage, read> instanceBakeST : array<vec4f>;
@group(3) @binding(2) var bakeAoShadowTex : texture_2d<f32>;
@group(3) @binding(3) var bakeShUf3Tex    : texture_2d_array<f32>;
@group(3) @binding(4) var bakeShUn3Tex    : texture_2d_array<f32>;
@group(3) @binding(5) var bakeSampler     : sampler;
@group(3) @binding(6) var terrainAlbArray : texture_2d_array<f32>;
@group(3) @binding(7) var terrainCmbArray : texture_2d_array<f32>;
`;

const SURFACE_HELPERS_AND_DEFAULTS_WGSL = /* wgsl */ `
fn sampleAlbedo(uv : vec2f) -> vec4f { return textureSample(albedoTex, matSampler, uv); }
fn sampleNormal(uv : vec2f) -> vec4f { return textureSample(normalTex, matSampler, uv); }
fn sampleMR(uv : vec2f) -> vec4f { return textureSample(mrTex, matSampler, uv); }
fn sampleEmissive(uv : vec2f) -> vec4f { return textureSample(emissiveTex, matSampler, uv); }
fn sampleCustomTex0(uv : vec2f) -> vec4f { return textureSample(customTex0, matSampler, uv); }
fn sampleCustomTex1(uv : vec2f) -> vec4f { return textureSample(customTex1, matSampler, uv); }
fn sampleCustomTex2(uv : vec2f) -> vec4f { return textureSample(customTex2, matSampler, uv); }
fn sampleCustomTex3(uv : vec2f) -> vec4f { return textureSample(customTex3, matSampler, uv); }

fn sampleAlbedoLod(uv : vec2f, lod : f32) -> vec4f { return textureSampleLevel(albedoTex, matSampler, uv, lod); }
fn sampleCustomTex0Lod(uv : vec2f, lod : f32) -> vec4f { return textureSampleLevel(customTex0, matSampler, uv, lod); }
fn sampleCustomTex1Lod(uv : vec2f, lod : f32) -> vec4f { return textureSampleLevel(customTex1, matSampler, uv, lod); }
fn sampleCustomTex2Lod(uv : vec2f, lod : f32) -> vec4f { return textureSampleLevel(customTex2, matSampler, uv, lod); }
fn sampleCustomTex3Lod(uv : vec2f, lod : f32) -> vec4f { return textureSampleLevel(customTex3, matSampler, uv, lod); }

fn sampleTerrainAlb(uv : vec2f, layer : i32) -> vec4f { return textureSample(terrainAlbArray, matSampler, uv, layer); }
fn sampleTerrainCmb(uv : vec2f, layer : i32) -> vec4f { return textureSample(terrainCmbArray, matSampler, uv, layer); }

fn getBakeUV(in : VertexOut) -> vec2f {
    let idx = nodes[in.nodeId].custom0;
    let st = instanceBakeST[idx];
    return in.uvBake * st.xy + st.zw;
}

fn sampleBakeAoShadow(bakeUV : vec2f) -> vec2f {
    return textureSample(bakeAoShadowTex, bakeSampler, bakeUV).rg;
}

fn engine_evalGeomericsChannel(l0 : f32, l1 : vec3f, nWorld : vec3f) -> f32 {
    let r0 = l0 * 0.2820948;
    let l1Len = max(length(l1), 1e-5);
    let r1 = l1Len * 0.1628680;
    let q = clamp(dot(nWorld, l1 / l1Len) * 0.5 + 0.5, 0.0, 1.0);
    let p = 1.0 + 2.0 * clamp(r1 / max(r0, 1e-5), 0.0, 1.0);
    let a = clamp((r0 - r1) / max(r0 + r1, 1e-5), 0.0, 1.0);
    return mix(2.0 * (r0 + r1) * pow(q, p), r0, a);
}

fn evalBakeMonoSH(bakeUV : vec2f, nWorld : vec3f) -> vec3f {
    let y00 : f32 = 0.2820948;
    let localL0 = textureSample(bakeShUf3Tex, bakeSampler, bakeUV, 0).rgb * uBakeEnv.bakeLightScale;
    let localDir = (textureSample(bakeShUn3Tex, bakeSampler, bakeUV, 0).brg * 2.0 - 1.0) * 2.0;

    let skyVis = textureSample(bakeShUf3Tex, bakeSampler, bakeUV, 1).r;
    let skyDir = (textureSample(bakeShUn3Tex, bakeSampler, bakeUV, 1).brg * 2.0 - 1.0) * 2.0;

    let bounceRaw = textureSample(bakeShUf3Tex, bakeSampler, bakeUV, 2).rgb;
    let bounceDir = (textureSample(bakeShUn3Tex, bakeSampler, bakeUV, 2).brg * 2.0 - 1.0) * 2.0;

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
        engine_evalGeomericsChannel(L0.r, vec3f(L1x.r, L1y.r, L1z.r), nWorld),
        engine_evalGeomericsChannel(L0.g, vec3f(L1x.g, L1y.g, L1z.g), nWorld),
        engine_evalGeomericsChannel(L0.b, vec3f(L1x.b, L1y.b, L1z.b), nWorld)
    );
    return max(irr, vec3f(0.0));
}

fn engine_transformUV(uv : vec2f, mat : MaterialData) -> vec2f {
    let scaled = uv * mat.uvOffsetScale.zw;
    let c = cos(mat.uvRotation);
    let s = sin(mat.uvRotation);
    let rotated = vec2f(
        scaled.x * c - scaled.y * s,
        scaled.x * s + scaled.y * c
    );
    return rotated + mat.uvOffsetScale.xy;
}

fn engine_applyNormalMapScaled(in : VertexOut, tangentNormal : vec3f, normalScale : f32) -> vec3f {
    let N = normalize(in.worldNormal);
    let T_raw = in.worldTangent.xyz;
    let tLen = length(T_raw);
    if (tLen < 1e-4) {
        return N;
    }
    let T = normalize(T_raw - N * dot(N, T_raw));
    let B = cross(N, T) * in.worldTangent.w;
    var mapN = tangentNormal * 2.0 - 1.0;
    mapN = vec3f(mapN.xy * normalScale, mapN.z);
    return normalize(T * mapN.x + B * mapN.y + N * mapN.z);
}

fn engine_applyNormalMap(in : VertexOut, tangentNormal : vec3f) -> vec3f {
    return engine_applyNormalMapScaled(in, tangentNormal, 1.0);
}

fn default_vertex(in : VertexInput) -> VertexSurface {
    var surf : VertexSurface;
    surf.localPos = in.position;
    surf.localNormal = in.normal;
    surf.localTangent = in.tangent.xyz;
    surf.uv = in.uv;
    surf.uv1 = in.uv1;
    surf.uvBake = in.uvBake;
    surf.color0 = in.color0;
    surf.color1 = in.color1;
    surf.worldOffset = vec3f(0.0);
    return surf;
}

fn default_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
    let uv = engine_transformUV(in.uv, mat);
    let albedoSample = sampleAlbedo(uv);
    let normalSample = sampleNormal(uv).xyz;
    let mrSample = sampleMR(uv);
    let emissiveSample = sampleEmissive(uv).rgb;

    var surf : SurfaceOutput;
    surf.albedo = mat.baseColor.rgb * albedoSample.rgb;
    surf.alpha = mat.baseColor.a * albedoSample.a;
    surf.normalWS = engine_applyNormalMapScaled(in, normalSample, mat.normalScale);
    surf.metallic = clamp(mat.metallic * mrSample.b, 0.0, 1.0);
    surf.roughness = clamp(mat.roughness * mrSample.g, 0.04, 1.0);
    surf.ao = clamp(mat.ao * mrSample.r, 0.0, 1.0);
    surf.emissive = mat.emissive * emissiveSample;
    surf.shadingModelId = mat.shadingModelId;
    surf.flags = 0u;
    return surf;
}
`;

export class ShaderAssembler {
  static validateHookCode(hookName, code) {
    const stripped = ShaderAssembler.stripComments(code);
    for (const rule of FORBIDDEN_HOOK_PATTERNS) {
      if (rule.regex.test(stripped)) {
        throw new Error(`[ShaderAssembler] Invalid ${hookName}: ${rule.message}`);
      }
    }
  }

  /**
   * @param {Array<{ name: string, code: string }>} rawSections
   */
  static assembleSections(rawSections) {
    const sections = [];
    const chunks = [];
    let lineCursor = 1;

    for (const sec of rawSections) {
      const trimmed = (sec.code || '').replace(/^\n+|\n+$/g, '');
      if (!trimmed) continue;

      const lineCount = trimmed.split('\n').length;
      sections.push({
        name: sec.name,
        startLine: lineCursor,
        endLine: lineCursor + lineCount - 1,
      });
      chunks.push(trimmed);
      lineCursor += lineCount + 1;
    }

    return {
      code: chunks.join('\n\n') + '\n',
      sections,
    };
  }

  /**
   * 去除 WGSL 注释，用于准确检测单文件 .wgsl 中是否定义了 user_vertex / user_fragment
   */
  static stripComments(code) {
    return (code || '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
  }

  /**
   * 组装标准 Surface Shader（支持 'gbuffer' 与 'shadow' 两种 Pass 模式）
   * 同时支持单文件 `.wgsl`（`effect.code`）与旧式拆分字段（`effect.vertex` / `effect.fragment`）
   */
  static buildSurfaceShader(effect, passMode, useIndirectFirstInstance = true) {
    const structsCode = [
      EngineUniformSchema.wgsl,
      SceneUniformSchema.wgsl,
      ViewUniformSchema.wgsl,
      SceneNodeSchema.wgsl,
      MaterialDataSchema.wgsl,
      BakeEnvUniformSchema.wgsl,
      SURFACE_FIXED_STRUCTS_WGSL,
    ].join('\n\n');

    const isAlphaMask = Boolean(effect.alphaMask || effect.alphaMode === 'mask');
    const needsFragment = passMode === 'gbuffer' || isAlphaMask;

    const defaultVsFallback = /* wgsl */ `
fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
    return default_vertex(in);
}`;
    const defaultFsFallback = /* wgsl */ `
fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
    return default_fragment(in, mat);
}`;

    let hookSections;
    if (typeof effect.code === 'string') {
      const trimmed = effect.code.trim();
      if (trimmed) {
        ShaderAssembler.validateHookCode(effect.id || 'shader.wgsl', effect.code);
      }
      const stripped = ShaderAssembler.stripComments(trimmed);
      const hasUserVertex = /\bfn\s+user_vertex\b/.test(stripped);
      const hasUserFragment = /\bfn\s+user_fragment\b/.test(stripped);

      hookSections = [];
      if (trimmed) {
        hookSections.push({ name: 'hook_wgsl', code: effect.code });
      }
      if (!hasUserVertex) {
        hookSections.push({ name: 'hook_vs_default', code: defaultVsFallback });
      }
      if (needsFragment && !hasUserFragment) {
        hookSections.push({ name: 'hook_fs_default', code: defaultFsFallback });
      }
    } else {
      let hookVsCode;
      if (effect.vertex && effect.vertex.trim()) {
        ShaderAssembler.validateHookCode(`${effect.id}.vertex`, effect.vertex);
        hookVsCode = effect.vertex;
      } else {
        hookVsCode = defaultVsFallback;
      }

      let hookFsCode = '';
      if (needsFragment) {
        if (effect.fragment && effect.fragment.trim()) {
          ShaderAssembler.validateHookCode(`${effect.id}.fragment`, effect.fragment);
          hookFsCode = effect.fragment;
        } else {
          hookFsCode = defaultFsFallback;
        }
      }
      hookSections = [
        { name: 'hook_vs', code: hookVsCode },
        { name: 'hook_fs', code: hookFsCode },
      ];
    }

    const instanceLookup = useIndirectFirstInstance
      ? 'let nodeId = visibleInstanceIds[instanceIdx];'
      : 'let nodeId = visibleInstanceIds[uDrawOffset.firstInstance + instanceIdx];';

    const useExtAttrs = Boolean(effect.hasExtAttrs) && needsFragment;
    const skinningHelper = effect.skinned ? /* wgsl */ `
fn engine_skinVertex(rawIn : SkinnedVertexInput, node : SceneNode) -> VertexInput {
    var outIn : VertexInput;
    outIn.uv = rawIn.uv;
    outIn.uv1 = rawIn.uv;
    outIn.uvBake = vec2f(0.0);
    outIn.color0 = vec4f(1.0);
    outIn.color1 = vec4f(0.0);
    if (node.skinOffset == ENGINE_INVALID_ID) {
        outIn.position = rawIn.position;
        outIn.normal = rawIn.normal;
        outIn.tangent = rawIn.tangent;
        return outIn;
    }

    let base = node.skinOffset;
    let skinMat = boneMatrices[base + rawIn.joints.x] * rawIn.weights.x
                + boneMatrices[base + rawIn.joints.y] * rawIn.weights.y
                + boneMatrices[base + rawIn.joints.z] * rawIn.weights.z
                + boneMatrices[base + rawIn.joints.w] * rawIn.weights.w;

    outIn.position = (skinMat * vec4f(rawIn.position, 1.0)).xyz;

    // 使用伴随矩阵（逆转置）变换法线，确保不等比缩放（果冻扭曲）下光照法线严格垂直于表面
    let sc0 = skinMat[0].xyz;
    let sc1 = skinMat[1].xyz;
    let sc2 = skinMat[2].xyz;
    let skinNormalMat = mat3x3f(cross(sc1, sc2), cross(sc2, sc0), cross(sc0, sc1));
    let detSign = select(-1.0, 1.0, dot(sc0, cross(sc1, sc2)) >= 0.0);
    let nTransformed = skinNormalMat * rawIn.normal;
    let nLenSq = dot(nTransformed, nTransformed);
    outIn.normal = select(rawIn.normal, normalize(nTransformed) * detSign, nLenSq > 1e-12);

    let tTransformed = (skinMat * vec4f(rawIn.tangent.xyz, 0.0)).xyz;
    let tLenSq = dot(tTransformed, tTransformed);
    outIn.tangent = vec4f(select(rawIn.tangent.xyz, normalize(tTransformed), tLenSq > 1e-12), rawIn.tangent.w);
    return outIn;
}
` : '';

    const extParam = useExtAttrs ? ', extIn : ExtVertexInput' : '';
    const vsSignature = effect.skinned
      ? `fn vs_main(rawIn : SkinnedVertexInput${extParam}, @builtin(instance_index) instanceIdx : u32) -> VertexOut {`
      : `fn vs_main(rawIn : BaseVertexInput${extParam}, @builtin(instance_index) instanceIdx : u32) -> VertexOut {`;
    const vsBuildInput = effect.skinned
      ? (useExtAttrs ? '    var in = engine_skinVertex(rawIn, node);' : '    let in = engine_skinVertex(rawIn, node);')
      : `    var in : VertexInput;
    in.position = rawIn.position;
    in.normal = rawIn.normal;
    in.uv = rawIn.uv;
    in.tangent = rawIn.tangent;
    in.uv1 = rawIn.uv;
    in.uvBake = vec2f(0.0);
    in.color0 = vec4f(1.0);
    in.color1 = vec4f(0.0);`;
    const vsExtStep = useExtAttrs
      ? `    in.uv1 = extIn.uv1;
    in.uvBake = extIn.uvBake;
    in.color0 = extIn.color0;
    in.color1 = extIn.color1;`
      : '';

    const vsEntry = /* wgsl */ `
${skinningHelper}
@vertex
${vsSignature}
    ${instanceLookup}
    let node = nodes[nodeId];
${vsBuildInput}
${vsExtStep}
    let surf = user_vertex(in, node, instanceIdx);

    let worldPosH = node.worldMatrix * vec4f(surf.localPos, 1.0);
    let worldPos = worldPosH.xyz + surf.worldOffset;

    let c0 = node.worldMatrix[0].xyz;
    let c1 = node.worldMatrix[1].xyz;
    let c2 = node.worldMatrix[2].xyz;
    let normalMat = mat3x3f(cross(c1, c2), cross(c2, c0), cross(c0, c1));

    var out : VertexOut;
    out.clipPos = uView.viewProj * vec4f(worldPos, 1.0);
    out.worldPos = worldPos;
    out.worldNormal = normalize(normalMat * surf.localNormal);
    out.worldTangent = vec4f(normalize(normalMat * surf.localTangent), in.tangent.w);
    out.uv = surf.uv;
    out.nodeId = nodeId;
    out.uv1 = surf.uv1;
    out.uvBake = surf.uvBake;
    out.color0 = surf.color0;
    out.color1 = surf.color1;
    return out;
}`;

    let fsEntry = '';
    if (passMode === 'gbuffer') {
      const alphaCheck = isAlphaMask
        ? 'if (surf.alpha < uMaterial.alphaCutoff) { discard; }'
        : '';
      fsEntry = /* wgsl */ `
@fragment
fn fs_main(in : VertexOut) -> GBufferOut {
    let surf = user_fragment(in, uMaterial);
    ${alphaCheck}

    var out : GBufferOut;
    out.rt0_albedoAO = vec4f(surf.albedo, surf.ao);
    out.rt1_octNormal = engine_encodeOct(surf.normalWS);
    out.rt2_pbrFlags = vec4f(
        surf.metallic,
        surf.roughness,
        f32(surf.shadingModelId) / 255.0,
        f32(surf.flags) / 255.0
    );
    out.rt3_emissive = vec4f(surf.emissive, 1.0);
    return out;
}`;
    } else if (passMode === 'shadow') {
      if (isAlphaMask) {
        fsEntry = /* wgsl */ `
@fragment
fn fs_shadow(in : VertexOut) {
    let surf = user_fragment(in, uMaterial);
    if (surf.alpha < uMaterial.alphaCutoff) {
        discard;
    }
}`;
      } else {
        // 空片元入口：保持 targets: [] 零颜色输出，同时满足 Safari/WebKit RenderBundleEncoder.setPipeline 校验
        fsEntry = /* wgsl */ `
@fragment
fn fs_shadow() {
}`;
      }
    }

    return ShaderAssembler.assembleSections([
      { name: 'structs', code: structsCode },
      { name: 'math', code: COMMON_MATH_WGSL },
      { name: 'bindings', code: SURFACE_FIXED_BINDINGS_WGSL },
      { name: 'helpers', code: SURFACE_HELPERS_AND_DEFAULTS_WGSL },
      ...hookSections,
      { name: 'entry', code: `${vsEntry}\n\n${fsEntry}` },
    ]);
  }

  /**
   * 组装 Particle Prepare Dispatch Compute Shader
   */
  static buildParticlePrepareShader() {
    return ShaderAssembler.assembleSections([
      { name: 'structs', code: `${EmitterUniformSchema.wgsl}\n\n${PARTICLE_DISPATCH_STRUCTS_WGSL}` },
      { name: 'prepare', code: PARTICLE_PREPARE_WGSL_BODY },
    ]);
  }

  /**
   * 组装 Particle Emit + Simulate Compute Shader（注入 user_particle_spawn 与 user_particle_update）
   */
  static buildParticleSimulateShader(effect) {
    const structsCode = [
      EngineUniformSchema.wgsl,
      SceneUniformSchema.wgsl,
      SceneNodeSchema.wgsl,
      ParticleSchema.wgsl,
      EmitterUniformSchema.wgsl,
    ].join('\n\n');

    const bindingsCode = /* wgsl */ `
@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read> nodes : array<SceneNode>;

@group(2) @binding(0) var<uniform> uEmitter : EmitterData;
@group(2) @binding(1) var<storage, read_write> particles : array<Particle>;
@group(2) @binding(2) var<storage, read> aliveListRead : array<u32>;
@group(2) @binding(3) var<storage, read_write> aliveListWrite : array<u32>;
@group(2) @binding(4) var<storage, read_write> deadList : array<u32>;
@group(2) @binding(5) var<storage, read_write> counters : ParticleCounters;
`;

    let spawnHook;
    if (effect.spawn && effect.spawn.trim()) {
      ShaderAssembler.validateHookCode(`${effect.id}.spawn`, effect.spawn);
      spawnHook = effect.spawn;
    } else {
      spawnHook = /* wgsl */ `
fn user_particle_spawn(p : ptr<function, Particle>, emitter : EmitterData, rng : ptr<function, u32>) {
    default_particle_spawn(p, emitter, rng);
}`;
    }

    let updateHook;
    if (effect.update && effect.update.trim()) {
      ShaderAssembler.validateHookCode(`${effect.id}.update`, effect.update);
      updateHook = effect.update;
    } else {
      updateHook = /* wgsl */ `
fn user_particle_update(p : ptr<function, Particle>, emitter : EmitterData, dt : f32, time : f32) {
    default_particle_update(p, emitter, dt, time);
}`;
    }

    const entriesCode = /* wgsl */ `
@compute @workgroup_size(64)
fn cs_emit(@builtin(global_invocation_id) gid : vec3u) {
    let idx = gid.x;
    if (idx >= counters.actualSpawn) {
        return;
    }

    let deadSlot = (counters.deadHeadStart + idx) % uEmitter.maxParticles;
    let pIdx = deadList[deadSlot];

    var rng = engine_pcgHash(uEmitter.rngSeed ^ (idx * 747796405u + uEngine.frameId * 2891336453u + 17u));
    var p : Particle;
    user_particle_spawn(&p, uEmitter, &rng);
    particles[pIdx] = p;

    let wSlot = atomicAdd(&counters.aliveCountWrite, 1u);
    aliveListWrite[wSlot] = pIdx;
}

@compute @workgroup_size(64)
fn cs_simulate(@builtin(global_invocation_id) gid : vec3u) {
    let idx = gid.x;
    if (idx >= counters.aliveCountRead) {
        return;
    }

    let pIdx = aliveListRead[idx];
    var p = particles[pIdx];
    let dt = clamp(uScene.sceneDeltaTime, 0.0, 0.05);
    p.life -= dt;

    if (p.life <= 0.0) {
        let dSlot = atomicAdd(&counters.deadTail, 1u) % uEmitter.maxParticles;
        deadList[dSlot] = pIdx;
        atomicAdd(&counters.deadCount, 1u);
        return;
    }

    user_particle_update(&p, uEmitter, dt, uScene.sceneTime);
    p.rotation += p.angularVel * dt;
    particles[pIdx] = p;

    let wSlot = atomicAdd(&counters.aliveCountWrite, 1u);
    aliveListWrite[wSlot] = pIdx;
}
`;

    return ShaderAssembler.assembleSections([
      { name: 'structs', code: structsCode },
      { name: 'math', code: COMMON_MATH_WGSL },
      { name: 'bindings', code: bindingsCode },
      { name: 'particle_common', code: PARTICLE_COMMON_WGSL },
      { name: 'hook_spawn', code: spawnHook },
      { name: 'hook_update', code: updateHook },
      { name: 'entry', code: entriesCode },
    ]);
  }

  /**
   * 组装 Particle Multi-Camera Billboard + Soft Particles Render Shader
   */
  static buildParticleRenderShader(effect) {
    const structsCode = [
      EngineUniformSchema.wgsl,
      SceneUniformSchema.wgsl,
      ViewUniformSchema.wgsl,
      SceneNodeSchema.wgsl,
      ParticleSchema.wgsl,
      EmitterUniformSchema.wgsl,
      /* wgsl */ `
struct ParticleVSOut {
    @builtin(position) clipPos : vec4f,
    @location(0) uv            : vec2f,
    @location(1) color         : vec4f,
    @location(2) ageRatio      : f32,
    @location(3) viewDist      : f32,
};`,
    ].join('\n\n');

    const bindingsCode = /* wgsl */ `
@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read> nodes : array<SceneNode>;
@group(1) @binding(2) var<uniform> uCamera : ViewUniforms;
@group(1) @binding(3) var depthTex : texture_depth_2d;

@group(2) @binding(0) var<uniform> uEmitter : EmitterData;
@group(2) @binding(1) var<storage, read> particles : array<Particle>;
@group(2) @binding(2) var<storage, read> aliveList : array<u32>;
@group(2) @binding(3) var particleTex : texture_2d<f32>;
@group(2) @binding(4) var particleSampler : sampler;
`;

    const helpersCode = /* wgsl */ `
fn sampleParticleTex(uv : vec2f) -> vec4f {
    return textureSample(particleTex, particleSampler, uv);
}

fn default_particle_fragment(in : ParticleVSOut, emitter : EmitterData) -> vec4f {
    let texCol = sampleParticleTex(in.uv);
    let d = length(in.uv - vec2f(0.5)) * 2.0;
    let radial = pow(clamp(1.0 - d, 0.0, 1.0), 1.6);
    return vec4f(in.color.rgb * texCol.rgb, in.color.a * texCol.a * radial);
}
`;

    let fragHook;
    if (effect.fragment && effect.fragment.trim()) {
      ShaderAssembler.validateHookCode(`${effect.id}.particle_fragment`, effect.fragment);
      fragHook = effect.fragment;
    } else {
      fragHook = /* wgsl */ `
fn user_particle_fragment(in : ParticleVSOut, emitter : EmitterData) -> vec4f {
    return default_particle_fragment(in, emitter);
}`;
    }

    const entriesCode = /* wgsl */ `
@vertex
fn vs_particle(
    @builtin(vertex_index) vid : u32,
    @builtin(instance_index) instIdx : u32
) -> ParticleVSOut {
    let corners = array<vec2f, 6>(
        vec2f(-0.5, -0.5), vec2f( 0.5, -0.5), vec2f( 0.5,  0.5),
        vec2f(-0.5, -0.5), vec2f( 0.5,  0.5), vec2f(-0.5,  0.5)
    );
    let uvs = array<vec2f, 6>(
        vec2f(0.0, 1.0), vec2f(1.0, 1.0), vec2f(1.0, 0.0),
        vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(0.0, 0.0)
    );

    let p = particles[aliveList[instIdx]];

    // 按当前渲染相机实时展开 Billboard 基向量
    let camRight = vec3f(uCamera.view[0][0], uCamera.view[1][0], uCamera.view[2][0]);
    let camUp    = vec3f(uCamera.view[0][1], uCamera.view[1][1], uCamera.view[2][1]);
    let c = cos(p.rotation);
    let s = sin(p.rotation);
    let right = camRight * c + camUp * s;
    let up    = -camRight * s + camUp * c;

    let corner = corners[vid];
    let worldPos = p.position + (right * corner.x + up * corner.y) * p.size;
    let viewPos = uCamera.view * vec4f(worldPos, 1.0);

    var out : ParticleVSOut;
    out.clipPos = uCamera.proj * viewPos;
    out.uv = uvs[vid];
    out.color = p.color;
    out.ageRatio = clamp(1.0 - (p.life / max(p.maxLife, 1e-4)), 0.0, 1.0);
    out.viewDist = -viewPos.z;
    return out;
}

@fragment
fn fs_particle(in : ParticleVSOut) -> @location(0) vec4f {
    var col = user_particle_fragment(in, uEmitter);

    // Reversed-Z Soft Particles：反算场景线性深度并与粒子 viewDist 比对
    let pixel = vec2i(in.clipPos.xy);
    let sceneRawDepth = textureLoad(depthTex, pixel, 0);
    var softFade : f32 = 1.0;
    if (sceneRawDepth > 0.0 && uEmitter.softDistance > 1e-4) {
        let uv = in.clipPos.xy / vec2f(textureDimensions(depthTex));
        let ndcScene = vec4f(uv.x * 2.0 - 1.0, (1.0 - uv.y) * 2.0 - 1.0, sceneRawDepth, 1.0);
        let viewSceneH = uCamera.invProj * ndcScene;
        let sceneDist = -viewSceneH.z / viewSceneH.w;
        softFade = clamp((sceneDist - in.viewDist) / uEmitter.softDistance, 0.0, 1.0);
    }

    col.a *= softFade;
    if (col.a <= 0.001) {
        discard;
    }
    return col;
}
`;

    return ShaderAssembler.assembleSections([
      { name: 'structs', code: structsCode },
      { name: 'math', code: COMMON_MATH_WGSL },
      { name: 'bindings', code: bindingsCode },
      { name: 'helpers', code: helpersCode },
      { name: 'hook_fs', code: fragHook },
      { name: 'entry', code: entriesCode },
    ]);
  }
}

