import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8, STORAGE: 128 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2, RENDER_ATTACHMENT: 16 };

import { MemoryFileSystem } from '../src/resource/VirtualFileSystem.js';
import {
  KTX2_MAGIC,
  KTX2_HEADER_BYTE_SIZE,
  KTX2_LEVEL_INDEX_ENTRY_SIZE,
  parseKTX2Header,
  readKTX2HeaderFromHandle,
  readKTX2LevelData,
} from '../src/resource/KTX2Parser.js';
import { ResourceManager } from '../src/resource/ResourceManager.js';

/**
 * 构造符合 Khronos KTX 2.0 规范的测试用 .ktx2 二进制缓冲（Mip 从小到大排列）
 */
function buildTestKTX2({ vkFormat, width, height, mipPayloads }) {
  const levelCount = mipPayloads.length;
  const headerAndIndexSize = KTX2_HEADER_BYTE_SIZE + levelCount * KTX2_LEVEL_INDEX_ENTRY_SIZE;

  // 按 KTX2 规范：最小 Mip（level = levelCount - 1）存放在最前面，Mip 0 放在最后面
  const offsets = new Array(levelCount);
  let cursor = headerAndIndexSize;
  for (let level = levelCount - 1; level >= 0; level--) {
    offsets[level] = cursor;
    cursor += mipPayloads[level].byteLength;
  }

  const out = new Uint8Array(cursor);
  out.set(KTX2_MAGIC, 0);

  const view = new DataView(out.buffer);
  view.setUint32(12, vkFormat, true);
  view.setUint32(16, 1, true); // typeSize
  view.setUint32(20, width, true);
  view.setUint32(24, height, true);
  view.setUint32(28, 0, true); // pixelDepth
  view.setUint32(32, 0, true); // layerCount
  view.setUint32(36, 1, true); // faceCount
  view.setUint32(40, levelCount, true);
  view.setUint32(44, 0, true); // supercompressionScheme = NONE

  for (let level = 0; level < levelCount; level++) {
    const base = KTX2_HEADER_BYTE_SIZE + level * KTX2_LEVEL_INDEX_ENTRY_SIZE;
    const len = mipPayloads[level].byteLength;
    view.setUint32(base + 0, offsets[level] >>> 0, true);
    view.setUint32(base + 4, Math.floor(offsets[level] / 4294967296), true);
    view.setUint32(base + 8, len >>> 0, true);
    view.setUint32(base + 12, 0, true);
    view.setUint32(base + 16, len >>> 0, true);
    view.setUint32(base + 20, 0, true);
    out.set(mipPayloads[level], offsets[level]);
  }

  return out;
}

function createMockGPU({ supportsASTC = true } = {}) {
  const writes = [];
  const createdTextures = [];
  let texId = 0;

  const device = {
    features: new Set(supportsASTC ? ['texture-compression-astc'] : []),
    createBindGroupLayout: (desc) => ({ ...desc }),
    createSampler: (desc) => ({ ...desc }),
    createBuffer: (desc) => ({ ...desc, destroy: () => {} }),
    createTexture: (desc) => {
      const t = {
        id: ++texId,
        ...desc,
        createView: () => ({ textureId: texId, format: desc.format }),
        destroy: () => {},
      };
      createdTextures.push(t);
      return t;
    },
    queue: {
      writeBuffer: () => {},
      writeTexture: (dst, data, layout, size) => {
        writes.push({
          label: dst.texture.label,
          mipLevel: dst.mipLevel ?? 0,
          byteLength: data.byteLength,
          firstByte: data[0],
          bytesPerRow: layout.bytesPerRow,
          rowsPerImage: layout.rowsPerImage,
          size,
        });
      },
      onSubmittedWorkDone: () => Promise.resolve(),
    },
  };

  return {
    gpu: { device, supportsASTC, supportsIndirectFirstInstance: true },
    writes,
    createdTextures,
  };
}

