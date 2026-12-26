/**
 * 轻量 WGSL / JS 内存布局单点真源定义工具。
 * 从同一份字段声明按 WGSL 对齐规则自动生成：
 * - WGSL `struct` 源码字符串
 * - JS 侧 byteSize / offsets / f32Offsets / u32Offsets / i32Offsets
 */

const WGSL_TYPES = {
  f32:     { align: 4,  size: 4,  kind: 'f32' },
  u32:     { align: 4,  size: 4,  kind: 'u32' },
  i32:     { align: 4,  size: 4,  kind: 'i32' },
  vec2f:   { align: 8,  size: 8,  kind: 'f32' },
  vec2u:   { align: 8,  size: 8,  kind: 'u32' },
  vec2i:   { align: 8,  size: 8,  kind: 'i32' },
  vec3f:   { align: 16, size: 12, kind: 'f32' },
  vec3u:   { align: 16, size: 12, kind: 'u32' },
  vec3i:   { align: 16, size: 12, kind: 'i32' },
  vec4f:   { align: 16, size: 16, kind: 'f32' },
  vec4u:   { align: 16, size: 16, kind: 'u32' },
  vec4i:   { align: 16, size: 16, kind: 'i32' },
  mat3x3f: { align: 16, size: 48, kind: 'f32' },
  mat4x4f: { align: 16, size: 64, kind: 'f32' },
};

function alignUp(value, align) {
  return Math.ceil(value / align) * align;
}

/**
 * 定义与 WGSL 严格对齐的结构体 Schema。
 * @param {string} name 结构体名称
 * @param {Array<[string, keyof typeof WGSL_TYPES]>} fields 字段列表 `[fieldName, wgslType]`
 * @param {{ padTo16?: boolean }} [options]
 */
export function defineStruct(name, fields, options = {}) {
  const { padTo16 = true } = options;

  let cursor = 0;
  let maxAlign = 4;
  let paddingBytes = 0;

  const offsets = Object.create(null);
  const f32Offsets = Object.create(null);
  const u32Offsets = Object.create(null);
  const i32Offsets = Object.create(null);
  const fieldMeta = [];
  const wgslLines = [`struct ${name} {`];

  for (const [fieldName, wgslType] of fields) {
    const spec = WGSL_TYPES[wgslType];
    if (!spec) {
      throw new Error(`[StructSchema] Unsupported WGSL type "${wgslType}" in ${name}.${fieldName}`);
    }

    const alignedOffset = alignUp(cursor, spec.align);
    if (alignedOffset > cursor) {
      paddingBytes += alignedOffset - cursor;
    }

    offsets[fieldName] = alignedOffset;
    f32Offsets[fieldName] = alignedOffset >>> 2;
    u32Offsets[fieldName] = alignedOffset >>> 2;
    i32Offsets[fieldName] = alignedOffset >>> 2;

    fieldMeta.push({
      name: fieldName,
      type: wgslType,
      offset: alignedOffset,
      size: spec.size,
      align: spec.align,
      kind: spec.kind,
    });

    wgslLines.push(`    ${fieldName} : ${wgslType},`);
    cursor = alignedOffset + spec.size;
    if (spec.align > maxAlign) maxAlign = spec.align;
  }

  const structAlign = padTo16 ? Math.max(maxAlign, 16) : maxAlign;
  const byteSize = alignUp(cursor, structAlign);
  if (byteSize > cursor) {
    paddingBytes += byteSize - cursor;
  }

  wgslLines.push('};');

  return Object.freeze({
    name,
    byteSize,
    u32Length: byteSize >>> 2,
    f32Length: byteSize >>> 2,
    structAlign,
    paddingBytes,
    offsets: Object.freeze(offsets),
    f32Offsets: Object.freeze(f32Offsets),
    u32Offsets: Object.freeze(u32Offsets),
    i32Offsets: Object.freeze(i32Offsets),
    fields: Object.freeze(fieldMeta),
    wgsl: wgslLines.join('\n'),

    createArray(count = 1) {
      const buffer = new ArrayBuffer(byteSize * count);
      return {
        buffer,
        f32: new Float32Array(buffer),
        u32: new Uint32Array(buffer),
        i32: new Int32Array(buffer),
      };
    },
  });
}

/**
 * 第一层（@group(0)）：全引擎全局 Uniform（所有 Scene / Camera / Pass 共享）
 */
export const EngineUniformSchema = defineStruct('EngineUniforms', [
  ['time', 'f32'],
  ['deltaTime', 'f32'],
  ['frameId', 'u32'],
  ['debugMode', 'u32'],
]);

/**
 * 第二层（@group(1)）：单 Scene 独享 Uniform（该 Scene 下所有 SceneNode / 材质 / 灯光 / 粒子共享）
 */
