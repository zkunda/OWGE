/**
 * Lighting Pass（四层 BindGroup：@group(0)=Engine, @group(1)=Scene, @group(2)=View/Lights, @group(3)=GBuffer/Shadow）
 * 以及 Post-Process / PIP 叠加 WGSL。
 */

import {
  EngineUniformSchema,
  SceneUniformSchema,
  ViewUniformSchema,
  SceneNodeSchema,
  DirectionalLightSchema,
  PointLightSchema,
} from '../../rhi/StructSchema.js';
import { COMMON_MATH_WGSL, COMMON_BRDF_WGSL } from '../common/math.wgsl.js';

export function buildDirectionalLightingWGSL() {
  return /* wgsl */ `
${EngineUniformSchema.wgsl}

${SceneUniformSchema.wgsl}

${ViewUniformSchema.wgsl}

${SceneNodeSchema.wgsl}

${DirectionalLightSchema.wgsl}

${COMMON_MATH_WGSL}

${COMMON_BRDF_WGSL}

// Tier 0: Engine
@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;

// Tier 1: Scene + View + DirLight（合并槽位，空出 @group(3) 供 IBL/SSAO 使用）
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read> nodes : array<SceneNode>;
@group(1) @binding(2) var<uniform> uCamera : ViewUniforms;
@group(1) @binding(3) var<uniform> uDirLight : DirectionalLight;

// Tier 2: Camera GBuffer & ShadowMap
@group(2) @binding(0) var rt0Tex : texture_2d<f32>;
@group(2) @binding(1) var rt1Tex : texture_2d<f32>;
@group(2) @binding(2) var rt2Tex : texture_2d<f32>;
@group(2) @binding(3) var depthTex : texture_depth_2d;
@group(2) @binding(4) var shadowArray : texture_depth_2d_array;
@group(2) @binding(5) var shadowCmpSampler : sampler_comparison;

struct FSOut {
    @location(0) hdr : vec4f,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) vid : u32) -> @builtin(position) vec4f {
    let x = f32((vid << 1u) & 2u) * 2.0 - 1.0;
    let y = f32(vid & 2u) * 2.0 - 1.0;
    return vec4f(x, y, 0.0, 1.0);
}

fn engine_sampleShadowPCF(worldPos : vec3f, normalWS : vec3f, lightDir : vec3f) -> f32 {
    if (uDirLight.shadowLayer < 0) {
        return 1.0;
    }

    let NdotL = clamp(dot(normalWS, lightDir), 0.0, 1.0);
    let biasedPos = worldPos + normalWS * uDirLight.normalBias;
    let lightClip = uDirLight.lightViewProj * vec4f(biasedPos, 1.0);
    let ndc = lightClip.xyz / lightClip.w;
    let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);

    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || ndc.z <= 0.0 || ndc.z >= 1.0) {
        return 1.0;
    }

    // Reversed-Z（近=1.0, 远=0.0, compare='greater-equal'）：正向增加 bias 将参考深度向光源方向偏移以消除自遮挡
    let slopeBias = uDirLight.shadowBias * (1.0 + 3.0 * (1.0 - NdotL));
    let refDepth = clamp(ndc.z + slopeBias, 0.0, 1.0);
    let texel = uDirLight.shadowTexelSize;

    var sum : f32 = 0.0;
    for (var dy : i32 = -1; dy <= 1; dy++) {
        for (var dx : i32 = -1; dx <= 1; dx++) {
            let offset = vec2f(f32(dx), f32(dy)) * texel;
            sum += textureSampleCompareLevel(
                shadowArray,
                shadowCmpSampler,
                uv + offset,
                uDirLight.shadowLayer,
                refDepth
            );
        }
    }
    return sum / 9.0;
}

@fragment
fn fs_dir_lighting(@builtin(position) fragCoord : vec4f) -> FSOut {
    let pixel = vec2i(fragCoord.xy);
    let rawDepth = textureLoad(depthTex, pixel, 0);
    let uv = fragCoord.xy / vec2f(textureDimensions(depthTex));

    if (rawDepth <= 0.0) {
        let sky = mix(vec3f(0.14, 0.19, 0.28), vec3f(0.03, 0.05, 0.09), uv.y);
        return FSOut(vec4f(sky, 1.0));
    }

    let rt0 = textureLoad(rt0Tex, pixel, 0);
    let rt1 = textureLoad(rt1Tex, pixel, 0);
    let rt2 = textureLoad(rt2Tex, pixel, 0);

    let albedo = rt0.rgb;
    let ao = rt0.a;
    let normalWS = engine_decodeOct(rt1.xy);
    let metallic = rt2.r;
    let roughness = rt2.g;
    let shadingModel = u32(round(rt2.b * 255.0));

    if (shadingModel == 1u) {
        return FSOut(vec4f(0.0, 0.0, 0.0, 1.0));
    }

    let worldPos = engine_reconstructWorldPos(uv, rawDepth, uCamera.invViewProj);
    let V = normalize(uCamera.position - worldPos);
    let L = normalize(-uDirLight.direction);

    let shadow = engine_sampleShadowPCF(worldPos, normalWS, L);
    let direct = engine_evalDirectPBR(
        albedo,
        metallic,
        roughness,
        normalWS,
        V,
        L,
        uDirLight.color * uDirLight.intensity
    ) * shadow;

    let hemi = mix(0.35, 1.0, normalWS.y * 0.5 + 0.5);
    let ambient = albedo * uScene.ambientColor * uScene.ambientIntensity * hemi * ao * (1.0 - metallic * 0.5);

    return FSOut(vec4f(ambient + direct, 1.0));
}
`;
}

