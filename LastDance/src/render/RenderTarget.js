/**
 * RenderTarget：离屏渲染目标纹理封装（可供辅助相机渲染后再被 UI/画中画/后处理采样）。
 */

export class RenderTarget {
  /**
   * @param {import('../rhi/GPUContext.js').GPUContext} gpu
   * @param {{ label?: string, width: number, height: number, format?: GPUTextureFormat }} options
   */
  constructor(gpu, { label = 'OffscreenRT', width, height, format = gpu.presentationFormat }) {
    this.gpu = gpu;
    this.label = label;
    this.format = format;
    this.width = 0;
    this.height = 0;
    this.texture = null;
    this.view = null;
    this.resize(width, height);
  }

  resize(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (this.width === w && this.height === h && this.texture) {
      return false;
    }

    this.texture?.destroy();
    this.width = w;
    this.height = h;
    this.texture = this.gpu.device.createTexture({
      label: this.label,
      size: [w, h],
      format: this.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.view = this.texture.createView();
    return true;
  }

  dispose() {
    this.texture?.destroy();
    this.texture = null;
    this.view = null;
  }
}
