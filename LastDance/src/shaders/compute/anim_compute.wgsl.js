/**
 * GPU Compute 骨骼动画管线着色器（对齐 AnimationSystem.md 第 5 节）：
 * 1. `buildAnimSampleWGSL`（`cs_anim_sample`）：骨骼级并行采样 Clip A / Clip B（过渡混合）/ Layer Clip，
 *    输出局部 TRS（含非等比 scale）至 `localBonePoses[skinOffset + b]`。
 * 2. `buildAnimHierarchyWGSL`（`cs_anim_hierarchy`）：1 Workgroup = 1 角色骨架，按拓扑深度
 *    `depth = 0..maxDepth` 逐层 `storageBarrier()` 计算全局矩阵、可选回写 `BoneSocket` 至
 *    `SceneNode`，最终乘以 `inverseBindMatrix` 写出至 `@group(1) boneMatrices[skinOffset + b]`。
 *    不依赖固定 256 骨 `var<workgroup>` 上限，原生支持 309 骨及任意大骨架。
 */

import {
  SceneNodeSchema,
  SkeletonBoneMetaSchema,
  LocalBonePoseSchema,
  AnimInstanceSchema,
  ClipMetaSchema,
  BoneSocketSchema,
  SpringChainMetaSchema,
  SpringBoneMetaSchema,
  SpringBoneStateSchema,
} from '../../rhi/StructSchema.js';
import { COMMON_MATH_WGSL } from '../common/math.wgsl.js';

const ANIM_FLAG_HAS_SPRING_WGSL = `const ANIM_FLAG_HAS_SPRING : u32 = 1u << 1u;`;

