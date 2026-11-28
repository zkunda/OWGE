/**
 * WGSL 公共数学、八面体法线编解码、坐标反算与 PBR BRDF 片段。
 */

export const COMMON_MATH_WGSL = /* wgsl */ `
const ENGINE_PI : f32 = 3.14159265359;
const ENGINE_INVALID_ID : u32 = 0xFFFFFFFFu;

const NODE_FLAG_ACTIVE      : u32 = 1u << 0u;
const NODE_FLAG_VISIBLE     : u32 = 1u << 1u;
const NODE_FLAG_CAST_SHADOW : u32 = 1u << 2u;
const NODE_FLAG_LOCAL_DIRTY : u32 = 1u << 3u;

fn engine_quatToMat3(q : vec4f) -> mat3x3f {
    let x = q.x; let y = q.y; let z = q.z; let w = q.w;
    let x2 = x + x; let y2 = y + y; let z2 = z + z;
    let xx = x * x2; let xy = x * y2; let xz = x * z2;
    let yy = y * y2; let yz = y * z2; let zz = z * z2;
    let wx = w * x2; let wy = w * y2; let wz = w * z2;

    return mat3x3f(
        vec3f(1.0 - (yy + zz), xy + wz, xz - wy),
        vec3f(xy - wz, 1.0 - (xx + zz), yz + wx),
        vec3f(xz + wy, yz - wx, 1.0 - (xx + yy))
    );
}

fn engine_composeTRS(pos : vec3f, rot : vec4f, scale : vec3f) -> mat4x4f {
    let r = engine_quatToMat3(rot);
    return mat4x4f(
        vec4f(r[0] * scale.x, 0.0),
        vec4f(r[1] * scale.y, 0.0),
        vec4f(r[2] * scale.z, 0.0),
        vec4f(pos, 1.0)
    );
}

fn engine_signNotZero(v : vec2f) -> vec2f {
    return vec2f(select(-1.0, 1.0, v.x >= 0.0), select(-1.0, 1.0, v.y >= 0.0));
}

fn engine_encodeOct(nIn : vec3f) -> vec2f {
    let n = normalize(nIn);
    let l1 = abs(n.x) + abs(n.y) + abs(n.z);
    var p = n.xy * (1.0 / max(l1, 1e-6));
    if (n.z < 0.0) {
        p = (1.0 - abs(p.yx)) * engine_signNotZero(p);
    }
    return p;
}

fn engine_decodeOct(f : vec2f) -> vec3f {
    var n = vec3f(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
    if (n.z < 0.0) {
        let folded = (1.0 - abs(n.yx)) * engine_signNotZero(n.xy);
        n.x = folded.x;
        n.y = folded.y;
    }
    return normalize(n);
}

fn engine_reconstructWorldPos(uv : vec2f, rawDepth : f32, invViewProj : mat4x4f) -> vec3f {
    let ndc = vec4f(uv.x * 2.0 - 1.0, (1.0 - uv.y) * 2.0 - 1.0, rawDepth, 1.0);
    let worldH = invViewProj * ndc;
    return worldH.xyz / worldH.w;
}
`;

export const COMMON_BRDF_WGSL = /* wgsl */ `
fn engine_distributionGGX(N : vec3f, H : vec3f, roughness : f32) -> f32 {
    let a = roughness * roughness;
    let a2 = a * a;
    let NdotH = max(dot(N, H), 0.0);
    let NdotH2 = NdotH * NdotH;
    let denom = NdotH2 * (a2 - 1.0) + 1.0;
    return a2 / max(ENGINE_PI * denom * denom, 1e-5);
}

fn engine_geometrySchlickGGX(NdotV : f32, roughness : f32) -> f32 {
    let r = roughness + 1.0;
    let k = (r * r) * 0.125;
    return NdotV / max(NdotV * (1.0 - k) + k, 1e-5);
}

fn engine_geometrySmith(N : vec3f, V : vec3f, L : vec3f, roughness : f32) -> f32 {
    let NdotV = max(dot(N, V), 0.0);
    let NdotL = max(dot(N, L), 0.0);
    return engine_geometrySchlickGGX(NdotV, roughness) * engine_geometrySchlickGGX(NdotL, roughness);
}

fn engine_fresnelSchlick(cosTheta : f32, F0 : vec3f) -> vec3f {
    return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

fn engine_evalDirectPBR(
    albedo : vec3f,
    metallic : f32,
    roughness : f32,
    N : vec3f,
    V : vec3f,
    L : vec3f,
    radiance : vec3f
) -> vec3f {
    let NdotL = max(dot(N, L), 0.0);
    if (NdotL <= 0.0) {
        return vec3f(0.0);
    }

    let H = normalize(V + L);
    let F0 = mix(vec3f(0.04), albedo, metallic);

    let NDF = engine_distributionGGX(N, H, max(roughness, 0.045));
    let G = engine_geometrySmith(N, V, L, max(roughness, 0.045));
    let F = engine_fresnelSchlick(max(dot(H, V), 0.0), F0);

    let numerator = NDF * G * F;
    let denominator = 4.0 * max(dot(N, V), 0.0) * NdotL + 0.0001;
    let specular = numerator / denominator;

    let kS = F;
    let kD = (vec3f(1.0) - kS) * (1.0 - metallic);
    return (kD * albedo / ENGINE_PI + specular) * radiance * NdotL;
}

fn engine_acesFilmic(x : vec3f) -> vec3f {
    let a = 2.51;
    let b = 0.03;
    let c = 2.43;
    let d = 0.59;
    let e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}
`;
