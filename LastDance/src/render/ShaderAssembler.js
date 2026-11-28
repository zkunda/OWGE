/**
 * ShaderAssembler：结构化 WGSL 拼接器与 Hook 框架。
 *
 * 四层 BindGroup 契约（禁止用户在 Hook 内自行声明 @group/@binding）：
 * - @group(0): Engine Tier   (uEngine)
 * - @group(1): Scene Tier    (uScene, nodes[])
 * - @group(2): ViewDraw Tier (uView, visibleInstanceIds[], uDrawOffset)
 * - @group(3): Material Tier (uMaterial, 6 textures, matSampler)
 */

import {
  EngineUniformSchema,
  SceneUniformSchema,
  ViewUniformSchema,
  SceneNodeSchema,
  MaterialDataSchema,
} from '../rhi/StructSchema.js';
import { COMMON_MATH_WGSL } from '../shaders/common/math.wgsl.js';

const FORBIDDEN_HOOK_PATTERNS = [
  { regex: /@vertex\b/, message: 'User hook must not declare @vertex' },
  { regex: /@fragment\b/, message: 'User hook must not declare @fragment' },
  { regex: /@compute\b/, message: 'User hook must not declare @compute' },
  { regex: /@group\s*\(/, message: 'User hook must not declare @group' },
  { regex: /@binding\s*\(/, message: 'User hook must not declare @binding' },
  { regex: /\bvar\s*<\s*(storage|uniform)\b/, message: 'User hook must not declare storage/uniform variables' },
  { regex: /\bfn\s+(vs_main|fs_main|fs_shadow)\b/, message: 'User hook must not redefine engine entry points' },
];

const SURFACE_FIXED_STRUCTS_WGSL = /* wgsl */ `
struct DrawOffsetUniform {
    firstInstance : u32,
    pad0 : u32,
    pad1 : u32,
    pad2 : u32,
};

struct VertexInput {
    @location(0) position : vec3f,
    @location(1) normal   : vec3f,
    @location(2) uv       : vec2f,
    @location(3) tangent  : vec4f,
};

struct VertexSurface {
    localPos     : vec3f,
    localNormal  : vec3f,
    localTangent : vec3f,
    uv           : vec2f,
    worldOffset  : vec3f,
};

struct VertexOut {
    @builtin(position) clipPos : vec4f,
    @location(0) worldPos      : vec3f,
    @location(1) worldNormal   : vec3f,
    @location(2) worldTangent  : vec4f,
    @location(3) uv            : vec2f,
    @location(4) @interpolate(flat) nodeId : u32,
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

// Tier 1: 当前 Scene 独享（全场景节点/材质共享）
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read> nodes : array<SceneNode>;

// Tier 2: 当前渲染视角与 Indirect 实例寻址
@group(2) @binding(0) var<uniform> uView : ViewUniforms;
@group(2) @binding(1) var<storage, read> visibleInstanceIds : array<u32>;
@group(2) @binding(2) var<uniform> uDrawOffset : DrawOffsetUniform;

// Tier 3: 当前材质参数与贴图槽位
@group(3) @binding(0) var<uniform> uMaterial : MaterialData;
@group(3) @binding(1) var albedoTex    : texture_2d<f32>;
@group(3) @binding(2) var normalTex    : texture_2d<f32>;
@group(3) @binding(3) var mrTex        : texture_2d<f32>;
@group(3) @binding(4) var emissiveTex  : texture_2d<f32>;
@group(3) @binding(5) var customTex0   : texture_2d<f32>;
@group(3) @binding(6) var customTex1   : texture_2d<f32>;
@group(3) @binding(7) var matSampler   : sampler;
`;

const SURFACE_HELPERS_AND_DEFAULTS_WGSL = /* wgsl */ `
fn sampleAlbedo(uv : vec2f) -> vec4f { return textureSample(albedoTex, matSampler, uv); }
fn sampleNormal(uv : vec2f) -> vec4f { return textureSample(normalTex, matSampler, uv); }
fn sampleMR(uv : vec2f) -> vec4f { return textureSample(mrTex, matSampler, uv); }
fn sampleEmissive(uv : vec2f) -> vec4f { return textureSample(emissiveTex, matSampler, uv); }
fn sampleCustomTex0(uv : vec2f) -> vec4f { return textureSample(customTex0, matSampler, uv); }
fn sampleCustomTex1(uv : vec2f) -> vec4f { return textureSample(customTex1, matSampler, uv); }

fn sampleAlbedoLod(uv : vec2f, lod : f32) -> vec4f { return textureSampleLevel(albedoTex, matSampler, uv, lod); }
fn sampleCustomTex0Lod(uv : vec2f, lod : f32) -> vec4f { return textureSampleLevel(customTex0, matSampler, uv, lod); }
fn sampleCustomTex1Lod(uv : vec2f, lod : f32) -> vec4f { return textureSampleLevel(customTex1, matSampler, uv, lod); }

fn _ld_applyNormalMap(in : VertexOut, tangentNormal : vec3f) -> vec3f {
    let N = normalize(in.worldNormal);
    let T_raw = in.worldTangent.xyz;
    let tLen = length(T_raw);
    if (tLen < 1e-4) {
        return N;
    }
    let T = normalize(T_raw - N * dot(N, T_raw));
    let B = cross(N, T) * in.worldTangent.w;
    let mapN = tangentNormal * 2.0 - 1.0;
    return normalize(T * mapN.x + B * mapN.y + N * mapN.z);
}

fn default_vertex(in : VertexInput) -> VertexSurface {
    var surf : VertexSurface;
    surf.localPos = in.position;
    surf.localNormal = in.normal;
    surf.localTangent = in.tangent.xyz;
    surf.uv = in.uv;
    surf.worldOffset = vec3f(0.0);
    return surf;
}

fn default_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
    let albedoSample = sampleAlbedo(in.uv);
    let normalSample = sampleNormal(in.uv).xyz;
    let mrSample = sampleMR(in.uv);
    let emissiveSample = sampleEmissive(in.uv).rgb;

    var surf : SurfaceOutput;
    surf.albedo = mat.baseColor.rgb * albedoSample.rgb;
    surf.alpha = mat.baseColor.a * albedoSample.a;
    surf.normalWS = _ld_applyNormalMap(in, normalSample);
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
    for (const rule of FORBIDDEN_HOOK_PATTERNS) {
      if (rule.regex.test(code)) {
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
   * 组装标准 Surface Shader（支持 'gbuffer' 与 'shadow' 两种 Pass 模式）
   */
  static buildSurfaceShader(effect, passMode, useIndirectFirstInstance = true) {
    const structsCode = [
      EngineUniformSchema.wgsl,
      SceneUniformSchema.wgsl,
      ViewUniformSchema.wgsl,
      SceneNodeSchema.wgsl,
      MaterialDataSchema.wgsl,
      SURFACE_FIXED_STRUCTS_WGSL,
    ].join('\n\n');

    let hookVsCode;
    if (effect.vertex && effect.vertex.trim()) {
      ShaderAssembler.validateHookCode(`${effect.id}.vertex`, effect.vertex);
      hookVsCode = effect.vertex;
    } else {
      hookVsCode = /* wgsl */ `
fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
    return default_vertex(in);
}`;
    }

    const needsFragment = passMode === 'gbuffer' || Boolean(effect.alphaMask);
    let hookFsCode = '';
    if (needsFragment) {
      if (effect.fragment && effect.fragment.trim()) {
        ShaderAssembler.validateHookCode(`${effect.id}.fragment`, effect.fragment);
        hookFsCode = effect.fragment;
      } else {
        hookFsCode = /* wgsl */ `
fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
    return default_fragment(in, mat);
}`;
      }
    }

    const instanceLookup = useIndirectFirstInstance
      ? 'let nodeId = visibleInstanceIds[instanceIdx];'
      : 'let nodeId = visibleInstanceIds[uDrawOffset.firstInstance + instanceIdx];';

    const vsEntry = /* wgsl */ `
