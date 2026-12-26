import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { TerrainSystem, TERRAIN_PATCH_STRIDE_F32 } from '../src/scene/TerrainSystem.js';
import {
  buildResetTerrainIndirectWGSL,
  buildTerrainCullingWGSL,
} from '../src/shaders/compute/terrain_cull.wgsl.js';
import { buildTerrainSurfaceWGSL } from '../src/shaders/terrain/terrain_surface.wgsl.js';

// Mock WebGPU constants in Node environment
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 0x04, COPY_DST: 0x02 };
globalThis.GPUBufferUsage ??= { UNIFORM: 0x40, STORAGE: 0x80, COPY_DST: 0x08, VERTEX: 0x20, INDEX: 0x10, INDIRECT: 0x100 };
globalThis.GPUShaderStage ??= { VERTEX: 0x1, FRAGMENT: 0x2, COMPUTE: 0x4 };

function createMockGpu() {
  const writes = [];
  const texWrites = [];
  const device = {
    createTexture(desc) {
      return {
        label: desc.label,
        size: desc.size,
        format: desc.format,
        createView(vdesc) { return { label: vdesc?.label }; },
        destroy() {},
      };
    },
    createBuffer(desc) {
      return { label: desc.label, size: desc.size, destroy() {} };
    },
    queue: {
      writeBuffer(buf, offset, data, dataOff, len) {
        writes.push({ label: buf.label, offset, len: len ?? data.byteLength });
      },
      writeTexture(dst, data, layout, size) {
        texWrites.push({ label: dst.texture.label, origin: dst.origin, size, bytes: data.byteLength });
      },
    },
  };
  return { device, supportsBC: true, writes, texWrites };
}

