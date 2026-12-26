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
