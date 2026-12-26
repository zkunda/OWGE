/**
 * WebGPU 设备、交换链与 AI 友好诊断封装层。
 */

export class GPUContext {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {GPUAdapter} adapter
   * @param {GPUDevice} device
   * @param {GPUCanvasContext} context
   * @param {GPUTextureFormat} presentationFormat
   */
  constructor(canvas, adapter, device, context, presentationFormat) {
    this.canvas = canvas;
    this.adapter = adapter;
    this.device = device;
    this.context = context;
    this.presentationFormat = presentationFormat;
    this.supportsIndirectFirstInstance = device.features.has('indirect-first-instance');
    this.supportsTimestampQuery = device.features.has('timestamp-query');
    this.supportsASTC = device.features.has('texture-compression-astc');
    this.supportsBC = device.features.has('texture-compression-bc');
    this.firstError = null;
    this.lastError = null;
    this.width = 1;
    this.height = 1;

    this.device.addEventListener('uncapturederror', (event) => {
      const msg = event.error?.message || String(event.error);
      if (!this.firstError) {
        this.firstError = msg;
      }
      this.lastError = msg;
      console.error(`[WebGPU UncapturedError] ${msg}`);
    });

    this.device.lost.then((info) => {
      console.warn(`[WebGPU Device Lost] reason=${info.reason}: ${info.message}`);
    });
  }

  /**
   * 初始化 WebGPU 上下文
   * @param {HTMLCanvasElement} canvas
   */
  static async create(canvas) {
    if (!navigator.gpu) {
      throw new Error('WebGPU is not supported in this browser/Electron runtime.');
    }

    const adapter = await navigator.gpu.requestAdapter({
      powerPreference: 'high-performance',
    });
    if (!adapter) {
      throw new Error('Failed to request WebGPU GPUAdapter.');
    }

    const requiredFeatures = [];
    if (adapter.features.has('timestamp-query')) {
      requiredFeatures.push('timestamp-query');
    }
    if (adapter.features.has('indirect-first-instance')) {
      requiredFeatures.push('indirect-first-instance');
    }
    if (adapter.features.has('texture-compression-astc')) {
      requiredFeatures.push('texture-compression-astc');
    }
    if (adapter.features.has('texture-compression-bc')) {
      requiredFeatures.push('texture-compression-bc');
    }

    const device = await adapter.requestDevice({
      label: 'LastDanceDevice',
      requiredFeatures,
    });

    const context = /** @type {any} */ (canvas.getContext('webgpu'));
    if (!context) {
      throw new Error('Failed to get WebGPU canvas context.');
    }

    const presentationFormat = navigator.gpu.getPreferredCanvasFormat();
    const gpu = new GPUContext(canvas, adapter, device, context, presentationFormat);
    gpu.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
    return gpu;
  }

  /**
   * 调整画布像素尺寸（考虑 DPR）并重新配置 SwapChain
   */
  resize(cssWidth, cssHeight, dpr = window.devicePixelRatio || 1) {
    const width = Math.max(1, Math.floor(cssWidth * dpr));
    const height = Math.max(1, Math.floor(cssHeight * dpr));
    if (this.canvas.width === width && this.canvas.height === height && this.width === width) {
      return false;
    }

    this.canvas.width = width;
    this.canvas.height = height;
    this.width = width;
    this.height = height;

    this.context.configure({
      device: this.device,
      format: this.presentationFormat,
      alphaMode: 'opaque',
    });
    return true;
  }

  /**
   * 编译 WGSL 并在错误时打印带行号源码及分段定位
   * @param {string} label
   * @param {string} code
   * @param {Array<{ name: string, startLine: number, endLine: number }>} [sections]
   */
  async createShaderModule(label, code, sections = null) {
    const module = this.device.createShaderModule({ label, code });
    const info = await module.getCompilationInfo();

    const errors = info.messages.filter((m) => m.type === 'error');
    const warnings = info.messages.filter((m) => m.type === 'warning');

    for (const w of warnings) {
      console.warn(`[WGSL Warning:${label}] line ${w.lineNum}:${w.linePos} ${w.message}`);
    }

    if (errors.length > 0) {
      const lines = code.split('\n');
      const report = errors.map((err) => {
        let sectionTag = '';
        if (sections) {
          const hit = sections.find((s) => err.lineNum >= s.startLine && err.lineNum <= s.endLine);
          if (hit) {
            const localLine = err.lineNum - hit.startLine + 1;
            sectionTag = ` [${hit.name} line ${localLine}]`;
          }
        }
        const from = Math.max(0, err.lineNum - 4);
        const to = Math.min(lines.length, err.lineNum + 3);
        const snippet = lines
          .slice(from, to)
          .map((text, idx) => {
            const ln = from + idx + 1;
            const mark = ln === err.lineNum ? '>>>' : '   ';
            return `${mark} ${String(ln).padStart(4, ' ')} | ${text}`;
          })
          .join('\n');

        return `Error at line ${err.lineNum}:${err.linePos}${sectionTag}: ${err.message}\n${snippet}`;
      }).join('\n\n');

      const fullMsg = `[WGSL Compile Error: ${label}]\n${report}`;
      this.lastError = fullMsg;
      console.error(fullMsg);
      throw new Error(fullMsg);
    }

    return module;
  }

  /**
   * 同步包裹一段 GPU 创建或 Pass 录制，精确记录首个带标签的 Validation Error
   * @template T
   * @param {string} label
   * @param {() => T} fn
   * @returns {T}
   */
  trackValidation(label, fn) {
    this.device.pushErrorScope('validation');
    try {
      return fn();
    } finally {
      this.device.popErrorScope().then((err) => {
        if (err) {
          const msg = `[${label}] ${err.message}`;
          if (!this.firstError) this.firstError = msg;
          this.lastError = msg;
          console.error(`[WebGPU Validation:${label}] ${err.message}`);
        }
      });
    }
  }

  /**
   * 包装一段 GPU 命令录制作精确 Validation Error 检查
   * @template T
   * @param {string} label
   * @param {() => T | Promise<T>} fn
   * @returns {Promise<T>}
   */
  async withValidationScope(label, fn) {
    this.device.pushErrorScope('validation');
    try {
      return await fn();
    } finally {
      const err = await this.device.popErrorScope();
      if (err) {
        const msg = `[WebGPU Validation:${label}] ${err.message}`;
        this.lastError = msg;
        console.error(msg);
      }
    }
  }
}