test('Terrain WGSL shaders compile strings with expected entry points and bindings', () => {
  const resetWgsl = buildResetTerrainIndirectWGSL();
  assert.match(resetWgsl, /fn cs_reset_terrain_indirect/);
  assert.match(resetWgsl, /atomicStore\(&terrainIndirectArgs\[idx\]\.instanceCount, 0u\)/);

  const cullWgsl = buildTerrainCullingWGSL();
  assert.match(cullWgsl, /fn cs_cull_terrain/);
  assert.match(cullWgsl, /terrain_intersectsFrustumAABB/);
  assert.match(cullWgsl, /visibleTerrainIds\[v \* uCull\.maxPatchesPerView \+ localSlot\]/);

  const gbufWgsl = buildTerrainSurfaceWGSL('gbuffer');
  assert.match(gbufWgsl, /fn vs_terrain/);
  assert.match(gbufWgsl, /fn fs_terrain_gbuffer/);
  assert.match(gbufWgsl, /textureSampleGrad\(terrainAlbArray/);
  assert.match(gbufWgsl, /engine_encodeOct\(normalWS\)/);

  const shadowWgsl = buildTerrainSurfaceWGSL('shadow');
  assert.match(shadowWgsl, /fn vs_terrain/);
  assert.match(shadowWgsl, /fn fs_terrain_shadow/);
});

test('TerrainSystem loads KokiriForest_Child terrain.meta.json, resolves sparse inheritance, and updates quadtree', async () => {
  const assetsRoot = path.resolve('/Users/zkunda/Documents/OWGE/projects/ZeldaAnimations/Assets');
  const metaFile = path.join(assetsRoot, 'scenes/KokiriForest_Child/terrain/terrain.meta.json');
  if (!fs.existsSync(metaFile)) {
    return; // Skip if external scene assets are not generated
  }

  const gpu = createMockGpu();
  const resources = {
    vfs: {
      async readAll(logicalPath) {
        const rel = logicalPath.replace(/^\/+/, '');
        return new Uint8Array(fs.readFileSync(path.join(assetsRoot, rel)));
      },
    },
  };

  const terrain = new TerrainSystem(gpu, resources, {
    meta: '/scenes/KokiriForest_Child/terrain/terrain.meta.json',
    castShadow: true,
    gridSegments: 32,
    splitFactor: 2.2,
  });
  await terrain.load();

  assert.equal(terrain.ready, true);
  assert.equal(terrain.nodeById.size, 411);
  assert.equal(terrain.rootNode.id, '1000000000');
  assert.equal(terrain.heightPool.has('1000000000'), true);
  assert.equal(terrain.materialPool.has('1000000000'), true);

  // Check sparse inheritance on a LOD 5 node (which has mate but inherits hght from ancestor)
  const lod5Node = [...terrain.nodeById.values()].find((n) => n.lod === 5);
  assert.ok(lod5Node);
  assert.ok(lod5Node.hghtSource && lod5Node.hghtSource.scale < 1.0);
  assert.ok(lod5Node.mateSource && lod5Node.mateSource.key === lod5Node.id);

  // Frame 1 update near Kokiri Village center (-4, 118, 12)
  const cam = { eyePos: new Float32Array([-4.0, 118.0, 12.0]) };
  terrain.update(cam);
  assert.ok(terrain.activePatchCount >= 1);

  // Let async streaming finish a few rounds and verify subdivision happens
  for (let step = 0; step < 6; step++) {
    await new Promise((r) => setTimeout(r, 15));
    terrain.update(cam);
  }
  assert.ok(terrain.activePatchCount > 1, `Expected quadtree subdivision, got ${terrain.activePatchCount} patches`);

  // Verify packed AABB and castShadow flag in staging buffer
  const minX = terrain.patchesStagingF32[0];
  const maxX = terrain.patchesStagingF32[4];
  assert.ok(maxX > minX, 'Valid AABB X bounds');
  const flags = terrain.patchesStagingU32[23];
  assert.equal((flags >> 8) & 1, 1, 'castShadow bit set');

  terrain.dispose();
});

test('TerrainSystem deduplicates pendingUploads and prevents active-slot LRU thrashing', async () => {
  const gpu = { device: {}, supportsBC: true };
  const fetchCounts = new Map();
  const terrain = new TerrainSystem(gpu, { vfs: {} }, {
    metaPath: '/mock/terrain.meta.json',
    maxConcurrentLoads: 8,
    maxUploadsPerFrame: 2,
  });

  // 构造最小模拟池：容量 3（1 pinned + 2 非 pinned）
  const makeMiniPool = (label, capacity) => {
    const slots = Array.from({ length: capacity }, () => ({ key: null, lastUsedFrame: -1, pinned: false }));
    const keyToSlot = new Map();
    return {
      label,
      capacity,
      slots,
      keyToSlot,
      has(k) { return keyToSlot.has(k); },
      getSlot(k, f) {
        const idx = keyToSlot.get(k);
        if (idx !== undefined) { slots[idx].lastUsedFrame = f; return idx; }
        return -1;
      },
      hasColdSlot(f) {
        for (const s of slots) {
          if (s.key === null) return true;
          if (!s.pinned && s.lastUsedFrame < f - 2) return true;
        }
        return false;
      },
      upload(k, _px, f, pinned = false) {
        if (keyToSlot.has(k)) return keyToSlot.get(k);
        let idx = slots.findIndex((s) => s.key === null);
        if (idx < 0) {
          let oldest = Infinity;
          for (let i = 0; i < slots.length; i++) {
            if (!slots[i].pinned && slots[i].lastUsedFrame < oldest) {
              oldest = slots[i].lastUsedFrame;
              idx = i;
            }
          }
          if (idx < 0 || oldest >= f - 2) return -1;
          keyToSlot.delete(slots[idx].key);
        }
        slots[idx] = { key: k, lastUsedFrame: f, pinned };
        keyToSlot.set(k, idx);
        return idx;
      },
    };
  };

  const pool = makeMiniPool('TestGiPool', 3);
  pool.upload('root', new Uint8Array(4), 1, true);

  terrain._fetchKtx2Mip0 = async (p) => {
    fetchCounts.set(p, (fetchCounts.get(p) || 0) + 1);
    return new Uint8Array(4);
  };

  // 1. 同一批 4 个瓦片在下载完成但尚未 upload 期间连续多帧入队：绝不重复下载
  terrain._frameId = 10;
  for (let i = 0; i < 4; i++) terrain._enqueueLoad(pool, `/t_${i}.ktx2`, `k_${i}`, i);
  terrain._pumpStreaming();
  await Promise.resolve();
  await Promise.resolve();

  // 此时 4 个结果都在 _pendingUploads 中，下一帧再次入队不应重复 fetch
  terrain._frameId = 11;
  for (let i = 0; i < 4; i++) terrain._enqueueLoad(pool, `/t_${i}.ktx2`, `k_${i}`, i);
  terrain._pumpStreaming();
  await Promise.resolve();

  for (let i = 0; i < 4; i++) {
    assert.equal(fetchCounts.get(`/t_${i}.ktx2`), 1, `tile ${i} must only be fetched once while pending upload`);
  }

  // 2. 池满且所有槽位均在近 2 帧活跃使用：hasColdSlot 返回 false，不再入队也不踢活跃槽位
  terrain._frameId = 12;
  terrain._pumpStreaming(); // 完成上传 k_0, k_1 填满全部 3 槽
  pool.getSlot('k_0', 12);
  pool.getSlot('k_1', 12);
  assert.equal(pool.hasColdSlot(12), false);
  terrain._enqueueLoad(pool, '/t_overflow.ktx2', 'k_overflow', 1);
  terrain._pumpStreaming();
  assert.equal(fetchCounts.has('/t_overflow.ktx2'), false);
});