export const SceneUniformSchema = defineStruct('SceneUniforms', [
  ['sceneTime', 'f32'],
  ['sceneDeltaTime', 'f32'],
  ['ambientIntensity', 'f32'],
  ['viewCount', 'u32'],
  ['ambientColor', 'vec3f'],
  ['bucketCount', 'u32'],
  ['gravity', 'vec3f'],
  ['activePageCount', 'u32'],
  ['windDirAndSpeed', 'vec4f'],
  ['custom0', 'vec4f'],
  ['custom1', 'vec4f'],
  ['pointLightCount', 'u32'],
  ['pad0', 'u32'],
  ['pad1', 'u32'],
  ['pad2', 'u32'],
]);

export const ViewUniformSchema = defineStruct('ViewUniforms', [
  ['view', 'mat4x4f'],
  ['proj', 'mat4x4f'],
  ['viewProj', 'mat4x4f'],
  ['invViewProj', 'mat4x4f'],
  ['invProj', 'mat4x4f'],
  ['position', 'vec3f'],
  ['near', 'f32'],
  ['far', 'f32'],
  ['viewId', 'u32'],
  ['isShadow', 'u32'],
  ['pad0', 'u32'],
]);

// 兼容 Phase 1 测试名
export const CameraUniformSchema = ViewUniformSchema;

export const SceneNodeSchema = defineStruct('SceneNode', [
  ['worldMatrix', 'mat4x4f'],
  ['localPos', 'vec3f'],
  ['parentIndex', 'u32'],
  ['localRot', 'vec4f'],
  ['localScale', 'vec3f'],
  ['flags', 'u32'],
  ['localBounds', 'vec4f'],
  ['meshId', 'u32'],
  ['materialId', 'u32'],
  ['bucketId', 'u32'],
  ['lastUpdatedFrame', 'u32'],
  ['skinOffset', 'u32'],
  ['animFlags', 'u32'],
  ['custom0', 'u32'],
  ['custom1', 'u32'],
]);

export const NodePatchSchema = defineStruct('NodePatch', [
  ['localPos', 'vec3f'],
  ['nodeId', 'u32'],
  ['localRot', 'vec4f'],
  ['localScale', 'vec3f'],
  ['parentIndex', 'u32'],
  ['localBounds', 'vec4f'],
  ['flags', 'u32'],
  ['meshId', 'u32'],
  ['materialId', 'u32'],
  ['bucketId', 'u32'],
  ['skinOffset', 'u32'],
  ['animFlags', 'u32'],
  ['custom0', 'u32'],
  ['custom1', 'u32'],
]);

export const MaterialDataSchema = defineStruct('MaterialData', [
  ['baseColor', 'vec4f'],
  ['emissive', 'vec3f'],
  ['metallic', 'f32'],
  ['roughness', 'f32'],
  ['ao', 'f32'],
  ['alphaCutoff', 'f32'],
  ['shadingModelId', 'u32'],
  ['uvOffsetScale', 'vec4f'],
  ['uvRotation', 'f32'],
  ['normalScale', 'f32'],
  ['pad0', 'u32'],
  ['pad1', 'u32'],
  ['custom0', 'vec4f'],
  ['custom1', 'vec4f'],
]);

export const FrustumSchema = defineStruct('Frustum', [
  ['p0', 'vec4f'],
  ['p1', 'vec4f'],
  ['p2', 'vec4f'],
  ['p3', 'vec4f'],
  ['p4', 'vec4f'],
  ['p5', 'vec4f'],
]);

export const PointLightSchema = defineStruct('PointLight', [
  ['color', 'vec3f'],
  ['intensity', 'f32'],
  ['localOffset', 'vec3f'],
  ['radius', 'f32'],
  ['nodeId', 'u32'],
  ['flags', 'u32'],
  ['pad0', 'u32'],
  ['pad1', 'u32'],
]);

export const DirectionalLightSchema = defineStruct('DirectionalLight', [
  ['lightViewProj', 'mat4x4f'],
  ['direction', 'vec3f'],
  ['intensity', 'f32'],
  ['color', 'vec3f'],
  ['shadowLayer', 'i32'],
  ['shadowBias', 'f32'],
  ['normalBias', 'f32'],
  ['shadowTexelSize', 'f32'],
  ['pad0', 'f32'],
]);