export function buildPointLightVolumeWGSL() {
  return /* wgsl */ `
${EngineUniformSchema.wgsl}

${SceneUniformSchema.wgsl}

${ViewUniformSchema.wgsl}

${SceneNodeSchema.wgsl}

${PointLightSchema.wgsl}

${COMMON_MATH_WGSL}

${COMMON_BRDF_WGSL}

// Tier 0: Engine
@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;

// Tier 1: Scene + View + PointLights（合并槽位，空出 @group(3) 供 IBL/SSAO 使用）
@group(1) @binding(0) var<uniform> uScene : SceneUniforms;
@group(1) @binding(1) var<storage, read> nodes : array<SceneNode>;
@group(1) @binding(2) var<uniform> uCamera : ViewUniforms;
@group(1) @binding(3) var<storage, read> pointLights : array<PointLight>;

// Tier 2: Camera GBuffer
@group(2) @binding(0) var rt0Tex : texture_2d<f32>;
@group(2) @binding(1) var rt1Tex : texture_2d<f32>;
@group(2) @binding(2) var rt2Tex : texture_2d<f32>;
@group(2) @binding(3) var depthTex : texture_depth_2d;

struct VSOut {
    @builtin(position) clipPos : vec4f,
    @location(0) @interpolate(flat) lightIdx : u32,
};

fn engine_getPointLightWorldPos(light : PointLight) -> vec3f {
    if (light.nodeId != ENGINE_INVALID_ID) {
        return (nodes[light.nodeId].worldMatrix * vec4f(light.localOffset, 1.0)).xyz;
    }
    return light.localOffset;
}

@vertex
fn vs_light_volume(
    @location(0) position : vec3f,
    @builtin(instance_index) lightIdx : u32
) -> VSOut {
    let light = pointLights[lightIdx];
    let centerWS = engine_getPointLightWorldPos(light);
    let worldPos = centerWS + position * (light.radius * 1.05);

    var out : VSOut;
    out.clipPos = uCamera.viewProj * vec4f(worldPos, 1.0);
    out.lightIdx = lightIdx;
    return out;
}

@fragment
fn fs_light_volume(in : VSOut) -> @location(0) vec4f {
    let pixel = vec2i(in.clipPos.xy);
    let rawDepth = textureLoad(depthTex, pixel, 0);
    if (rawDepth <= 0.0) {
        discard;
    }

    let uv = in.clipPos.xy / vec2f(textureDimensions(depthTex));
    let worldPos = engine_reconstructWorldPos(uv, rawDepth, uCamera.invViewProj);

    let light = pointLights[in.lightIdx];
    let lightPos = engine_getPointLightWorldPos(light);
    let toLight = lightPos - worldPos;
    let dist = length(toLight);
    if (dist >= light.radius) {
        discard;
    }

    let rt0 = textureLoad(rt0Tex, pixel, 0);
    let rt1 = textureLoad(rt1Tex, pixel, 0);
    let rt2 = textureLoad(rt2Tex, pixel, 0);

    let shadingModel = u32(round(rt2.b * 255.0));
    if (shadingModel == 1u) {
        discard;
    }

    let normalWS = engine_decodeOct(rt1.xy);
    let V = normalize(uCamera.position - worldPos);
    let L = toLight / max(dist, 1e-4);

    let ratio = dist / max(light.radius, 1e-4);
    let falloff = pow(clamp(1.0 - pow(ratio, 4.0), 0.0, 1.0), 2.0) / (dist * dist + 1.0);
    let radiance = light.color * light.intensity * falloff;

    let contrib = engine_evalDirectPBR(
        rt0.rgb,
        rt2.r,
        rt2.g,
        normalWS,
        V,
        L,
        radiance
    );
    return vec4f(contrib, 0.0);
}
`;
}