export function buildAnimSampleWGSL() {
  return /* wgsl */ `
${SkeletonBoneMetaSchema.wgsl}

${LocalBonePoseSchema.wgsl}

${AnimInstanceSchema.wgsl}

${ClipMetaSchema.wgsl}

${COMMON_MATH_WGSL}

struct AnimSampleParams {
    instanceCount : u32,
    pad0          : u32,
    pad1          : u32,
    pad2          : u32,
};

@group(0) @binding(0) var<uniform> uAnimSample : AnimSampleParams;
@group(0) @binding(1) var<storage, read> animInstances : array<AnimInstance>;
@group(0) @binding(2) var<storage, read> clipMetas : array<ClipMeta>;
@group(0) @binding(3) var<storage, read> clipPoses : array<LocalBonePose>;
@group(0) @binding(4) var<storage, read> skeletonBones : array<SkeletonBoneMeta>;
@group(0) @binding(5) var<storage, read_write> localBonePoses : array<LocalBonePose>;
@group(0) @binding(6) var<storage, read> boneMasks : array<f32>;

fn engine_nlerpQuat(a : vec4f, bIn : vec4f, t : f32) -> vec4f {
    var b = bIn;
    if (dot(a, b) < 0.0) {
        b = -b;
    }
    let q = mix(a, b, t);
    let len = length(q);
    return select(vec4f(0.0, 0.0, 0.0, 1.0), q / len, len > 1e-6);
}

fn engine_sampleClipPose(clipId : u32, timeSec : f32, boneIdx : u32) -> LocalBonePose {
    let clipMeta = clipMetas[clipId];
    let frameCount = max(clipMeta.frameCount, 1u);
    let maxFrame = frameCount - 1u;

    var t = timeSec;
    let isLoop = (clipMeta.flags & 1u) != 0u;
    if (clipMeta.duration > 1e-6) {
        if (isLoop) {
            t = t - floor(t / clipMeta.duration) * clipMeta.duration;
        } else {
            t = clamp(t, 0.0, clipMeta.duration);
        }
    } else {
        t = 0.0;
    }

    let fPos = t * clipMeta.sampleRate;
    let f0 = min(u32(floor(fPos)), maxFrame);
    let f1 = select(min(f0 + 1u, maxFrame), (f0 + 1u) % frameCount, isLoop && frameCount > 1u);
    let frac = clamp(fPos - floor(fPos), 0.0, 1.0);

    let stride = clipMeta.alignedBoneCount;
    let p0 = clipPoses[clipMeta.poseOffset + f0 * stride + boneIdx];
    if (f0 == f1 || frac <= 1e-5) {
        return p0;
    }
    let p1 = clipPoses[clipMeta.poseOffset + f1 * stride + boneIdx];

    var outPose : LocalBonePose;
    outPose.pos = mix(p0.pos, p1.pos, frac);
    outPose.pad0 = 0.0;
    outPose.rot = engine_nlerpQuat(p0.rot, p1.rot, frac);
    outPose.scale = mix(p0.scale, p1.scale, frac);
    outPose.pad1 = 0.0;
    return outPose;
}

@compute @workgroup_size(64)
fn cs_anim_sample(
    @builtin(workgroup_id) wid : vec3u,
    @builtin(local_invocation_id) lid : vec3u
) {
    let instIdx = wid.y;
    if (instIdx >= uAnimSample.instanceCount) {
        return;
    }

    let inst = animInstances[instIdx];
    let boneIdx = wid.x * 64u + lid.x;
    if (boneIdx >= inst.boneCount || inst.skinOffset == ENGINE_INVALID_ID) {
        return;
    }

    var pose : LocalBonePose;
    let baseCount = inst.baseClipCount;
    if (baseCount == 0u || inst.clipIds.x == ENGINE_INVALID_ID) {
        let boneMeta = skeletonBones[inst.skeletonOffset + boneIdx];
        pose.pos = boneMeta.restPos;
        pose.pad0 = 0.0;
        pose.rot = boneMeta.restRot;
        pose.scale = boneMeta.restScale;
        pose.pad1 = 0.0;
    } else if (baseCount == 1u) {
        // 稳态单 Clip 快速路径：零混合开销
        pose = engine_sampleClipPose(inst.clipIds.x, inst.clipTimes.x, boneIdx);
    } else if (baseCount == 2u) {
        // 双路混合快速路径（普通过渡 / 1D BlendSpace）
        pose = engine_sampleClipPose(inst.clipIds.x, inst.clipTimes.x, boneIdx);
        let w1 = clamp(inst.clipWeights.y, 0.0, 1.0);
        if (inst.clipIds.y != ENGINE_INVALID_ID && w1 > 1e-4) {
            let wSum = max(inst.clipWeights.x + w1, 1e-6);
            let alpha = clamp(w1 / wSum, 0.0, 1.0);
            let poseB = engine_sampleClipPose(inst.clipIds.y, inst.clipTimes.y, boneIdx);
            pose.pos = mix(pose.pos, poseB.pos, alpha);
            pose.rot = engine_nlerpQuat(pose.rot, poseB.rot, alpha);
            pose.scale = mix(pose.scale, poseB.scale, alpha);
        }
    } else {
        // 3~4 路按需混合路径（BlendSpace 过渡 / 多路打断）
        let p0 = engine_sampleClipPose(inst.clipIds.x, inst.clipTimes.x, boneIdx);
        var w0 = max(inst.clipWeights.x, 0.0);
        var accPos = p0.pos * w0;
        var accRot = p0.rot * w0;
        var accScale = p0.scale * w0;
        var accW = w0;
        let refRot = p0.rot;

        if (inst.clipIds.y != ENGINE_INVALID_ID && inst.clipWeights.y > 1e-4) {
            let p1 = engine_sampleClipPose(inst.clipIds.y, inst.clipTimes.y, boneIdx);
            let w1 = inst.clipWeights.y;
            let q1 = select(p1.rot, -p1.rot, dot(refRot, p1.rot) < 0.0);
            accPos += p1.pos * w1;
            accRot += q1 * w1;
            accScale += p1.scale * w1;
            accW += w1;
        }
        if (baseCount >= 3u && inst.clipIds.z != ENGINE_INVALID_ID && inst.clipWeights.z > 1e-4) {
            let p2 = engine_sampleClipPose(inst.clipIds.z, inst.clipTimes.z, boneIdx);
            let w2 = inst.clipWeights.z;
            let q2 = select(p2.rot, -p2.rot, dot(refRot, p2.rot) < 0.0);
            accPos += p2.pos * w2;
            accRot += q2 * w2;
            accScale += p2.scale * w2;
            accW += w2;
        }
        if (baseCount >= 4u && inst.clipIds.w != ENGINE_INVALID_ID && inst.clipWeights.w > 1e-4) {
            let p3 = engine_sampleClipPose(inst.clipIds.w, inst.clipTimes.w, boneIdx);
            let w3 = inst.clipWeights.w;
            let q3 = select(p3.rot, -p3.rot, dot(refRot, p3.rot) < 0.0);
            accPos += p3.pos * w3;
            accRot += q3 * w3;
            accScale += p3.scale * w3;
            accW += w3;
        }

        let invW = 1.0 / max(accW, 1e-6);
        let qLen = length(accRot);
        pose.pos = accPos * invW;
        pose.pad0 = 0.0;
        pose.rot = select(vec4f(0.0, 0.0, 0.0, 1.0), accRot / qLen, qLen > 1e-6);
        pose.scale = accScale * invW;
        pose.pad1 = 0.0;
    }

    // 叠加层动作混合（支持 0/1 骨骼遮罩，被遮罩骨骼跳过 Layer 采样）
    if (inst.layerClipId != ENGINE_INVALID_ID && inst.layerWeight > 1e-4) {
        var lw = clamp(inst.layerWeight, 0.0, 1.0);
        if (inst.layerMaskOffset != ENGINE_INVALID_ID) {
            lw = lw * clamp(boneMasks[inst.layerMaskOffset + boneIdx], 0.0, 1.0);
        }
        if (lw > 1e-4) {
            let poseL = engine_sampleClipPose(inst.layerClipId, inst.layerTime, boneIdx);
            pose.pos = mix(pose.pos, poseL.pos, lw);
            pose.rot = engine_nlerpQuat(pose.rot, poseL.rot, lw);
            pose.scale = mix(pose.scale, poseL.scale, lw);
        }
    }

    localBonePoses[inst.skinOffset + boneIdx] = pose;
}
`;
}

