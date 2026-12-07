/**
 * TextureStore：管理纹理采样器缓存、默认 1x1 占位纹理、KTX2/图像加载、GPU Blit Mipmap 生成与纹理引用计数回收。
 */

import { normalizeLogicalPath } from './VirtualFileSystem.js';
import { readKTX2HeaderFromHandle, readKTX2LevelData } from './KTX2Parser.js';

export class TextureStore {
  /**
   * @param {import('./ResourceManager.js').ResourceManager} rm
   */
  constructor(rm) {
    this.rm = rm;
  }

  /**
   * @param {string} key
   * @param {{ colorSpace?: string, mipmapped?: boolean }} [options]
   */
  makeTextureCacheKey(key, { colorSpace = 'linear', mipmapped = true } = {}) {
    return `${key}|${colorSpace}|${mipmapped ? 'mip' : 'nomip'}`;
  }

  /**
   * 按采样参数缓存并复用 GPUSampler
   */
  getSampler({
    addressModeU = 'repeat',
    addressModeV = 'repeat',
    addressModeW = 'repeat',
    magFilter = 'linear',
    minFilter = 'linear',
    mipmapFilter = 'linear',
    maxAnisotropy = 1,
  } = {}) {
    const rm = this.rm;
    const key = `${addressModeU}:${addressModeV}:${addressModeW}:${magFilter}:${minFilter}:${mipmapFilter}:${maxAnisotropy}`;
    let sampler = rm._samplerCache.get(key);
    if (!sampler) {
      sampler = rm.gpu.device.createSampler({
        label: `Sampler_${key}`,
        addressModeU,
        addressModeV,
        addressModeW,
        magFilter,
        minFilter,
        mipmapFilter,
        maxAnisotropy,
      });
      rm._samplerCache.set(key, sampler);
    }
    return sampler;
  }