export function buildPostProcessWGSL(isSrgbSwapchain) {
  const gammaOut = isSrgbSwapchain
    ? 'return vec4f(mapped, 1.0);'
    : 'return vec4f(pow(mapped, vec3f(1.0 / 2.2)), 1.0);';

  return /* wgsl */ `
${EngineUniformSchema.wgsl}

${COMMON_MATH_WGSL}

${COMMON_BRDF_WGSL}

@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;

@group(1) @binding(0) var hdrTex : texture_2d<f32>;
@group(1) @binding(1) var rt0Tex : texture_2d<f32>;
@group(1) @binding(2) var rt1Tex : texture_2d<f32>;
@group(1) @binding(3) var rt2Tex : texture_2d<f32>;
@group(1) @binding(4) var depthTex : texture_depth_2d;

@vertex
fn vs_post(@builtin(vertex_index) vid : u32) -> @builtin(position) vec4f {
    let x = f32((vid << 1u) & 2u) * 2.0 - 1.0;
    let y = f32(vid & 2u) * 2.0 - 1.0;
    return vec4f(x, y, 0.0, 1.0);
}

@fragment
fn fs_post(@builtin(position) fragCoord : vec4f) -> @location(0) vec4f {
    let pixel = vec2i(fragCoord.xy);
    let mode = uEngine.debugMode;

    if (mode == 1u) {
        let albedo = textureLoad(rt0Tex, pixel, 0).rgb;
        return vec4f(pow(albedo, vec3f(1.0 / 2.2)), 1.0);
    }
    if (mode == 2u) {
        let rawDepth = textureLoad(depthTex, pixel, 0);
        if (rawDepth <= 0.0) { return vec4f(0.05, 0.05, 0.08, 1.0); }
        let n = engine_decodeOct(textureLoad(rt1Tex, pixel, 0).xy);
        return vec4f(n * 0.5 + 0.5, 1.0);
    }
    if (mode == 3u) {
        let pbr = textureLoad(rt2Tex, pixel, 0);
        let ao = textureLoad(rt0Tex, pixel, 0).a;
        return vec4f(pbr.r, pbr.g, ao, 1.0);
    }
    if (mode == 4u) {
        let d = textureLoad(depthTex, pixel, 0);
        let vis = pow(clamp(d, 0.0, 1.0), 0.3);
        return vec4f(vis, vis, vis, 1.0);
    }

    let hdr = textureLoad(hdrTex, pixel, 0).rgb;
    let mapped = engine_acesFilmic(hdr);
    ${gammaOut}
}
`;
}

export function buildPipOverlayWGSL() {
  return /* wgsl */ `
struct PipRect {
    rect : vec4f,
};

@group(0) @binding(0) var<uniform> uPip : PipRect;
@group(0) @binding(1) var pipTex : texture_2d<f32>;
@group(0) @binding(2) var pipSampler : sampler;

struct VSOut {
    @builtin(position) pos : vec4f,
    @location(0) uv : vec2f,
};

@vertex
fn vs_pip(@builtin(vertex_index) vid : u32) -> VSOut {
    let corners = array<vec2f, 6>(
        vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
        vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0)
    );
    let c = corners[vid];
    let ndcX = mix(uPip.rect.x, uPip.rect.z, c.x);
    let ndcY = mix(uPip.rect.y, uPip.rect.w, c.y);

    var out : VSOut;
    out.pos = vec4f(ndcX, ndcY, 0.0, 1.0);
    out.uv = vec2f(c.x, 1.0 - c.y);
    return out;
}

@fragment
fn fs_pip(in : VSOut) -> @location(0) vec4f {
    let texColor = textureSampleLevel(pipTex, pipSampler, in.uv, 0.0);
    let border = 0.012;
    if (in.uv.x < border || in.uv.x > 1.0 - border || in.uv.y < border || in.uv.y > 1.0 - border) {
        return vec4f(0.35, 0.72, 0.98, 1.0);
    }
    return texColor;
}
`;
}
