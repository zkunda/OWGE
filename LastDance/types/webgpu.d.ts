// Lightweight ambient WebGPU & Electron preload declarations for zero-build JSDoc checkJs

declare var GPUBufferUsage: {
  readonly MAP_READ: number;
  readonly MAP_WRITE: number;
  readonly COPY_SRC: number;
  readonly COPY_DST: number;
  readonly INDEX: number;
  readonly VERTEX: number;
  readonly UNIFORM: number;
  readonly STORAGE: number;
  readonly INDIRECT: number;
  readonly QUERY_RESOLVE: number;
};

declare var GPUTextureUsage: {
  readonly COPY_SRC: number;
  readonly COPY_DST: number;
  readonly TEXTURE_BINDING: number;
  readonly STORAGE_BINDING: number;
  readonly RENDER_ATTACHMENT: number;
};

declare var GPUShaderStage: {
  readonly VERTEX: number;
  readonly FRAGMENT: number;
  readonly COMPUTE: number;
};

declare var GPUMapMode: {
  readonly READ: number;
  readonly WRITE: number;
};

interface GPUQuerySet {
  destroy(): void;
}

interface GPUDevice {
  createQuerySet(desc: {type: 'timestamp'; count: number}): GPUQuerySet;
  queue: any;
  features: Set<string>;
  limits: Record<string, number>;
  createBuffer(desc: any): GPUBuffer;
  createTexture(desc: any): GPUTexture;
  createSampler(desc?: any): GPUSampler;
  createBindGroupLayout(desc: any): GPUBindGroupLayout;
  createPipelineLayout(desc: any): GPUPipelineLayout;
  createBindGroup(desc: any): GPUBindGroup;
  createShaderModule(desc: any): GPUShaderModule;
  createComputePipeline(desc: any): GPUComputePipeline;
  createRenderPipeline(desc: any): GPURenderPipeline;
  createCommandEncoder(desc?: any): GPUCommandEncoder;
  createRenderBundleEncoder(desc: any): GPURenderBundleEncoder;
  pushErrorScope(filter: string): void;
  popErrorScope(): Promise<any>;
  addEventListener(type: string, listener: (e: any) => void): void;
}

interface GPUBuffer {
  size: number;
  destroy(): void;
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
  getMappedRange(offset?: number, size?: number): ArrayBuffer;
  unmap(): void;
}

interface GPUTexture {
  createView(desc?: any): GPUTextureView;
  destroy(): void;
}

interface GPUTextureView {}
interface GPUSampler {}
interface GPUBindGroupLayout {}
interface GPUPipelineLayout {}
interface GPUBindGroup {}
interface GPUShaderModule {
  getCompilationInfo(): Promise<{ messages: Array<{ type: string; lineNum: number; linePos: number; message: string }> }>;
}
interface GPUComputePipeline {
  getBindGroupLayout(index: number): GPUBindGroupLayout;
}
interface GPURenderPipeline {
  getBindGroupLayout(index: number): GPUBindGroupLayout;
}
interface GPUCommandEncoder {
  resolveQuerySet(querySet: GPUQuerySet, first: number, count: number, destination: GPUBuffer, offset: number): void;
  beginComputePass(desc?: any): any;
  beginRenderPass(desc: any): any;
  copyBufferToBuffer(src: GPUBuffer, srcOffset: number, dst: GPUBuffer, dstOffset: number, size: number): void;
  finish(): any;
}
interface GPURenderBundleEncoder {
  setPipeline(pipeline: GPURenderPipeline): void;
  setBindGroup(index: number, bindGroup: GPUBindGroup, dynamicOffsets?: number[]): void;
  setVertexBuffer(slot: number, buffer: GPUBuffer, offset?: number, size?: number): void;
  setIndexBuffer(buffer: GPUBuffer, format: string, offset?: number, size?: number): void;
  drawIndexedIndirect(indirectBuffer: GPUBuffer, indirectOffset: number): void;
  finish(desc?: any): any;
}

interface Navigator {
  readonly gpu?: {
    requestAdapter(options?: any): Promise<any>;
    getPreferredCanvasFormat(): GPUTextureFormat;
  };
}
