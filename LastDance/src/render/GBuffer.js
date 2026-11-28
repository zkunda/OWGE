/**
 * Thin G-Buffer 与 HDR Light Buffer 管理（按视口尺寸独立实例化，供多相机复用）。
 *
 * 附件总字节/像素 = 4 (RT0) + 4 (RT1) + 4 (RT2) + 8 (HDR) = 20 B <= 32 B WebGPU 默认上限。
 */

export class GBuffer {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {string} [label='Main']
   */
  constructor(gpu, label = 'Main') {
    this.gpu = gpu;
    this.label = label;
    this.width = 0;
    this.height = 0;

    this.rt0Albedo = null;
    this.rt1Normal = null;
    this.rt2PBR = null;
    this.hdrColor = null;
    this.depth = null;

    this.views = {};
    // 由 DeferredRenderer 挂接与当前尺寸匹配的屏幕 BindGroup 缓存
    this.dirLightGroup3 = null;
    this.pointLightGroup3 = null;
    this.postGroup1 = null;
    this.particleViewGroup2 = null;
  }

  resize(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (this.width === w && this.height === h && this.depth) {
      return false;
    }

    this.destroyScreenTextures();
    this.width = w;
    this.height = h;

    const { device } = this.gpu;
    const size = [w, h];
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;

    this.rt0Albedo = device.createTexture({ label: `${this.label}_RT0_AlbedoAO`, size, format: 'rgba8unorm-srgb', usage });
    this.rt1Normal = device.createTexture({ label: `${this.label}_RT1_OctNormal`, size, format: 'rg16float', usage });
    this.rt2PBR = device.createTexture({ label: `${this.label}_RT2_PBRFlags`, size, format: 'rgba8unorm', usage });
    this.hdrColor = device.createTexture({ label: `${this.label}_HDR_Buffer`, size, format: 'rgba16float', usage });
    this.depth = device.createTexture({ label: `${this.label}_DepthReversedZ`, size, format: 'depth32float', usage });

    this.views = {
      rt0: this.rt0Albedo.createView(),
      rt1: this.rt1Normal.createView(),
      rt2: this.rt2PBR.createView(),
      hdr: this.hdrColor.createView(),
      depth: this.depth.createView(),
    };

    // 尺寸变更后失效屏幕 BindGroup 缓存
    this.dirLightGroup3 = null;
    this.pointLightGroup3 = null;
    this.postGroup1 = null;
    this.particleViewGroup2 = null;
    return true;
  }

  destroyScreenTextures() {
    this.rt0Albedo?.destroy();
    this.rt1Normal?.destroy();
    this.rt2PBR?.destroy();
    this.hdrColor?.destroy();
    this.depth?.destroy();
  }

  dispose() {
    this.destroyScreenTextures();
  }
}
