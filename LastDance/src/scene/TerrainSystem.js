/**
 * TerrainSystem：OWGE (`LastDance`) 四叉树流式地形管理器（`owge.terrain.v1`）。
 *
 * 职责：
 * - 解析 `terrain.meta.json`（四叉树节点拓扑、精确 `[minY, maxY]`、材质 `uvScale`）
 * - 维护固定显存封顶的 LRU Chunk Pool（`heightPool` / `materialPool` / `aoPool` / `giPool`），
 *   换入瓦片仅调用 `queue.writeTexture(..., origin: [0,0,layer])`，运行期 0 新建纹理、0 重建 BindGroup
 * - 每帧 CPU 遍历四叉树做距离细分（`D_merge = 1.25 * D_split` 防抖）+ 视锥加权 Streaming 调度
 * - 为缺失通道的子节点自动解析最近祖先 `slotId` + 子象限 UV 变换，并计算 4 邻边 `hiatusMask`
 * - 打包活跃叶节点列表上传到 `terrainPatchesBuffer`，供 GPU `cs_cull_terrain` 多视锥精确 AABB 剔除
 */

import { parseKTX2Header } from '../resource/KTX2Parser.js';

export const TERRAIN_PATCH_STRIDE_BYTES = 96; // 6 * vec4
export const TERRAIN_PATCH_STRIDE_F32 = 24;
export const TERRAIN_MAX_PATCHES = 512;
export const TERRAIN_MAX_MATERIALS = 128;

const INVALID_SLOT = 0xFFFF;

/**
 * 固定容量 LRU 纹理池（每个槽位可占 1 / 2 / 6 个连续 Texture2DArray 层）
 */
