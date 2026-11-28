/**
 * ResourceManager：管理跨场景共享的网格与材质资产（DrawBucket 按 Scene 独立管理）。
 */

import { MaterialDataSchema } from '../rhi/StructSchema.js';
import { getSharedLayouts } from '../rhi/SharedLayouts.js';

export const DefaultPBRShader = {
  id: 'default_pbr',
  alphaMask: false,
  doubleSided: false,
};

export class ResourceManager {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   */
  constructor(gpu) {
    this.gpu = gpu;
    this.meshes = [];
    this.materials = [];
  }

  init() {
    const { device } = this.gpu;
    this.materialBindGroupLayout = getSharedLayouts(this.gpu).materialGroup3Layout;

    this.defaultSampler = device.createSampler({
      label: 'DefaultMaterialSampler',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'repeat',
      addressModeV: 'repeat',
    });

    this.defaultTextures = {
      white: this._createSolidTexture('DefaultWhite', [255, 255, 255, 255], 'rgba8unorm-srgb'),
      flatNormal: this._createSolidTexture('DefaultNormal', [128, 128, 255, 255], 'rgba8unorm'),
      mrDefault: this._createSolidTexture('DefaultMR', [255, 255, 255, 255], 'rgba8unorm'),
      black: this._createSolidTexture('DefaultBlack', [0, 0, 0, 255], 'rgba8unorm'),
    };
  }

  _createSolidTexture(label, rgba, format) {
    const { device } = this.gpu;
    const tex = device.createTexture({
      label,
      size: [1, 1],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture(
      { texture: tex },
      new Uint8Array(rgba),
      { bytesPerRow: 4 },
      [1, 1]
    );
    return { texture: tex, view: tex.createView() };
  }

  /**
   * 从独立属性数组构建交错顶点缓冲（固定 48B/顶点：pos3 + norm3 + uv2 + tangent4）
   */
  registerMesh({ label = 'Mesh', positions, normals, uvs, tangents, indices, bounds }) {
    const { device } = this.gpu;
    const vertexCount = positions.length / 3;
    const strideFloats = 12; // 48 bytes
    const interleaved = new Float32Array(vertexCount * strideFloats);

    for (let i = 0; i < vertexCount; i++) {
      const dst = i * strideFloats;
      interleaved[dst + 0] = positions[i * 3 + 0];
      interleaved[dst + 1] = positions[i * 3 + 1];
      interleaved[dst + 2] = positions[i * 3 + 2];

      interleaved[dst + 3] = normals[i * 3 + 0];
      interleaved[dst + 4] = normals[i * 3 + 1];
      interleaved[dst + 5] = normals[i * 3 + 2];

      interleaved[dst + 6] = uvs ? uvs[i * 2 + 0] : 0;
      interleaved[dst + 7] = uvs ? uvs[i * 2 + 1] : 0;

      if (tangents) {
        interleaved[dst + 8]  = tangents[i * 4 + 0];
        interleaved[dst + 9]  = tangents[i * 4 + 1];
        interleaved[dst + 10] = tangents[i * 4 + 2];
        interleaved[dst + 11] = tangents[i * 4 + 3];
      } else {
        interleaved[dst + 8] = 1;
        interleaved[dst + 9] = 0;
        interleaved[dst + 10] = 0;
        interleaved[dst + 11] = 1;
      }
    }

    const vertexBuffer = device.createBuffer({
      label: `${label}_VB`,
      size: interleaved.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(vertexBuffer, 0, interleaved);

    const indexArray = indices instanceof Uint16Array || indices instanceof Uint32Array
      ? indices
      : (vertexCount > 65535 ? new Uint32Array(indices) : new Uint16Array(indices));
    const alignedIndexBytes = Math.ceil(indexArray.byteLength / 4) * 4;
    const indexBuffer = device.createBuffer({
      label: `${label}_IB`,
      size: alignedIndexBytes,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(indexBuffer, 0, indexArray);

    const meshId = this.meshes.length;
    const mesh = {
      meshId,
      label,
      vertexBuffer,
      indexBuffer,
      indexFormat: indexArray instanceof Uint32Array ? 'uint32' : 'uint16',
      indexCount: indexArray.length,
      bounds: bounds || [0, 0, 0, 1],
    };
    this.meshes.push(mesh);
    return mesh;
  }

  createMaterial({
    label = 'Material',
    effect = DefaultPBRShader,
    baseColor = [1, 1, 1, 1],
    emissive = [0, 0, 0],
    metallic = 0.0,
    roughness = 0.5,
    ao = 1.0,
    alphaCutoff = 0.5,
    shadingModelId = 0,
    custom0 = [0, 0, 0, 0],
    custom1 = [0, 0, 0, 0],
    textures = {},
  } = {}) {
    const { device } = this.gpu;
    const materialId = this.materials.length;

    const staging = MaterialDataSchema.createArray(1);
    const uniformBuffer = device.createBuffer({
      label: `${label}_UBO`,
      size: MaterialDataSchema.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const mat = {
      materialId,
      label,
      effect,
      staging,
      uniformBuffer,
      params: { baseColor, emissive, metallic, roughness, ao, alphaCutoff, shadingModelId, custom0, custom1 },
      bindGroup: null,
    };

    this._writeMaterialUniform(mat);

    mat.bindGroup = device.createBindGroup({
      label: `${label}_BindGroup`,
      layout: this.materialBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer } },
        { binding: 1, resource: textures.albedo || this.defaultTextures.white.view },
        { binding: 2, resource: textures.normal || this.defaultTextures.flatNormal.view },
        { binding: 3, resource: textures.mr || this.defaultTextures.mrDefault.view },
        { binding: 4, resource: textures.emissive || this.defaultTextures.white.view },
        { binding: 5, resource: textures.custom0 || this.defaultTextures.black.view },
        { binding: 6, resource: textures.custom1 || this.defaultTextures.black.view },
        { binding: 7, resource: this.defaultSampler },
      ],
    });

    this.materials.push(mat);
    return mat;
  }

  updateMaterial(materialId, patch) {
    const mat = this.materials[materialId];
    if (!mat) return;
    Object.assign(mat.params, patch);
    this._writeMaterialUniform(mat);
  }

  _writeMaterialUniform(mat) {
    const { f32, u32, buffer } = mat.staging;
    const fOff = MaterialDataSchema.f32Offsets;
    const uOff = MaterialDataSchema.u32Offsets;
    const p = mat.params;

    f32.set(p.baseColor, fOff.baseColor);
    f32.set(p.emissive, fOff.emissive);
    f32[fOff.metallic] = p.metallic;
    f32[fOff.roughness] = p.roughness;
    f32[fOff.ao] = p.ao;
    f32[fOff.alphaCutoff] = p.alphaCutoff;
    u32[uOff.shadingModelId] = p.shadingModelId;
    f32.set(p.custom0, fOff.custom0);
    f32.set(p.custom1, fOff.custom1);

    this.gpu.device.queue.writeBuffer(mat.uniformBuffer, 0, buffer);
  }

  dispose() {
    for (const m of this.meshes) {
      m.vertexBuffer.destroy();
      m.indexBuffer.destroy();
    }
    for (const mat of this.materials) {
      mat.uniformBuffer.destroy();
    }
    for (const key of Object.keys(this.defaultTextures)) {
      this.defaultTextures[key].texture.destroy();
    }
  }
}

/**
 * 常用内置几何体构建辅助
 */
export function createBoxMesh(resourceMgr, label = 'UnitBox') {
  const faces = [
    // +Z
    { n: [0, 0, 1], t: [1, 0, 0, 1], p: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
    // -Z
    { n: [0, 0, -1], t: [-1, 0, 0, 1], p: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
    // +Y
    { n: [0, 1, 0], t: [1, 0, 0, 1], p: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]] },
    // -Y
    { n: [0, -1, 0], t: [1, 0, 0, 1], p: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] },
    // +X
    { n: [1, 0, 0], t: [0, 0, -1, 1], p: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]] },
    // -X
    { n: [-1, 0, 0], t: [0, 0, 1, 1], p: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]] },
  ];