  createSolidTexture(label, rgba, format) {
    const { device } = this.rm.gpu;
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
   * 注册受管纹理资源（支持按 key 全局共享、引用计数、字节预算统计与槽位回收）
   */
  registerTexture({
    key = null,
    label = 'Texture',
    texture,
    view = null,
    width = 1,
    height = 1,
    format = 'rgba8unorm',
    byteSize = 0,
    persistent = false,
  }) {
    const rm = this.rm;
    if (key) {
      const existing = rm._textureCache.get(key);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const textureId = rm._freeTextureIds.length > 0 ? rm._freeTextureIds.pop() : rm.textures.length;
    const entry = {
      textureId,
      key,
      label,
      texture,
      view: view || texture.createView(),
      width,
      height,
      format,
      byteSize,
      persistent,
      refCount: 0,
      disposed: false,
    };
    rm.textures[textureId] = entry;
    rm.gpuTextureBytes += byteSize;
    if (key) {
      rm._textureCache.set(key, entry);
    }
    return entry;
  }

  getSharedTexture(key, options) {
    const rm = this.rm;
    const cacheKey = options ? this.makeTextureCacheKey(key, options) : key;
    const hit = rm._textureCache.get(cacheKey);
    return hit && !hit.disposed ? hit : null;
  }

  /**
   * 通过 VFS 加载纹理（支持开源 .ktx2 容器按 Mip readRange 流式上传，以及 PNG/WebP/JPG + GPU Blit Mipmap 生成）
   * @param {string} logicalPath
   * @param {{ colorSpace?: 'linear' | 'srgb', mipmapped?: boolean, persistent?: boolean }} [options]
   */
  async loadTexture(logicalPath, { colorSpace = 'linear', mipmapped = true, persistent = false } = {}) {
    const normPath = normalizeLogicalPath(logicalPath);
    const isKTX2 = normPath.toLowerCase().endsWith('.ktx2');
    const cacheOpts = isKTX2 ? { colorSpace: 'ktx2', mipmapped: true } : { colorSpace, mipmapped };

    return this.loadSharedTexture(normPath, cacheOpts, async () => {
      const handle = this.rm.vfs.resolveHandle(normPath);
      if (!handle) {
        throw new Error(`[ResourceManager] Texture not found in VFS: ${normPath}`);
      }

      if (isKTX2) {
        return this._loadKTX2Texture(normPath, handle, persistent);
      }
      return this._loadImageTexture(normPath, handle, { colorSpace, mipmapped, persistent });
    });
  }

  async _loadKTX2Texture(normPath, handle, persistent) {
    const { gpu } = this.rm;
    const { device } = gpu;
    const header = await readKTX2HeaderFromHandle(handle);
    const { formatInfo } = header;

    if (formatInfo.isASTC && !gpu.supportsASTC) {
      throw new Error(
        `[ResourceManager] Device does not support ASTC texture format "${formatInfo.gpuFormat}" for ${normPath}`
      );
    }

    const texture = device.createTexture({
      label: normPath,
      size: [header.width, header.height, 1],
      mipLevelCount: header.levelCount,
      format: formatInfo.gpuFormat,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });

    let totalBytes = 0;
    for (let level = header.levelCount - 1; level >= 0; level--) {
      const lvl = header.levels[level];
      const buf = await readKTX2LevelData(handle, header, level);
      totalBytes += buf.byteLength;
      device.queue.writeTexture(
        { texture, mipLevel: level },
        new Uint8Array(buf),
        { bytesPerRow: lvl.bytesPerRow, rowsPerImage: lvl.rowsPerImage },
        [lvl.copyWidth, lvl.copyHeight, 1]
      );
    }

    return {
      label: normPath,
      texture,
      width: header.width,
      height: header.height,
      format: formatInfo.gpuFormat,
      byteSize: totalBytes,
      persistent,
    };
  }

  async _loadImageTexture(normPath, handle, { colorSpace, mipmapped, persistent }) {
    const { device } = this.rm.gpu;
    if (typeof createImageBitmap !== 'function') {
      throw new Error(`[ResourceManager] createImageBitmap is unavailable in this environment for ${normPath}`);
    }

    const rawBuf = await handle.readAll();
    const bitmap = await createImageBitmap(new Blob([rawBuf]), { colorSpaceConversion: 'none' });
    const width = bitmap.width;
    const height = bitmap.height;
    const format = colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm';
    const mipLevelCount = mipmapped ? (Math.floor(Math.log2(Math.max(width, height))) + 1) : 1;

    const renderAttachmentFlag = typeof GPUTextureUsage !== 'undefined' && GPUTextureUsage.RENDER_ATTACHMENT
      ? GPUTextureUsage.RENDER_ATTACHMENT
      : 16;

    const texture = device.createTexture({
      label: normPath,
      size: [width, height, 1],
      mipLevelCount,
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | renderAttachmentFlag,
    });

    device.queue.copyExternalImageToTexture(
      { source: bitmap },
      { texture, mipLevel: 0 },
      [width, height]
    );
    if (typeof bitmap.close === 'function') {
      bitmap.close();
    }

    if (mipLevelCount > 1) {
      this._generateMipmaps(texture, format, mipLevelCount);
    }

    let totalBytes = 0;
    let w = width;
    let h = height;
    for (let i = 0; i < mipLevelCount; i++) {
      totalBytes += w * h * 4;
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }

    return {
      label: normPath,
      texture,
      width,
      height,
      format,
      byteSize: totalBytes,
      persistent,
    };
  }

  /**
   * 从浏览器图像源（HTMLCanvasElement / OffscreenCanvas / ImageBitmap / HTMLImageElement）创建受管 GPU 纹理。
   * @param {HTMLCanvasElement | OffscreenCanvas | ImageBitmap | HTMLImageElement} source
   * @param {{
   *   key?: string | null,
   *   label?: string,
   *   colorSpace?: 'linear' | 'srgb',
   *   mipmapped?: boolean,
   *   persistent?: boolean,
   * }} [options]
   */
  createTextureFromSource(
    source,
    { key = null, label = 'SourceTexture', colorSpace = 'srgb', mipmapped = true, persistent = false } = {}
  ) {
    const rm = this.rm;
    const cacheKey = key ? this.makeTextureCacheKey(key, { colorSpace, mipmapped }) : null;
    if (cacheKey) {
      const existing = rm._textureCache.get(cacheKey);
      if (existing && !existing.disposed) {
        return existing;
      }
    }

    const { device } = rm.gpu;
    const width = source.width || source.naturalWidth || 1;
    const height = source.height || source.naturalHeight || 1;
    const format = colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm';
    const mipLevelCount = mipmapped ? (Math.floor(Math.log2(Math.max(width, height))) + 1) : 1;

    const renderAttachmentFlag = typeof GPUTextureUsage !== 'undefined' && GPUTextureUsage.RENDER_ATTACHMENT
      ? GPUTextureUsage.RENDER_ATTACHMENT
      : 16;

    const texture = device.createTexture({
      label,
      size: [width, height, 1],
      mipLevelCount,
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | renderAttachmentFlag,
    });

    device.queue.copyExternalImageToTexture(
      { source },
      { texture, mipLevel: 0 },
      [width, height]
    );

    if (mipLevelCount > 1) {
      this._generateMipmaps(texture, format, mipLevelCount);
    }

    let totalBytes = 0;
    let w = width;
    let h = height;
    for (let i = 0; i < mipLevelCount; i++) {
      totalBytes += w * h * 4;
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }

    return this.registerTexture({
      key: cacheKey,
      label,
      texture,
      width,
      height,
      format,
      byteSize: totalBytes,
      persistent,
    });
  }

  _getMipmapBlitPipeline(format) {
    const rm = this.rm;
    let pipeline = rm._mipmapPipelines.get(format);
    if (pipeline) return pipeline;

    const { device } = rm.gpu;
    if (!rm._mipmapShaderModule) {
      rm._mipmapShaderModule = device.createShaderModule({
        label: 'ResourceManager_MipmapBlit',
        code: /* wgsl */ `
          struct VSOut {
            @builtin(position) pos : vec4f,
            @location(0) uv : vec2f,
          };
          @vertex
          fn vs_main(@builtin(vertex_index) vid : u32) -> VSOut {
            var pos = array<vec2f, 3>(
              vec2f(-1.0, -1.0),
              vec2f( 3.0, -1.0),
              vec2f(-1.0,  3.0)
            );
            var out : VSOut;
            let p = pos[vid];
            out.pos = vec4f(p, 0.0, 1.0);
            out.uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
            return out;
          }
          @group(0) @binding(0) var srcTex : texture_2d<f32>;
          @group(0) @binding(1) var srcSampler : sampler;
          @fragment
          fn fs_main(in : VSOut) -> @location(0) vec4f {
            return textureSample(srcTex, srcSampler, in.uv);
          }
        `,
      });
    }

    if (!rm._mipmapBindGroupLayout) {
      rm._mipmapBindGroupLayout = device.createBindGroupLayout({
        label: 'ResourceManager_MipmapBlit_BGL',
        entries: [
          { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        ],
      });
    }

    const layout = device.createPipelineLayout({
      label: 'ResourceManager_MipmapBlit_PL',
      bindGroupLayouts: [rm._mipmapBindGroupLayout],
    });

    pipeline = device.createRenderPipeline({
      label: `ResourceManager_MipmapBlit_${format}`,
      layout,
      vertex: { module: rm._mipmapShaderModule, entryPoint: 'vs_main' },
      fragment: {
        module: rm._mipmapShaderModule,
        entryPoint: 'fs_main',
        targets: [{ format }],
      },
      primitive: { topology: 'triangle-list' },
    });

    rm._mipmapPipelines.set(format, pipeline);
    return pipeline;
  }

  _generateMipmaps(texture, format, mipLevelCount) {
    const rm = this.rm;
    const { device } = rm.gpu;
    const pipeline = this._getMipmapBlitPipeline(format);
    const sampler = this.getSampler({
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'nearest',
    });

    const encoder = device.createCommandEncoder({ label: 'ResourceManager_GenerateMipmaps' });
    for (let mip = 1; mip < mipLevelCount; mip++) {
      const srcView = texture.createView({ baseMipLevel: mip - 1, mipLevelCount: 1 });
      const dstView = texture.createView({ baseMipLevel: mip, mipLevelCount: 1 });
      const bindGroup = device.createBindGroup({
        layout: rm._mipmapBindGroupLayout,
        entries: [
          { binding: 0, resource: srcView },
          { binding: 1, resource: sampler },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: dstView,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3);
      pass.end();
    }
    device.queue.submit([encoder.finish()]);
  }

  /**
   * 共享异步加载纹理（同键并发请求合并为同一次解码与上传）
   */
  loadSharedTexture(key, options = {}, asyncLoader) {
    const rm = this.rm;
    if (typeof options === 'function') {
      asyncLoader = options;
      options = {};
    }
    const cacheKey = this.makeTextureCacheKey(key, options);
    const cached = rm._textureCache.get(cacheKey);
    if (cached && !cached.disposed) {
      return Promise.resolve(cached);
    }
    const pending = rm._pendingTextureLoads.get(cacheKey);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const result = await asyncLoader(key, options, cacheKey);
      if (result && 'textureId' in result && !result.disposed) {
        if (!result.key) {
          result.key = cacheKey;
          rm._textureCache.set(cacheKey, result);
        }
        return result;
      }
      return this.registerTexture({ ...result, key: cacheKey });
    })().finally(() => {
      rm._pendingTextureLoads.delete(cacheKey);
    });

    rm._pendingTextureLoads.set(cacheKey, promise);
    return promise;
  }

  acquireTexture(texOrId) {
    const entry = typeof texOrId === 'number' ? this.rm.textures[texOrId] : texOrId;
    if (entry && !entry.disposed) {
      entry.refCount++;
    }
    return entry;
  }

  releaseTexture(texOrId, force = false) {
    const rm = this.rm;
    const entry = typeof texOrId === 'number' ? rm.textures[texOrId] : texOrId;
    if (!entry || entry.disposed) return;
    entry.refCount = Math.max(0, entry.refCount - 1);
    if (force || (!entry.persistent && entry.refCount === 0)) {
      entry.disposed = true;
      if (entry.key && rm._textureCache.get(entry.key) === entry) {
        rm._textureCache.delete(entry.key);
      }
      rm.gpuTextureBytes = Math.max(0, rm.gpuTextureBytes - entry.byteSize);
      rm.textures[entry.textureId] = null;
      rm._freeTextureIds.push(entry.textureId);
      if (entry.texture) {
        rm._pendingDestroyResources.push(entry.texture);
      }
    }
  }
}