test('KTX2Parser parses header & level index via FileHandle.readRange without calling readAll', async () => {
  // 4x4 RGBA8_SRGB (vkFormat = 43) with 3 mips: 4x4 (64 B), 2x2 (16 B), 1x1 (4 B)
  const mip0 = new Uint8Array(64).fill(0xAA);
  const mip1 = new Uint8Array(16).fill(0xBB);
  const mip2 = new Uint8Array(4).fill(0xCC);
  const ktx2Bytes = buildTestKTX2({ vkFormat: 43, width: 4, height: 4, mipPayloads: [mip0, mip1, mip2] });

  const headerSync = parseKTX2Header(ktx2Bytes);
  assert.equal(headerSync.formatInfo.gpuFormat, 'rgba8unorm-srgb');
  assert.equal(headerSync.levelCount, 3);
  assert.equal(headerSync.levels[0].bytesPerRow, 16);
  assert.equal(headerSync.levels[2].width, 1);

  const memFS = new MemoryFileSystem('ktx2-test');
  memFS.setFile('/textures/albedo.ktx2', ktx2Bytes);

  let readAllCalled = 0;
  let readRangeCalls = 0;
  const spyProvider = {
    has: (p) => memFS.has(p),
    stat: (p) => memFS.stat(p),
    readAll: async (p) => {
      readAllCalled++;
      return memFS.readAll(p);
    },
    readRange: async (p, off, len) => {
      readRangeCalls++;
      return memFS.readRange(p, off, len);
    },
  };

  const rm = new ResourceManager(createMockGPU().gpu);
  rm.vfs.mount('/', spyProvider);

  const handle = rm.vfs.resolveHandle('/textures/albedo.ktx2');
  const header = await readKTX2HeaderFromHandle(handle);
  assert.equal(readAllCalled, 0);
  assert.equal(readRangeCalls, 2); // 80 B header + 72 B level index
  assert.equal(header.levels[1].width, 2);

  const level1Data = new Uint8Array(await readKTX2LevelData(handle, header, 1));
  assert.equal(level1Data.byteLength, 16);
  assert.equal(level1Data[0], 0xBB);
});

test('ResourceManager.loadTexture streams KTX2 mips, deduplicates concurrent loads, and checks ASTC support', async () => {
  // 8x8 ASTC 4x4 sRGB (vkFormat = 158):
  // Mip 0: 8x8 -> 2x2 blocks -> 64 B
  // Mip 1: 4x4 -> 1x1 block  -> 16 B
  // Mip 2: 2x2 -> 1x1 block  -> 16 B (copySize must be block-aligned 4x4)
  const astcBytes = buildTestKTX2({
    vkFormat: 158,
    width: 8,
    height: 8,
    mipPayloads: [
      new Uint8Array(64).fill(0x11),
      new Uint8Array(16).fill(0x22),
      new Uint8Array(16).fill(0x33),
    ],
  });

  const memFS = new MemoryFileSystem('astc-test');
  memFS.setFile('/textures/brick_astc.ktx2', astcBytes);

  // 1. Supported ASTC device
  const { gpu, writes } = createMockGPU({ supportsASTC: true });
  const rm = new ResourceManager(gpu);
  rm.init();
  rm.vfs.mount('/', memFS);

  const [t1, t2] = await Promise.all([
    rm.loadTexture('/textures/brick_astc.ktx2'),
    rm.loadTexture('/textures/brick_astc.ktx2'),
  ]);
  assert.equal(t1, t2);
  assert.equal(t1.format, 'astc-4x4-unorm-srgb');
  assert.equal(t1.width, 8);
  assert.equal(t1.height, 8);
  assert.equal(t1.byteSize, 96);

  // Filter out default 1x1 solid textures created during rm.init()
  const brickWrites = writes.filter((w) => w.label === '/textures/brick_astc.ktx2');
  assert.equal(brickWrites.length, 3);
  // Uploaded from smallest mip (2) to largest mip (0)
  assert.deepEqual(brickWrites.map((w) => w.mipLevel), [2, 1, 0]);
  assert.deepEqual(brickWrites[0].size, [4, 4, 1]); // 2x2 rounded up to 4x4 block
  assert.equal(brickWrites[0].firstByte, 0x33);
  assert.deepEqual(brickWrites[2].size, [8, 8, 1]);
  assert.equal(brickWrites[2].bytesPerRow, 32);
  assert.equal(brickWrites[2].firstByte, 0x11);

  // 2. Unsupported ASTC device rejects clearly
  const noAstc = createMockGPU({ supportsASTC: false });
  const rmNoAstc = new ResourceManager(noAstc.gpu);
  rmNoAstc.init();
  rmNoAstc.vfs.mount('/', memFS);
  await assert.rejects(
    () => rmNoAstc.loadTexture('/textures/brick_astc.ktx2'),
    /does not support ASTC/
  );
});