  const positions = [];
  const normals = [];
  const uvs = [];
  const tangents = [];
  const indices = [];
  const faceUV = [[0, 1], [1, 1], [1, 0], [0, 0]];

  faces.forEach((f, fi) => {
    const base = fi * 4;
    for (let i = 0; i < 4; i++) {
      positions.push(...f.p[i]);
      normals.push(...f.n);
      uvs.push(...faceUV[i]);
      tangents.push(...f.t);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });

  return resourceMgr.registerMesh({
    label,
    positions,
    normals,
    uvs,
    tangents,
    indices,
    bounds: [0, 0, 0, Math.sqrt(0.75)],
  });
}

export function createSphereMesh(resourceMgr, label = 'UnitSphere', rings = 12, segments = 20) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const tangents = [];
  const indices = [];

  for (let y = 0; y <= rings; y++) {
    const v = y / rings;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let x = 0; x <= segments; x++) {
      const u = x / segments;
      const theta = u * Math.PI * 2;
      const nx = -sinPhi * Math.cos(theta);
      const ny = cosPhi;
      const nz = sinPhi * Math.sin(theta);

      positions.push(nx, ny, nz);
      normals.push(nx, ny, nz);
      uvs.push(u, v);
      tangents.push(Math.sin(theta), 0, Math.cos(theta), 1);
    }
  }

  for (let y = 0; y < rings; y++) {
    for (let x = 0; x < segments; x++) {
      const a = y * (segments + 1) + x;
      const b = a + segments + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  return resourceMgr.registerMesh({
    label,
    positions,
    normals,
    uvs,
    tangents,
    indices,
    bounds: [0, 0, 0, 1.0],
  });
}