@vertex
fn vs_main(in : VertexInput, @builtin(instance_index) instanceIdx : u32) -> VertexOut {
    ${instanceLookup}
    let node = nodes[nodeId];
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
    return out;
}`;

    let fsEntry = '';
    if (passMode === 'gbuffer') {
      const alphaCheck = effect.alphaMask
        ? 'if (surf.alpha < uMaterial.alphaCutoff) { discard; }'
        : '';
      fsEntry = /* wgsl */ `
@fragment
fn fs_main(in : VertexOut) -> GBufferOut {
    let surf = user_fragment(in, uMaterial);
    ${alphaCheck}

    var out : GBufferOut;
    out.rt0_albedoAO = vec4f(surf.albedo, surf.ao);
    out.rt1_octNormal = _ld_encodeOct(surf.normalWS);
    out.rt2_pbrFlags = vec4f(
        surf.metallic,
        surf.roughness,
        f32(surf.shadingModelId) / 255.0,
        f32(surf.flags) / 255.0
    );
    out.rt3_emissive = vec4f(surf.emissive, 1.0);
    return out;
}`;
    } else if (passMode === 'shadow' && effect.alphaMask) {
      fsEntry = /* wgsl */ `
@fragment
fn fs_shadow(in : VertexOut) {
    let surf = user_fragment(in, uMaterial);
    if (surf.alpha < uMaterial.alphaCutoff) {
        discard;
    }
}`;
    }

    return ShaderAssembler.assembleSections([
      { name: 'structs', code: structsCode },
      { name: 'math', code: COMMON_MATH_WGSL },
      { name: 'bindings', code: SURFACE_FIXED_BINDINGS_WGSL },
      { name: 'helpers', code: SURFACE_HELPERS_AND_DEFAULTS_WGSL },
      { name: 'hook_vs', code: hookVsCode },
      { name: 'hook_fs', code: hookFsCode },
      { name: 'entry', code: `${vsEntry}\n\n${fsEntry}` },
    ]);
  }
}