export const BakeEnvUniformSchema = defineStruct('BakeEnvUniforms', [
  ['skyShL0', 'vec3f'],
  ['bakeLightScale', 'f32'],
  ['skyShL1x', 'vec3f'],
  ['envScale', 'f32'],
  ['skyShL1y', 'vec3f'],
  ['dirBounceScale', 'f32'],
  ['skyShL1z', 'vec3f'],
  ['skyBounceScale', 'f32'],
  ['sunColor', 'vec3f'],
  ['bakeAoRate', 'f32'],
  ['ambientFallback', 'vec3f'],
  ['bakeGiRate', 'f32'],
]);

export const ParticleSchema = defineStruct('Particle', [
  ['position', 'vec3f'],
  ['life', 'f32'],
  ['velocity', 'vec3f'],
  ['maxLife', 'f32'],
  ['originPos', 'vec3f'],
  ['size', 'f32'],
  ['color', 'vec4f'],
  ['custom', 'vec4f'],
  ['rotation', 'f32'],
  ['angularVel', 'f32'],
  ['seed', 'u32'],
  ['flags', 'u32'],
]);

export const EmitterUniformSchema = defineStruct('EmitterData', [
  ['localOffset', 'vec3f'],
  ['nodeId', 'u32'],
  ['targetOffset', 'vec3f'],
  ['targetNodeId', 'u32'],
  ['startColor', 'vec4f'],
  ['endColor', 'vec4f'],
  ['startSize', 'f32'],
  ['endSize', 'f32'],
  ['minLife', 'f32'],
  ['maxLife', 'f32'],
  ['speedMin', 'f32'],
  ['speedMax', 'f32'],
  ['drag', 'f32'],
  ['spreadAngle', 'f32'],
  ['custom0', 'vec4f'],
  ['custom1', 'vec4f'],
  ['spawnCount', 'u32'],
  ['maxParticles', 'u32'],
  ['rngSeed', 'u32'],
  ['softDistance', 'f32'],
]);

export const SkeletonBoneMetaSchema = defineStruct('SkeletonBoneMeta', [
  ['restPos', 'vec3f'],
  ['parentIndex', 'u32'],
  ['restRot', 'vec4f'],
  ['restScale', 'vec3f'],
  ['depth', 'u32'],
  ['inverseBindMatrix', 'mat4x4f'],
]);

export const LocalBonePoseSchema = defineStruct('LocalBonePose', [
  ['pos', 'vec3f'],
  ['pad0', 'f32'],
  ['rot', 'vec4f'],
  ['scale', 'vec3f'],
  ['pad1', 'f32'],
]);

export const AnimInstanceSchema = defineStruct('AnimInstance', [
  ['nodeId', 'u32'],
  ['skeletonOffset', 'u32'],
  ['skinOffset', 'u32'],
  ['flags', 'u32'],
  ['boneCount', 'u32'],
  ['maxDepth', 'u32'],
  ['baseClipCount', 'u32'],
  ['pad0', 'u32'],
  ['clipIds', 'vec4u'],
  ['clipTimes', 'vec4f'],
  ['clipWeights', 'vec4f'],
  ['layerClipId', 'u32'],
  ['layerTime', 'f32'],
  ['layerWeight', 'f32'],
  ['layerMaskOffset', 'u32'],
]);

export const ClipMetaSchema = defineStruct('ClipMeta', [
  ['poseOffset', 'u32'],
  ['frameCount', 'u32'],
  ['alignedBoneCount', 'u32'],
  ['sampleRate', 'f32'],
  ['duration', 'f32'],
  ['flags', 'u32'],
  ['pad0', 'u32'],
  ['pad1', 'u32'],
]);

export const BoneSocketSchema = defineStruct('BoneSocket', [
  ['animIdx', 'u32'],
  ['boneIndex', 'u32'],
  ['targetNodeId', 'u32'],
  ['pad0', 'u32'],
  ['localOffsetPos', 'vec3f'],
  ['pad1', 'f32'],
  ['localOffsetRot', 'vec4f'],
]);

export const SpringChainMetaSchema = defineStruct('SpringChainMeta', [
  ['animIdx', 'u32'],
  ['boneStart', 'u32'],
  ['boneCount', 'u32'],
  ['flags', 'u32'],
  ['weight', 'f32'],
  ['stiffness', 'f32'],
  ['drag', 'f32'],
  ['maxAngleRad', 'f32'],
]);

export const SpringBoneMetaSchema = defineStruct('SpringBoneMeta', [
  ['boneIndex', 'u32'],
  ['childBoneIndex', 'u32'],
  ['gravityScale', 'f32'],
  ['windScale', 'f32'],
  ['tailOffset', 'vec3f'],
  ['radius', 'f32'],
]);

export const SpringBoneStateSchema = defineStruct('SpringBoneState', [
  ['prevWorldPos', 'vec3f'],
  ['initialized', 'u32'],
  ['currWorldPos', 'vec3f'],
  ['pad0', 'f32'],
]);