export function buildAnimHierarchyWGSL() {
  return /* wgsl */ `
${SceneNodeSchema.wgsl}

${SkeletonBoneMetaSchema.wgsl}

${LocalBonePoseSchema.wgsl}

${AnimInstanceSchema.wgsl}

${BoneSocketSchema.wgsl}

${COMMON_MATH_WGSL}

${ANIM_FLAG_HAS_SPRING_WGSL}

struct AnimHierarchyParams {
    instanceCount : u32,
    socketCount   : u32,
    maxDepth      : u32,
    pad0          : u32,
};

@group(0) @binding(0) var<uniform> uAnimHier : AnimHierarchyParams;
@group(0) @binding(1) var<storage, read> animInstances : array<AnimInstance>;
@group(0) @binding(2) var<storage, read> skeletonBones : array<SkeletonBoneMeta>;
@group(0) @binding(3) var<storage, read> localBonePoses : array<LocalBonePose>;
@group(0) @binding(4) var<storage, read_write> boneMatrices : array<mat4x4f>;
@group(0) @binding(5) var<storage, read> boneSockets : array<BoneSocket>;
@group(0) @binding(6) var<storage, read_write> nodes : array<SceneNode>;

fn engine_mat3ToQuat(m : mat3x3f) -> vec4f {
    let m00 = m[0].x; let m01 = m[1].x; let m02 = m[2].x;
    let m10 = m[0].y; let m11 = m[1].y; let m12 = m[2].y;
    let m20 = m[0].z; let m21 = m[1].z; let m22 = m[2].z;
    let trace = m00 + m11 + m22;
    var q : vec4f;
    if (trace > 0.0) {
        let s = sqrt(trace + 1.0) * 2.0;
        q = vec4f((m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s);
    } else if (m00 > m11 && m00 > m22) {
        let s = sqrt(max(1.0 + m00 - m11 - m22, 1e-8)) * 2.0;
        q = vec4f(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
    } else if (m11 > m22) {
        let s = sqrt(max(1.0 + m11 - m00 - m22, 1e-8)) * 2.0;
        q = vec4f((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
    } else {
        let s = sqrt(max(1.0 + m22 - m00 - m11, 1e-8)) * 2.0;
        q = vec4f((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
    }
    let len = length(q);
    return select(vec4f(0.0, 0.0, 0.0, 1.0), q / len, len > 1e-6);
}

@compute @workgroup_size(64)
fn cs_anim_hierarchy(
    @builtin(workgroup_id) wid : vec3u,
    @builtin(local_invocation_id) lid : vec3u
) {
    let instIdx = wid.x;
    if (instIdx >= uAnimHier.instanceCount) {
        return;
    }

    let inst = animInstances[instIdx];
    let boneCount = inst.boneCount;
    let skinOff = inst.skinOffset;
    let skelOff = inst.skeletonOffset;
    let validInst = (boneCount > 0u) && (skinOff != ENGINE_INVALID_ID);

    // 1. 按拓扑深度 depth=0..uAnimHier.maxDepth（uniform 循环边界）逐层计算模型空间全局矩阵
    for (var d : u32 = 0u; d <= uAnimHier.maxDepth; d++) {
        if (validInst && d <= inst.maxDepth) {
            for (var b : u32 = lid.x; b < boneCount; b += 64u) {
                let boneMeta = skeletonBones[skelOff + b];
                if (boneMeta.depth == d) {
                    let lp = localBonePoses[skinOff + b];
                    let localMat = engine_composeTRS(lp.pos, lp.rot, lp.scale);
                    var globalMat = localMat;
                    if (boneMeta.parentIndex != ENGINE_INVALID_ID) {
                        globalMat = boneMatrices[skinOff + boneMeta.parentIndex] * localMat;
                    }
                    boneMatrices[skinOff + b] = globalMat;
                }
            }
        }
        storageBarrier();
    }

    // 2. BoneSocket 挂点回写（无 SpringBone 实例直接在此完成；含 SpringBone 实例延后至 TransformUpdate + Spring 之后执行）
    let hasSpring = (inst.flags & ANIM_FLAG_HAS_SPRING) != 0u;
    if (uAnimHier.socketCount > 0u) {
        if (validInst && !hasSpring) {
            for (var s : u32 = lid.x; s < uAnimHier.socketCount; s += 64u) {
                let sock = boneSockets[s];
                if (sock.animIdx == instIdx && sock.boneIndex < boneCount && sock.targetNodeId != ENGINE_INVALID_ID) {
                    let boneGlobal = boneMatrices[skinOff + sock.boneIndex];
                    let offsetMat = engine_composeTRS(sock.localOffsetPos, sock.localOffsetRot, vec3f(1.0));
                    let finalMat = boneGlobal * offsetMat;

                    let sx = max(length(finalMat[0].xyz), 1e-6);
                    let sy = max(length(finalMat[1].xyz), 1e-6);
                    let sz = max(length(finalMat[2].xyz), 1e-6);
                    let rotMat = mat3x3f(finalMat[0].xyz / sx, finalMat[1].xyz / sy, finalMat[2].xyz / sz);

                    let tid = sock.targetNodeId;
                    nodes[tid].localPos = finalMat[3].xyz;
                    nodes[tid].localRot = engine_mat3ToQuat(rotMat);
                    nodes[tid].localScale = vec3f(sx, sy, sz);
                    nodes[tid].flags |= NODE_FLAG_LOCAL_DIRTY;
                }
            }
        }
        storageBarrier();
    }

    // 3. 乘以逆绑定矩阵 (IBM) 得到最终蒙皮矩阵（含 SpringBone 实例留到 cs_anim_finalize 处理）
    if (validInst && !hasSpring) {
        for (var b : u32 = lid.x; b < boneCount; b += 64u) {
            let boneMeta = skeletonBones[skelOff + b];
            boneMatrices[skinOff + b] = boneMatrices[skinOff + b] * boneMeta.inverseBindMatrix;
        }
    }
}
`;
}