class TerrainChunkPool {
  /**
   * @param {GPUDevice} device
   * @param {object} opts
   */
  constructor(device, { label, width, height, format, capacity, layersPerSlot = 1, bytesPerRow, rowsPerImage }) {
    this.device = device;
    this.label = label;
    this.width = width;
    this.height = height;
    this.format = format;
    this.capacity = capacity;
    this.layersPerSlot = layersPerSlot;
    this.bytesPerRow = bytesPerRow;
    this.rowsPerImage = rowsPerImage;
    this.byteSize = capacity * layersPerSlot * bytesPerRow * rowsPerImage;

    this.texture = device.createTexture({
      label,
      size: [width, height, capacity * layersPerSlot],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.view = this.texture.createView({
      label: `${label}_View`,
      dimension: '2d-array',
      baseArrayLayer: 0,
      arrayLayerCount: capacity * layersPerSlot,
    });

    /** @type {Array<{ key: string | null, lastUsedFrame: number, pinned: boolean }>} */
    this.slots = Array.from({ length: capacity }, () => ({
      key: null,
      lastUsedFrame: -1,
      pinned: false,
    }));
    /** @type {Map<string, number>} */
    this.keyToSlot = new Map();
  }

  /**
   * 检查池中是否存在空槽或超过冷却期（非近 2 帧活跃使用）的可淘汰槽位，避免活跃叶节点互踢抖动
   * @param {number} frameId
   */
  hasColdSlot(frameId) {
    for (let i = 0; i < this.capacity; i++) {
      const s = this.slots[i];
      if (s.key === null) return true;
      if (!s.pinned && s.lastUsedFrame < frameId - 2) return true;
    }
    return false;
  }

  getSlot(key, frameId) {
    const idx = this.keyToSlot.get(key);
    if (idx !== undefined) {
      this.slots[idx].lastUsedFrame = frameId;
      return idx;
    }
    return -1;
  }

  has(key) {
    return this.keyToSlot.has(key);
  }

  /**
   * 分配（或按 LRU 淘汰）一个槽位并上传像素数据
   * @param {string} key
   * @param {Uint8Array} pixelData
   * @param {number} frameId
   * @param {boolean} [pinned=false]
   * @returns {number}
   */
  upload(key, pixelData, frameId, pinned = false) {
    let slotIdx = this.keyToSlot.get(key);
    if (slotIdx === undefined) {
      // 1. 优先找空槽
      for (let i = 0; i < this.capacity; i++) {
        if (this.slots[i].key === null) {
          slotIdx = i;
          break;
        }
      }
      // 2. 否则按 LRU 淘汰最久未使用的非 pinned 槽位
      if (slotIdx === undefined) {
        let oldestFrame = Infinity;
        let oldestIdx = -1;
        for (let i = 0; i < this.capacity; i++) {
          const s = this.slots[i];
          if (!s.pinned && s.lastUsedFrame < oldestFrame) {
            oldestFrame = s.lastUsedFrame;
            oldestIdx = i;
          }
        }
        if (oldestIdx < 0 || oldestFrame >= frameId - 2) return -1;
        const oldKey = this.slots[oldestIdx].key;
        if (oldKey !== null) this.keyToSlot.delete(oldKey);
        slotIdx = oldestIdx;
      }
      this.slots[slotIdx].key = key;
      this.keyToSlot.set(key, slotIdx);
    }

    this.slots[slotIdx].lastUsedFrame = frameId;
    if (pinned) this.slots[slotIdx].pinned = true;

    this.device.queue.writeTexture(
      { texture: this.texture, mipLevel: 0, origin: [0, 0, slotIdx * this.layersPerSlot] },
      pixelData,
      { offset: 0, bytesPerRow: this.bytesPerRow, rowsPerImage: this.rowsPerImage },
      [this.width, this.height, this.layersPerSlot]
    );
    return slotIdx;
  }

  getGpuMemoryBytes() {
    return (
      (this.heightPool?.byteSize || 0) +
      (this.materialPool?.byteSize || 0) +
      (this.aoPool?.byteSize || 0) +
      (this.giPool?.byteSize || 0)
    );
  }

  dispose() {
    this.texture?.destroy();
    this.keyToSlot.clear();
  }
}

/**
 * 从 4x4 ViewProj 矩阵提取 6 个归一化视锥平面（Gribb-Hartmann，兼容 WebGPU Reversed-Z [1, 0]）
 */
function extractFrustumPlanes(vp, out) {
  // column-major: m[col*4 + row]
  const setPlane = (idx, a, b, c, d) => {
    const len = Math.hypot(a, b, c) || 1.0;
    const o = idx * 4;
    out[o] = a / len;
    out[o + 1] = b / len;
    out[o + 2] = c / len;
    out[o + 3] = d / len;
  };
  // Left:   row3 + row0
  setPlane(0, vp[3] + vp[0], vp[7] + vp[4], vp[11] + vp[8], vp[15] + vp[12]);
  // Right:  row3 - row0
  setPlane(1, vp[3] - vp[0], vp[7] - vp[4], vp[11] - vp[8], vp[15] - vp[12]);
  // Bottom: row3 + row1
  setPlane(2, vp[3] + vp[1], vp[7] + vp[5], vp[11] + vp[9], vp[15] + vp[13]);
  // Top:    row3 - row1
  setPlane(3, vp[3] - vp[1], vp[7] - vp[5], vp[11] - vp[9], vp[15] - vp[13]);
  // Far (z >= 0 in Reversed-Z): row2
  setPlane(4, vp[2], vp[6], vp[10], vp[14]);
  // Near (z <= w in Reversed-Z): row3 - row2
  setPlane(5, vp[3] - vp[2], vp[7] - vp[6], vp[11] - vp[10], vp[15] - vp[14]);
}

function aabbIntersectsFrustum(planes, minX, minY, minZ, maxX, maxY, maxZ) {
  for (let i = 0; i < 6; i++) {
    const o = i * 4;
    const nx = planes[o], ny = planes[o + 1], nz = planes[o + 2], d = planes[o + 3];
    const px = nx >= 0 ? maxX : minX;
    const py = ny >= 0 ? maxY : minY;
    const pz = nz >= 0 ? maxZ : minZ;
    if (nx * px + ny * py + nz * pz + d < 0) return false;
  }
  return true;
}

export class TerrainSystem {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {import('../resource/ResourceManager.js').ResourceManager} resources
   * @param {object} [options]
   */
  constructor(gpu, resources, options = {}) {
    this.gpu = gpu;
    this.resources = resources;
    this.metaPath = options.meta || '';
    this.castShadow = options.castShadow !== false;
    this.gridSegments = options.gridSegments || 32;
    this.splitFactor = options.splitFactor || 2.2;
    this.validUvRatio = options.validUvRatio || [1365.0 / 1368.0, 1365.0 / 1368.0];
    this.maxConcurrentLoads = options.maxConcurrentLoads || 8;
    this.maxUploadsPerFrame = options.maxUploadsPerFrame || 4;
    this.enableBakeLighting = options.enableBakeLighting !== false;

    this.ready = false;
    this.meta = null;
    this.rootNode = null;
    /** @type {Map<string, object>} */
    this.nodeById = new Map();
    this.maxLod = 0;

    this.heightPool = null;
    this.materialPool = null;
    this.aoPool = null;
    this.giPool = null;

    this.paramsBuffer = null;
    this.materialsBuffer = null;
    this.patchesBuffer = null;
    this.patchesStagingF32 = new Float32Array(TERRAIN_MAX_PATCHES * TERRAIN_PATCH_STRIDE_F32);
    this.patchesStagingU32 = new Uint32Array(this.patchesStagingF32.buffer);
    this.activePatchCount = 0;

    this._frameId = 0;
    this._frustumPlanes = new Float32Array(24);
    /** @type {Set<string>} */
    this._inFlight = new Set();
    /** @type {Array<{ pool: TerrainChunkPool, key: string, tag: string, pixelData: Uint8Array, pinned: boolean }>} */
    this._pendingUploads = [];
    /** @type {Set<string>} */
    this._pendingUploadTags = new Set();
    /** @type {Array<{ pool: TerrainChunkPool, path: string, key: string, priority: number, pinned: boolean }>} */
    this._loadQueue = [];
    /** @type {Set<string>} */
    this._queuedKeys = new Set();
    this._activeLeaves = [];
    this._leafSet = new Set();
    this.dataBindGroup = null;
    this.version = 0;
  }

  /**
   * 加载 `terrain.meta.json`，初始化固定 Pool 与 GPU Buffer，并常驻加载 Root 节点
   * @param {string} [metaPath]
   */
  async load(metaPath = this.metaPath) {
    this.metaPath = metaPath;
    const raw = await this.resources.vfs.readAll(metaPath);
    const text = new TextDecoder('utf-8').decode(raw);
    const meta = JSON.parse(text);
    if (meta.format !== 'owge.terrain.v1') {
      throw new Error(`[TerrainSystem] Unsupported terrain format: ${meta.format}`);
    }
    this.meta = meta;
    this.nodeById.clear();
    this.maxLod = 0;

    for (const n of meta.nodes) {
      const half = n.size * 0.5;
      const node = {
        ...n,
        minX: n.center[0] - half,
        maxX: n.center[0] + half,
        minZ: n.center[1] - half,
        maxZ: n.center[1] + half,
        childRefs: [],
        parentRef: null,
        _expanded: false,
      };
      this.nodeById.set(node.id, node);
      if (node.lod > this.maxLod) this.maxLod = node.lod;
    }

    for (const node of this.nodeById.values()) {
      if (node.parent && this.nodeById.has(node.parent)) {
        node.parentRef = this.nodeById.get(node.parent);
      }
      if (Array.isArray(node.children)) {
        for (const cid of node.children) {
          const c = this.nodeById.get(cid);
          if (c) node.childRefs.push(c);
        }
      }
      if (node.lod === 0) this.rootNode = node;
    }

    if (!this.rootNode) {
      throw new Error(`[TerrainSystem] No LOD 0 root node found in ${metaPath}`);
    }

    // 预解析每个节点的通道继承（祖先节点 + 子象限 UV 变换）
    for (const node of this.nodeById.values()) {
      node.hghtSource = this._resolveChannelSource(node, 'hght');
      node.mateSource = this._resolveChannelSource(node, 'mate');
      node.aoSource = this._resolveChannelSource(node, 'ao');
      node.giSource = this._resolveChannelSource(node, 'gi');
    }

    this._initGpuResources();

    // 首屏常驻 Root (LOD 0) 的 hght + mate（以及可选 ao/gi），确保第 1 帧即可完整渲染
    const bootLoads = [];
    if (this.rootNode.hght) {
      bootLoads.push(this._fetchAndUploadImmediate(this.heightPool, this.rootNode.hght, this.rootNode.id, true));
    }
    if (this.rootNode.mate) {
      bootLoads.push(this._fetchAndUploadImmediate(this.materialPool, this.rootNode.mate, this.rootNode.id, true));
    }
    if (this.enableBakeLighting && this.gpu.supportsBC) {
      if (this.rootNode.ao) {
        bootLoads.push(this._fetchAndUploadImmediate(this.aoPool, this.rootNode.ao, this.rootNode.id, true));
      }
      if (this.rootNode.gi) {
        bootLoads.push(this._fetchAndUploadImmediate(this.giPool, this.rootNode.gi, this.rootNode.id, true));
      }
    }
    await Promise.all(bootLoads);

    this.ready = true;
    this.version++;
    return this;
  }

  _resolveChannelSource(node, field) {
    let cur = node;
    while (cur && !cur[field]) {
      cur = cur.parentRef;
    }
    if (!cur) return null;
    // 计算 node 相对祖先 cur 的局部 UV 变换: ancestorUV = localUV * scale + offset
    const scale = node.size / cur.size;
    const offX = (node.minX - cur.minX) / cur.size;
    const offZ = (node.minZ - cur.minZ) / cur.size;
    return {
      sourceNode: cur,
      key: cur.id,
      path: cur[field],
      scale,
      offX,
      offZ,
    };
  }

  _initGpuResources() {
    const { device } = this.gpu;
    const texDim = this.meta.texDim || 260;
    const bcBlocksX = Math.ceil(texDim / 4);
    const bcBlocksY = Math.ceil(texDim / 4);
    const hasBC = this.gpu.supportsBC;

    this.heightPool = new TerrainChunkPool(device, {
      label: `Terrain_${this.meta.name}_HeightPool`,
      width: texDim,
      height: texDim,
      format: 'r16uint',
      capacity: 64,
      layersPerSlot: 1,
      bytesPerRow: texDim * 2,
      rowsPerImage: texDim,
    });

    this.materialPool = new TerrainChunkPool(device, {
      label: `Terrain_${this.meta.name}_MaterialPool`,
      width: texDim,
      height: texDim,
      format: 'rgba8uint',
      capacity: 64,
      layersPerSlot: 2,
      bytesPerRow: texDim * 4,
      rowsPerImage: texDim,
    });

    // 若设备不支持 BC 压缩，退化为 4x4 占位纹理确保 BindGroup 布局合法
    this.aoPool = new TerrainChunkPool(device, hasBC
      ? {
          label: `Terrain_${this.meta.name}_AoPool`,
          width: texDim,
          height: texDim,
          format: 'bc5-rg-unorm',
          capacity: 64,
          layersPerSlot: 1,
          bytesPerRow: bcBlocksX * 16,
          rowsPerImage: bcBlocksY,
        }
      : {
          label: `Terrain_${this.meta.name}_AoFallback`,
          width: 4,
          height: 4,
          format: 'rgba8unorm',
          capacity: 2,
          layersPerSlot: 1,
          bytesPerRow: 16,
          rowsPerImage: 4,
        });

    const maxArrayLayers = device.limits?.maxTextureArrayLayers || 256;
    const giCapacity = Math.min(64, Math.max(2, Math.floor(maxArrayLayers / 6)));
    this.giPool = new TerrainChunkPool(device, hasBC
      ? {
          label: `Terrain_${this.meta.name}_GiPool`,
          width: texDim,
          height: texDim,
          format: 'bc6h-rgb-float',
          capacity: giCapacity,
          layersPerSlot: 6,
          bytesPerRow: bcBlocksX * 16,
          rowsPerImage: bcBlocksY,
        }
      : {
          label: `Terrain_${this.meta.name}_GiFallback`,
          width: 4,
          height: 4,
          format: 'rgba8unorm',
          capacity: 2,
          layersPerSlot: 6,
          bytesPerRow: 16,
          rowsPerImage: 4,
        });

    // TerrainParamsUniform (32 B = 2 * vec4f)
    this.paramsBuffer = device.createBuffer({
      label: `Terrain_${this.meta.name}_Params`,
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._uploadParams();

    // TerrainMaterials (128 * vec4f: uvScaleU, uvScaleV, 0, 0)
    const matData = new Float32Array(TERRAIN_MAX_MATERIALS * 4);
    for (let i = 0; i < TERRAIN_MAX_MATERIALS; i++) {
      matData[i * 4] = 0.25;
      matData[i * 4 + 1] = 0.25;
    }
    for (const m of (this.meta.materials || [])) {
      const idx = m.index | 0;
      if (idx >= 0 && idx < TERRAIN_MAX_MATERIALS) {
        matData[idx * 4] = m.uvScale?.[0] ?? 0.25;
        matData[idx * 4 + 1] = m.uvScale?.[1] ?? 0.25;
      }
    }
    this.materialsBuffer = device.createBuffer({
      label: `Terrain_${this.meta.name}_Materials`,
      size: matData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.materialsBuffer, 0, matData);

    // TerrainPatches Storage Buffer (512 * 96 B = 48 KB)
    this.patchesBuffer = device.createBuffer({
      label: `Terrain_${this.meta.name}_Patches`,
      size: TERRAIN_MAX_PATCHES * TERRAIN_PATCH_STRIDE_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  _uploadParams() {
    if (!this.paramsBuffer || !this.meta) return;
    const data = new Float32Array([
      this.meta.heightScale || 800.0,
      this.meta.texDim || 260,
      this.meta.margin ?? 2,
      this.meta.activeTexels || 256,
      this.gridSegments,
      this.validUvRatio[0],
      this.validUvRatio[1],
      this.enableBakeLighting ? 1.0 : 0.0,
    ]);
    this.gpu.device.queue.writeBuffer(this.paramsBuffer, 0, data);
  }

  async _fetchKtx2Mip0(path) {
    const raw = await this.resources.vfs.readAll(path);
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    const hdr = parseKTX2Header(bytes);
    const lvl = hdr.levels[0];
    return bytes.subarray(lvl.byteOffset, lvl.byteOffset + lvl.byteLength);
  }

  async _fetchAndUploadImmediate(pool, path, key, pinned = false) {
    const pixels = await this._fetchKtx2Mip0(path);
    pool.upload(key, pixels, this._frameId, pinned);
  }

  _enqueueLoad(pool, path, key, priority, pinned = false) {
    if (!path || pool.has(key)) return;
    if (!pinned && !pool.hasColdSlot(this._frameId)) return;
    const tag = `${pool.label}:${key}`;
    if (this._inFlight.has(tag) || this._pendingUploadTags.has(tag) || this._queuedKeys.has(tag)) return;
    this._queuedKeys.add(tag);
    this._loadQueue.push({ pool, path, key, priority, pinned, tag });
  }

  _pumpStreaming() {
    // 1. 先按每帧预算把已下载好的像素写入 GPU Pool
    let uploads = 0;
    while (this._pendingUploads.length > 0 && uploads < this.maxUploadsPerFrame) {
      const item = this._pendingUploads.shift();
      this._pendingUploadTags.delete(item.tag);
      item.pool.upload(item.key, item.pixelData, this._frameId, item.pinned);
      uploads++;
    }

    // 2. 按优先级（越小越优先）发起新的异步读取，带背压保护防止 _pendingUploads 积压
    const maxPendingUploads = this.maxConcurrentLoads * 2;
    if (
      this._loadQueue.length > 0 &&
      this._inFlight.size < this.maxConcurrentLoads &&
      this._pendingUploads.length < maxPendingUploads
    ) {
      this._loadQueue.sort((a, b) => a.priority - b.priority);
      while (
        this._loadQueue.length > 0 &&
        this._inFlight.size < this.maxConcurrentLoads &&
        this._pendingUploads.length < maxPendingUploads
      ) {
        const req = this._loadQueue.shift();
        this._queuedKeys.delete(req.tag);
        if (req.pool.has(req.key) || this._pendingUploadTags.has(req.tag)) continue;
        if (!req.pinned && !req.pool.hasColdSlot(this._frameId)) continue;
        this._inFlight.add(req.tag);
        this._fetchKtx2Mip0(req.path)
          .then((pixelData) => {
            if (req.pool.has(req.key) || this._pendingUploadTags.has(req.tag)) return;
            this._pendingUploadTags.add(req.tag);
            this._pendingUploads.push({
              pool: req.pool,
              key: req.key,
              tag: req.tag,
              pixelData,
              pinned: req.pinned,
            });
          })
          .catch((err) => {
            console.warn(`[TerrainSystem] Failed to stream ${req.path}:`, err);
          })
          .finally(() => {
            this._inFlight.delete(req.tag);
          });
      }
    }
    // 清理本帧未消费的低优请求，下一帧按最新相机位置重排
    this._loadQueue.length = 0;
    this._queuedKeys.clear();
  }

  _nodeBaseReady(node) {
    const hs = node.hghtSource;
    const ms = node.mateSource;
    if (hs && !this.heightPool.has(hs.key)) return false;
    if (ms && !this.materialPool.has(ms.key)) return false;
    return true;
  }

  _requestNodeChannels(node, priority) {
    if (node.hghtSource) {
      this._enqueueLoad(this.heightPool, node.hghtSource.path, node.hghtSource.key, priority);
    }
    if (node.mateSource) {
      this._enqueueLoad(this.materialPool, node.mateSource.path, node.mateSource.key, priority + 0.1);
    }
    if (this.enableBakeLighting && this.gpu.supportsBC) {
      if (node.aoSource) {
        this._enqueueLoad(this.aoPool, node.aoSource.path, node.aoSource.key, priority + 0.2);
      }
      if (node.giSource) {
        this._enqueueLoad(this.giPool, node.giSource.path, node.giSource.key, priority + 0.3);
      }
    }
  }

  _distToNodeAABB(eye, node) {
    const dx = Math.max(node.minX - eye[0], 0, eye[0] - node.maxX);
    const dy = Math.max(node.minY - eye[1], 0, eye[1] - node.maxY);
    const dz = Math.max(node.minZ - eye[2], 0, eye[2] - node.maxZ);
    return Math.hypot(dx, dy, dz);
  }

  _findActiveLeafAt(x, z) {
    let cur = this.rootNode;
    if (!cur || x < cur.minX || x > cur.maxX || z < cur.minZ || z > cur.maxZ) return null;
    while (cur && !this._leafSet.has(cur)) {
      let next = null;
      for (let i = 0; i < cur.childRefs.length; i++) {
        const c = cur.childRefs[i];
        if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ) {
          next = c;
          break;
        }
      }
      if (!next) return cur;
      cur = next;
    }
    return cur;
  }

  /**
   * 每帧更新四叉树细分、Streaming 调度、hiatusMask 并上传活跃叶节点到 GPU
   * @param {{ eyePos: Float32Array | number[], viewProj?: Float32Array }} camera
   */
  update(camera) {
    if (!this.ready || !this.rootNode || !camera?.eyePos) return;
    this._frameId++;
    const frameId = this._frameId;
    const eye = camera.eyePos;
    const vp = camera.viewProjMat || camera.viewProj;
    const hasFrustum = !!(vp && vp.length >= 16);
    if (hasFrustum) {
      extractFrustumPlanes(vp, this._frustumPlanes);
    }

    this._activeLeaves.length = 0;
    this._leafSet.clear();

    const visit = (node) => {
      const inFrustum = !hasFrustum || aabbIntersectsFrustum(
        this._frustumPlanes,
        node.minX, node.minY, node.minZ,
        node.maxX, node.maxY, node.maxZ
      );
      const dist = this._distToNodeAABB(eye, node);
      const dSplit = node.size * this.splitFactor;
      const dMerge = dSplit * 1.25;

      // 视锥外限制到粗 LOD（保留粗块供阴影投射，避免相机背后抢占高清槽位）
      const maxAllowedLod = inFrustum ? this.maxLod : Math.min(2, this.maxLod);
      let wantSplit = false;
      if (node.childRefs.length === 4 && node.lod < maxAllowedLod) {
        wantSplit = node._expanded ? (dist < dMerge) : (dist < dSplit);
      }

      if (wantSplit) {
        const prioBase = (inFrustum ? 0 : 10000) + dist;
        let allChildrenReady = true;
        for (let i = 0; i < 4; i++) {
          const c = node.childRefs[i];
          if (!this._nodeBaseReady(c)) {
            allChildrenReady = false;
            this._requestNodeChannels(c, prioBase + i * 0.01);
          }
        }
        if (allChildrenReady) {
          node._expanded = true;
          for (let i = 0; i < 4; i++) visit(node.childRefs[i]);
          return;
        }
      }

      node._expanded = false;
      // 刷新当前活跃节点所引用槽位的 LRU 时间戳
      if (node.hghtSource) this.heightPool.getSlot(node.hghtSource.key, frameId);
      if (node.mateSource) this.materialPool.getSlot(node.mateSource.key, frameId);
      if (this.enableBakeLighting && this.gpu.supportsBC && inFrustum) {
        if (node.aoSource) {
          if (this.aoPool.getSlot(node.aoSource.key, frameId) < 0) {
            this._enqueueLoad(this.aoPool, node.aoSource.path, node.aoSource.key, dist);
          }
        }
        if (node.giSource) {
          if (this.giPool.getSlot(node.giSource.key, frameId) < 0) {
            this._enqueueLoad(this.giPool, node.giSource.path, node.giSource.key, dist + 0.5);
          }
        }
      }

      if (this._activeLeaves.length < TERRAIN_MAX_PATCHES) {
        this._activeLeaves.push(node);
        this._leafSet.add(node);
      }
    };

    visit(this.rootNode);
    this._pumpStreaming();

    // 打包活跃叶节点（计算 4 邻边 hiatusMask + 写入 patchesStaging）
    const f32 = this.patchesStagingF32;
    const u32 = this.patchesStagingU32;
    const count = this._activeLeaves.length;

    for (let i = 0; i < count; i++) {
      const n = this._activeLeaves[i];
      const eps = Math.max(0.1, n.size * 0.002);
      const cx = n.center[0];
      const cz = n.center[1];

      let hiatusMask = 0;
      const nNegX = this._findActiveLeafAt(n.minX - eps, cz);
      const nPosX = this._findActiveLeafAt(n.maxX + eps, cz);
      const nNegZ = this._findActiveLeafAt(cx, n.minZ - eps);
      const nPosZ = this._findActiveLeafAt(cx, n.maxZ + eps);
      if (nNegX && nNegX.lod < n.lod) hiatusMask |= 1;
      if (nPosX && nPosX.lod < n.lod) hiatusMask |= 2;
      if (nNegZ && nNegZ.lod < n.lod) hiatusMask |= 4;
      if (nPosZ && nPosZ.lod < n.lod) hiatusMask |= 8;

      const hs = n.hghtSource;
      const ms = n.mateSource;

      // 若当前节点的 ao/gi 仍在后台流式加载，自动向上回退到最近已驻留祖先（零黑闪）
      let aoSlot = -1;
      let giSlot = -1;
      let bakeScale = 1.0;
      let bakeOffX = 0.0;
      let bakeOffZ = 0.0;
      if (this.enableBakeLighting && this.gpu.supportsBC) {
        let cur = n;
        while (cur) {
          const aS = cur.ao ? this.aoPool.getSlot(cur.id, frameId) : -1;
          const gS = cur.gi ? this.giPool.getSlot(cur.id, frameId) : -1;
          if (aS >= 0 || gS >= 0) {
            aoSlot = aS;
            giSlot = gS;
            bakeScale = n.size / cur.size;
            bakeOffX = (n.minX - cur.minX) / cur.size;
            bakeOffZ = (n.minZ - cur.minZ) / cur.size;
            break;
          }
          cur = cur.parentRef;
        }
      }

      const hSlot = hs ? Math.max(0, this.heightPool.getSlot(hs.key, frameId)) : 0;
      const mSlot = ms ? Math.max(0, this.materialPool.getSlot(ms.key, frameId)) : 0;

      const b = i * TERRAIN_PATCH_STRIDE_F32;
      // aabbMin (minX, minY, minZ, size)
      f32[b + 0] = n.minX;
      f32[b + 1] = n.minY;
      f32[b + 2] = n.minZ;
      f32[b + 3] = n.size;
      // aabbMax (maxX, maxY, maxZ, lod)
      f32[b + 4] = n.maxX;
      f32[b + 5] = n.maxY;
      f32[b + 6] = n.maxZ;
      f32[b + 7] = n.lod;
      // hghtUv (scale, offX, offZ, 0)
      f32[b + 8] = hs ? hs.scale : 1.0;
      f32[b + 9] = hs ? hs.offX : 0.0;
      f32[b + 10] = hs ? hs.offZ : 0.0;
      f32[b + 11] = 0.0;
      // mateUv (scale, offX, offZ, 0)
      f32[b + 12] = ms ? ms.scale : 1.0;
      f32[b + 13] = ms ? ms.offX : 0.0;
      f32[b + 14] = ms ? ms.offZ : 0.0;
      f32[b + 15] = 0.0;
      // bakeUv (scale, offX, offZ, 0)
      f32[b + 16] = bakeScale;
      f32[b + 17] = bakeOffX;
      f32[b + 18] = bakeOffZ;
      f32[b + 19] = 0.0;
      // slots (hghtSlot, mateSlot, aoSlot | (giSlot << 16), hiatusMask | (castShadow << 8))
      u32[b + 20] = hSlot >>> 0;
      u32[b + 21] = mSlot >>> 0;
      u32[b + 22] = ((aoSlot >= 0 ? aoSlot : INVALID_SLOT) & 0xFFFF)
                  | (((giSlot >= 0 ? giSlot : INVALID_SLOT) & 0xFFFF) << 16);
      u32[b + 23] = (hiatusMask & 0xFF) | ((this.castShadow ? 1 : 0) << 8);
    }

    this.activePatchCount = count;
    if (count > 0) {
      this.gpu.device.queue.writeBuffer(
        this.patchesBuffer,
        0,
        this.patchesStagingF32,
        0,
        count * TERRAIN_PATCH_STRIDE_F32
      );
    }
  }

  getGpuMemoryBytes() {
    return (
      (this.heightPool?.byteSize || 0) +
      (this.materialPool?.byteSize || 0) +
      (this.aoPool?.byteSize || 0) +
      (this.giPool?.byteSize || 0)
    );
  }

  dispose() {
    this._pendingUploads.length = 0;
    this._pendingUploadTags.clear();
    this._loadQueue.length = 0;
    this._queuedKeys.clear();
    this._inFlight.clear();
    this.heightPool?.dispose();
    this.materialPool?.dispose();
    this.aoPool?.dispose();
    this.giPool?.dispose();
    this.paramsBuffer?.destroy();
    this.materialsBuffer?.destroy();
    this.patchesBuffer?.destroy();
    this.ready = false;
  }
}
