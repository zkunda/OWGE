# LastDance `.ktx2` 与通用贴图加载器设计（`KTX2Parser`）

> **定位**：采用 Khronos 开源标准 **`.ktx2`（KTX 2.0）** 替代自定义贴图容器，提供零依赖纯 JS 解析器（[KTX2Parser.js](./src/resource/KTX2Parser.js)）及统一贴图加载管线（[ResourceManager.loadTexture](./src/resource/ResourceManager.js)），同时支持普通图片（`.png` / `.webp` / `.jpg`）解码与 WebGPU Blit Mipmap 生成。

---

## 1. 为什么采用 `.ktx2` + 自研轻量解析器

1. **天然适配 `FileHandle.readRange()` 流式读取**：
   - `.ktx2` 头部固定 **80 B**，紧跟 **`levelCount × 24 B`** 的 Level Index 表（每级记录 `byteOffset`、`byteLength`、`uncompressedByteLength`）；
   - 规范强制 Mip 数据按**从小到大（低清 Mip 在前，高清 Mip 0 在后）**存放，原生满足 Mip Tail 前置与顺序 I/O。
2. **零依赖、无 WASM**：不引入外部 `ktx-parse`（避免必须 `readAll()` 全量读入内存），~200 行纯 JS 即可直接通过 `FileHandle.readRange()` 仅拉取头/索引与指定 Mip 级。
3. **工具链成熟**：直接复用 Khronos `toktx`、RenderDoc 与 glTF 生态，无需自建贴图打包工具。

---

## 2. 二进制布局与支持格式

### 2.1 KTX 2.0 头部与索引解析
- **Magic 校验（12 B）**：`[0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A]`；
- **Fixed Header（80 B）**：解析 `vkFormat`、`pixelWidth`、`pixelHeight`、`pixelDepth`、`layerCount`、`faceCount`、`levelCount`（`0` 归一化为 `1`）与 `supercompressionScheme`（当前仅支持 `0 = NONE`）；
- **Level Index（`levelCount × 24 B`）**：逐级解析 64 位小端偏移与字节数，并按格式块尺寸预计算每级 WebGPU 上传参数：
  - `width = max(1, pixelWidth >> level)`、`height = max(1, pixelHeight >> level)`
  - `blocksX = ceil(width / blockWidth)`、`blocksY = ceil(height / blockHeight)`
  - `copyWidth = blocksX * blockWidth`、`copyHeight = blocksY * blockHeight`（满足 WebGPU 压缩块对齐约束）
  - `bytesPerRow = blocksX * bytesPerBlock`、`rowsPerImage = blocksY`

### 2.2 `VK_FORMAT_TABLE` 支持映射

| VkFormat | WebGPU `GPUTextureFormat` | 块尺寸 | 块字节 | 色彩空间 | 特性要求 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `37` (`R8G8B8A8_UNORM`) | `rgba8unorm` | 1×1 | 4 B | linear | 无 |
| `43` (`R8G8B8A8_SRGB`) | `rgba8unorm-srgb` | 1×1 | 4 B | sRGB | 无 |
| `97` (`R16G16B16A16_SFLOAT`) | `rgba16float` | 1×1 | 8 B | linear | 无 |
| `157` / `158` (`ASTC_4x4_*`) | `astc-4x4-unorm` / `-srgb` | 4×4 | 16 B | linear / sRGB | `texture-compression-astc` |
| `165` / `166` (`ASTC_6x6_*`) | `astc-6x6-unorm` / `-srgb` | 6×6 | 16 B | linear / sRGB | `texture-compression-astc` |
| `171` / `172` (`ASTC_8x8_*`) | `astc-8x8-unorm` / `-srgb` | 8×8 | 16 B | linear / sRGB | `texture-compression-astc` |
| `177` / `178` (`ASTC_10x10_*`) | `astc-10x10-unorm` / `-srgb` | 10×10 | 16 B | linear / sRGB | `texture-compression-astc` |

---

## 3. 流式读取与 `ResourceManager.loadTexture()` 管线

### 3.1 `.ktx2` 加载路径（`_loadKTX2Texture`）
1. 通过 `vfs.resolveHandle(normPath)` 锁定 `FileHandle`；
2. `readKTX2HeaderFromHandle(handle)` 仅调用两次 `readRange`（`[0, 80)` 与 `[80, 80 + levelCount * 24)`），不触发整文件读取；
3. 若格式为 ASTC 且 `!gpu.supportsASTC`，抛出明确异常供上层回退未压缩资产；
4. 创建带 `mipLevelCount: header.levelCount` 的 `GPUTexture`；
5. 按物理存储顺序从最小级（`levelCount - 1`）到最大级（`0`）依次调用 `readKTX2LevelData()` + `queue.writeTexture()` 上传，并统计精确显存字节数 `gpuTextureBytes`。

### 3.2 普通图片加载路径（`_loadImageTexture`：`.png` / `.webp` / `.jpg`）
1. 通过 `handle.readAll()` 读取文件字节；
2. 在后台线程调用 `createImageBitmap(blob, { colorSpaceConversion: 'none' })` 解码；
3. 根据 `colorSpace` 选择 `rgba8unorm-srgb` 或 `rgba8unorm`，通过 `queue.copyExternalImageToTexture` 写入 Mip 0；
4. 若 `mipmapped === true` 且 `mipLevelCount > 1`，调用内置 **全屏三角形 Blit RenderPipeline**（`_generateMipmaps`，按格式惰性编译缓存）逐级降采样生成 Mip `1 .. N-1`（兼容 `rgba8unorm-srgb`，绕开 Compute Storage 限制）。

### 3.3 缓存去重与并发合并
- 所有贴图统一经 `loadSharedTexture()` 进入 `_textureCache`（键规则 `${path}|${colorSpace}|${mipmapped}`，`.ktx2` 自带格式则固定按路径唯一缓存）与 `_pendingTextureLoads` 并发合并表；
- 材质加载时先绑定 `1×1` 占位纹理，异步贴图就绪后调用 `setMaterialTextures()` 热替换并递增 `materialDirtyVersion` 触发 `GPURenderBundle` 重录。

---

## 4. 当前边界与演进方向

- **已支持**：`supercompressionScheme === 0` 的未压缩与原生 ASTC `.ktx2`、全量 Mip 按需 `readRange` 上传、普通图片解码与 GPU Blit Mipmap 生成、显存预算统计与延迟销毁。
- **未来演进**：
  - 按相机距离分阶段升级 `GPUTexture`（先只上传低清 Mip Tail，走近后再 `readRange` 拉取 Mip `0..k` 并 `copyTextureToTexture` 迁移旧 Mip）；
  - 若未来需要单文件跨端转码，可按需接入 BasisU / Zstd 超级压缩解码器。