export function buildAnimSpringWGSL() {
  return /* wgsl */ `
${SceneNodeSchema.wgsl}

${SkeletonBoneMetaSchema.wgsl}

${LocalBonePoseSchema.wgsl}

${AnimInstanceSchema.wgsl}

${SpringChainMetaSchema.wgsl}

${SpringBoneMetaSchema.wgsl}

${SpringBoneStateSchema.wgsl}

${COMMON_MATH_WGSL}

struct AnimSpringParams {
    chainCount      : u32,
    pad0            : u32,
    deltaTime       : f32,
    sceneTime       : f32,
    gravity         : vec3f,
    pad1            : f32,
    windDirAndSpeed : vec4f,
};

@group(0) @binding(0) var<uniform> uSpring : AnimSpringParams;
@group(0) @binding(1) var<storage, read> animInstances : array<AnimInstance>;
@group(0) @binding(2) var<storage, read> skeletonBones : array<SkeletonBoneMeta>;
@group(0) @binding(3) var<storage, read> localBonePoses : array<LocalBonePose>;
@group(0) @binding(4) var<storage, read_write> boneMatrices : array<mat4x4f>;
@group(0) @binding(5) var<storage, read> nodes : array<SceneNode>;
@group(0) @binding(6) var<storage, read> springChains : array<SpringChainMeta>;
@group(0) @binding(7) var<storage, read> springBones : array<SpringBoneMeta>;
@group(0) @binding(8) var<storage, read_write> springStates : array<SpringBoneState>;

fn engine_nlerpQuat(a : vec4f, bIn : vec4f, t : f32) -> vec4f {
    var b = bIn;
    if (dot(a, b) < 0.0) {
        b = -b;
    }
    let q = mix(a, b, t);
    let len = length(q);
    return select(vec4f(0.0, 0.0, 0.0, 1.0), q / len, len > 1e-6);
}

fn engine_quatFromAxisAngle(axis : vec3f, angleRad : f32) -> vec4f {
    let half = angleRad * 0.5;
    return vec4f(axis * sin(half), cos(half));
}

fn engine_quatRotateVec(q : vec4f, v : vec3f) -> vec3f {
    let t = 2.0 * cross(q.xyz, v);
    return v + q.w * t + cross(q.xyz, t);
}

fn engine_quatFromTo(fromIn : vec3f, toIn : vec3f) -> vec4f {
    let d = clamp(dot(fromIn, toIn), -1.0, 1.0);
    if (d > 0.99999) {
        return vec4f(0.0, 0.0, 0.0, 1.0);
    }
    if (d < -0.99999) {
        var ortho = cross(vec3f(1.0, 0.0, 0.0), fromIn);
        if (dot(ortho, ortho) < 1e-6) {
            ortho = cross(vec3f(0.0, 1.0, 0.0), fromIn);
        }
        return vec4f(normalize(ortho), 0.0);
    }
    let c = cross(fromIn, toIn);
    let s = sqrt((1.0 + d) * 2.0);
    let invS = 1.0 / max(s, 1e-6);
    let q = vec4f(c * invS, s * 0.5);
    return normalize(q);
}

fn engine_invertMat3(m : mat3x3f) -> mat3x3f {
    let c0 = cross(m[1], m[2]);
    let c1 = cross(m[2], m[0]);
    let c2 = cross(m[0], m[1]);
    let det = dot(m[0], c0);
    if (abs(det) < 1e-8) {
        return mat3x3f(
            vec3f(1.0, 0.0, 0.0),
            vec3f(0.0, 1.0, 0.0),
            vec3f(0.0, 0.0, 1.0)
        );
    }
    let invDet = 1.0 / det;
    return mat3x3f(
        vec3f(c0.x, c1.x, c2.x) * invDet,
        vec3f(c0.y, c1.y, c2.y) * invDet,
        vec3f(c0.z, c1.z, c2.z) * invDet
    );
}

fn engine_invertAffineMat4(m : mat4x4f) -> mat4x4f {
    let m3 = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
    let inv3 = engine_invertMat3(m3);
    let invT = -(inv3 * m[3].xyz);
    return mat4x4f(
        vec4f(inv3[0], 0.0),
        vec4f(inv3[1], 0.0),
        vec4f(inv3[2], 0.0),
        vec4f(invT, 1.0)
    );
}

@compute @workgroup_size(64)
fn cs_anim_spring(
    @builtin(global_invocation_id) gid : vec3u
) {
    let chainIdx = gid.x;
    if (chainIdx >= uSpring.chainCount) {
        return;
    }

    let chain = springChains[chainIdx];
    let inst = animInstances[chain.animIdx];
    if (inst.boneCount == 0u || inst.skinOffset == ENGINE_INVALID_ID || chain.boneCount == 0u) {
        return;
    }

    let skinOff = inst.skinOffset;
    let skelOff = inst.skeletonOffset;

    var rootWorldMat = mat4x4f(
        vec4f(1.0, 0.0, 0.0, 0.0),
        vec4f(0.0, 1.0, 0.0, 0.0),
        vec4f(0.0, 0.0, 1.0, 0.0),
        vec4f(0.0, 0.0, 0.0, 1.0)
    );
    if (inst.nodeId != ENGINE_INVALID_ID) {
        let rootNode = nodes[inst.nodeId];
        rootWorldMat = rootNode.worldMatrix;
        if (length(rootWorldMat[0].xyz) < 1e-5) {
            rootWorldMat = engine_composeTRS(rootNode.localPos, rootNode.localRot, rootNode.localScale);
        }
    }
    let invRootWorld = engine_invertAffineMat4(rootWorldMat);

    let dtSafe = clamp(uSpring.deltaTime, 0.0, 0.05);
    let substeps = select(1u, 2u, dtSafe > 0.02);
    let dtSub = dtSafe / f32(substeps);
    let dtSub2 = dtSub * dtSub;
    let retain = pow(clamp(1.0 - chain.drag, 0.0, 1.0), dtSub * 60.0);
    let kStiff = chain.stiffness * chain.stiffness * 360.0;
    let cosMax = cos(clamp(chain.maxAngleRad, 0.0, ENGINE_PI));
    let blendW = clamp(chain.weight, 0.0, 1.0);
    let forceReset = (chain.flags & 1u) != 0u;

    for (var k : u32 = 0u; k < chain.boneCount; k++) {
        let stateIdx = chain.boneStart + k;
        let sb = springBones[stateIdx];
        if (sb.boneIndex >= inst.boneCount) {
            continue;
        }

        let boneMeta = skeletonBones[skelOff + sb.boneIndex];
        let lp = localBonePoses[skinOff + sb.boneIndex];
        let localMat = engine_composeTRS(lp.pos, lp.rot, lp.scale);
        var curModelMat = localMat;
        if (boneMeta.parentIndex != ENGINE_INVALID_ID) {
            curModelMat = boneMatrices[skinOff + boneMeta.parentIndex] * localMat;
        }

        let curWorldMat = rootWorldMat * curModelMat;
        let headWorldPos = curWorldMat[3].xyz;

        var localTail = sb.tailOffset;
        if (sb.childBoneIndex != ENGINE_INVALID_ID && sb.childBoneIndex < inst.boneCount) {
            localTail = localBonePoses[skinOff + sb.childBoneIndex].pos;
        }
        let targetWorldPos = (curWorldMat * vec4f(localTail, 1.0)).xyz;
        let animVec = targetWorldPos - headWorldPos;
        let segLen = length(animVec);
        if (segLen < 1e-5) {
            boneMatrices[skinOff + sb.boneIndex] = curModelMat;
            continue;
        }
        let animDir = animVec / segLen;

        var st = springStates[stateIdx];
        let snapDist = max(1.5, segLen * 12.0);
        if (st.initialized == 0u || forceReset || length(targetWorldPos - st.currWorldPos) > snapDist) {
            st.prevWorldPos = targetWorldPos;
            st.currWorldPos = targetWorldPos;
            st.initialized = 1u;
            st.pad0 = 0.0;
        } else if (dtSafe > 1e-6) {
            let gust = 0.65 + 0.35 * sin(uSpring.sceneTime * 2.1 + f32(k) * 0.65 + headWorldPos.x * 0.8 + headWorldPos.z * 0.6);
            let windVec = uSpring.windDirAndSpeed.xyz * (uSpring.windDirAndSpeed.w * sb.windScale * gust);
            let extAccel = uSpring.gravity * sb.gravityScale + windVec;

            var prevPos = st.prevWorldPos;
            var currPos = st.currWorldPos;

            for (var sub : u32 = 0u; sub < substeps; sub++) {
                let vel = (currPos - prevPos) * retain;
                let pull = (targetWorldPos - currPos) * kStiff * dtSub2;
                var nextPos = currPos + vel + pull + extAccel * dtSub2;

                let toNext = nextPos - headWorldPos;
                let toNextLen = length(toNext);
                if (toNextLen > 1e-6) {
                    nextPos = headWorldPos + (toNext / toNextLen) * segLen;
                } else {
                    nextPos = targetWorldPos;
                }

                var simDir = normalize(nextPos - headWorldPos);
                let cosA = dot(animDir, simDir);
                if (cosA < cosMax) {
                    let axis = cross(animDir, simDir);
                    let axisLen = length(axis);
                    if (axisLen > 1e-6) {
                        let qClamp = engine_quatFromAxisAngle(axis / axisLen, chain.maxAngleRad);
                        simDir = engine_quatRotateVec(qClamp, animDir);
                        nextPos = headWorldPos + simDir * segLen;
                    }
                }

                prevPos = currPos;
                currPos = nextPos;
            }

            st.prevWorldPos = prevPos;
            st.currWorldPos = currPos;
        }

        springStates[stateIdx] = st;

        let simDelta = st.currWorldPos - headWorldPos;
        let simLen = length(simDelta);
        if (simLen > 1e-6 && blendW > 1e-5) {
            let simDirFinal = simDelta / simLen;
            let qSwingFull = engine_quatFromTo(animDir, simDirFinal);
            let qSwing = engine_nlerpQuat(vec4f(0.0, 0.0, 0.0, 1.0), qSwingFull, blendW);
            let swingMat3 = engine_quatToMat3(qSwing);
            let curRotScale = mat3x3f(curWorldMat[0].xyz, curWorldMat[1].xyz, curWorldMat[2].xyz);
            let newRotScale = swingMat3 * curRotScale;
            let newWorldMat = mat4x4f(
                vec4f(newRotScale[0], 0.0),
                vec4f(newRotScale[1], 0.0),
                vec4f(newRotScale[2], 0.0),
                vec4f(headWorldPos, 1.0)
            );
            boneMatrices[skinOff + sb.boneIndex] = invRootWorld * newWorldMat;
        } else {
            boneMatrices[skinOff + sb.boneIndex] = curModelMat;
        }
    }
}
`;
}

