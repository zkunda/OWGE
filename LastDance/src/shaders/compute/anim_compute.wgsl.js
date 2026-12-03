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
} from '../../rhi/StructSchema.js';
import { COMMON_MATH_WGSL } from '../common/math.wgsl.js';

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
    if (inst.clipAId != ENGINE_INVALID_ID) {
        pose = engine_sampleClipPose(inst.clipAId, inst.clipATime, boneIdx);
    } else {
        let boneMeta = skeletonBones[inst.skeletonOffset + boneIdx];
        pose.pos = boneMeta.restPos;
        pose.pad0 = 0.0;
        pose.rot = boneMeta.restRot;
        pose.scale = boneMeta.restScale;
        pose.pad1 = 0.0;
    }

    // 主通道 A -> B 动作淡入淡出混合
    if (inst.clipBId != ENGINE_INVALID_ID && inst.blendWeight > 1e-4) {
        let w = clamp(inst.blendWeight, 0.0, 1.0);
        let poseB = engine_sampleClipPose(inst.clipBId, inst.clipBTime, boneIdx);
        pose.pos = mix(pose.pos, poseB.pos, w);
        pose.rot = engine_nlerpQuat(pose.rot, poseB.rot, w);
        pose.scale = mix(pose.scale, poseB.scale, w);
    }

    // 叠加层动作混合（如上半身独立动作）
    if (inst.layerClipId != ENGINE_INVALID_ID && inst.layerWeight > 1e-4) {
        let lw = clamp(inst.layerWeight, 0.0, 1.0);
        let poseL = engine_sampleClipPose(inst.layerClipId, inst.layerTime, boneIdx);
        pose.pos = mix(pose.pos, poseL.pos, lw);
        pose.rot = engine_nlerpQuat(pose.rot, poseL.rot, lw);
        pose.scale = mix(pose.scale, poseL.scale, lw);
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

    // 2. BoneSocket 挂点回写（在乘 IBM 之前读取骨骼模型空间全局矩阵，写入挂点子节点局部 TRS）
    if (uAnimHier.socketCount > 0u) {
        if (validInst) {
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

    // 3. 乘以逆绑定矩阵 (IBM) 得到最终蒙皮矩阵
    if (validInst) {
        for (var b : u32 = lid.x; b < boneCount; b += 64u) {
            let boneMeta = skeletonBones[skelOff + b];
            boneMatrices[skinOff + b] = boneMatrices[skinOff + b] * boneMeta.inverseBindMatrix;
        }
    }
}
`;
}