export function buildAnimFinalizeWGSL() {
  return /* wgsl */ `
${SceneNodeSchema.wgsl}

${SkeletonBoneMetaSchema.wgsl}

${AnimInstanceSchema.wgsl}

${BoneSocketSchema.wgsl}

${COMMON_MATH_WGSL}

${ANIM_FLAG_HAS_SPRING_WGSL}

struct AnimFinalizeParams {
    instanceCount : u32,
    socketCount   : u32,
    pad0          : u32,
    pad1          : u32,
};

@group(0) @binding(0) var<uniform> uAnimFin : AnimFinalizeParams;
@group(0) @binding(1) var<storage, read> animInstances : array<AnimInstance>;
@group(0) @binding(2) var<storage, read> skeletonBones : array<SkeletonBoneMeta>;
@group(0) @binding(3) var<storage, read_write> boneMatrices : array<mat4x4f>;
@group(0) @binding(4) var<storage, read> boneSockets : array<BoneSocket>;
@group(0) @binding(5) var<storage, read_write> nodes : array<SceneNode>;

fn engine_mat3ToQuat(m : mat3x3f) -> vec4f {
    let m00 = m[0].x; let m01 = m[1].x; let m02 = m[2].x;
    let m10 = m[0].y; let m11 = m[1].y; let m12 = m[2].y;
    let m20 = m[0].z; let m21 = m[1].z; let m22 = m[2].z;
    let trace = m00 + m11 + m22;
    var q : vec4f;
    if (trace > 0.0) {
        let s = sqrt(trace + 1.0) * 2.0;
        q = vec4f((m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s);
    } else if (m00 > m11 && m00 > m22) {
        let s = sqrt(max(1.0 + m00 - m11 - m22, 1e-8)) * 2.0;
        q = vec4f(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
    } else if (m11 > m22) {
        let s = sqrt(max(1.0 + m11 - m00 - m22, 1e-8)) * 2.0;
        q = vec4f((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
    } else {
        let s = sqrt(max(1.0 + m22 - m00 - m11, 1e-8)) * 2.0;
        q = vec4f((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
    }
    let len = length(q);
    return select(vec4f(0.0, 0.0, 0.0, 1.0), q / len, len > 1e-6);
}

@compute @workgroup_size(64)
fn cs_anim_finalize(
    @builtin(workgroup_id) wid : vec3u,
    @builtin(local_invocation_id) lid : vec3u
) {
    let instIdx = wid.x;
    if (instIdx >= uAnimFin.instanceCount) {
        return;
    }

    let inst = animInstances[instIdx];
    let hasSpring = (inst.flags & ANIM_FLAG_HAS_SPRING) != 0u;
    let boneCount = inst.boneCount;
    let skinOff = inst.skinOffset;
    let skelOff = inst.skeletonOffset;
    let validInst = hasSpring && (boneCount > 0u) && (skinOff != ENGINE_INVALID_ID);

    if (uAnimFin.socketCount > 0u) {
        if (validInst) {
            for (var s : u32 = lid.x; s < uAnimFin.socketCount; s += 64u) {
                let sock = boneSockets[s];
                if (sock.animIdx == instIdx && sock.boneIndex < boneCount && sock.targetNodeId != ENGINE_INVALID_ID) {
                    let boneGlobal = boneMatrices[skinOff + sock.boneIndex];
                    let offsetMat = engine_composeTRS(sock.localOffsetPos, sock.localOffsetRot, vec3f(1.0));
                    let finalMat = boneGlobal * offsetMat;

                    let sx = max(length(finalMat[0].xyz), 1e-6);
                    let sy = max(length(finalMat[1].xyz), 1e-6);
                    let sz = max(length(finalMat[2].xyz), 1e-6);
                    let rotMat = mat3x3f(finalMat[0].xyz / sx, finalMat[1].xyz / sy, finalMat[2].xyz / sz);

                    let tid = sock.targetNodeId;
                    nodes[tid].localPos = finalMat[3].xyz;
                    nodes[tid].localRot = engine_mat3ToQuat(rotMat);
                    nodes[tid].localScale = vec3f(sx, sy, sz);
                    nodes[tid].flags |= NODE_FLAG_LOCAL_DIRTY;
                }
            }
        }
        storageBarrier();
    }

    if (validInst) {
        for (var b : u32 = lid.x; b < boneCount; b += 64u) {
            let boneMeta = skeletonBones[skelOff + b];
            boneMatrices[skinOff + b] = boneMatrices[skinOff + b] * boneMeta.inverseBindMatrix;
        }
    }
}
`;
}
