# LastDance ResourceManager 与资产系统设计稿（Draft v1）

> **定位**：为 `LastDance`（“老登引擎”）设计一套同时适配 **移动端浏览器（WebGPU + HTTPS）** 与 **桌面端 Electron** 的分层资产加载与显存管理系统，兼顾零构建原生 ESM 特性、小包高效缓存、开放世界分片加载及与 `GPURenderBundle` 的无缝联动。

---

## 1. 总体分层架构

将“**数据在哪里（VFS / Pak / DB）**”、“**文件如何解包（一级 TOC / 二级 Header）**”与“**GPU 资源如何管理（`GPUTexture` / `Mesh` / `Material` / `RenderBundle` 联动）**”彻底解耦为四层：

```text
┌───────────────────────────────────────────────────────────────────────────┐
│ 4. GPU 资源与材质层 (ResourceManager + DeferredRenderer)                    │
│    - Mesh / Material / Texture 缓存池与引用计数                             │
│    - 1×1 占位纹理 → 异步替换 mat.bindGroup → 联动失效 GPURenderBundle        │
│    - GPU Blit Mipmap 生成器 & Sampler 缓存池                                │
├───────────────────────────────────────────────────────────────────────────┤
│ 3. 资产二级解析层 (Texture / Mesh / GLB / Material Parsers)                │
│    - 开源贴图容器 (.ktx2)：80 B Header + Level Index，原生支持 Mip 按需切片  │
│    - 普通图 (PNG/WebP/JPG -> ImageBitmap) 与压缩块 (仅 ASTC + RGBA8 兜底)     │
├───────────────────────────────────────────────────────────────────────────┤
│ 2. 包与版本缓存层 (ManifestManager + PakCacheDB + PakFileSystem)          │
│    - 根 manifest.json (no-cache) + 嵌套 Sub-Manifest (按地图 Scope 展开)    │
│    - version 主判 + hash 兜底校验，IndexedDB 存 Blob 原子覆盖与孤儿清理     │
│    - 按需 Blob.slice() 局部流式提取，不长期全量常驻 JS 堆内存               │
├───────────────────────────────────────────────────────────────────────────┤
│ 1. 虚拟文件系统层 (VirtualFileSystem / VFS)                                │
│    - 全局覆盖栈 (Overlay Stack: 本地开发目录 / 全局 patch.pak)               │
│    - 最长前缀路由表 (Longest Prefix Walk: O(D) 支持任意深度挂载点)           │
│    - 统一原语: resolveHandle / exists / readAll / readRange / readStream    │
└───────────────────────────────────────────────────────────────────────────┘
```

---

## 2. 虚拟文件系统（VFS）与多层搜索机制

### 2.1 统一 Provider 接口原语
所有文件系统实现（`PakFileSystem`、`HttpFileSystem`、`MemoryFileSystem`、`ElectronLocalFileSystem`）统一暴露：
- `has(logicalPath): true | false | null` 同步返回已知存在、确定缺失、尚待实际读取。HTTP 默认无需清单，只有显式调用 `setIndex/loadIndex` 才切换到限定清单模式。
- `stat(logicalPath): { size: number } | null`
- `readAll(logicalPath): Promise<ArrayBuffer>`
- `readRange(logicalPath, offset, length): Promise<ArrayBuffer>`（**现阶段内存 `.pak` 直接做 `buffer.slice(...)`；保留该原语使上层与未来大包 HTTP Range 完全兼容，零改动迁移**）

### 2.2 双区搜索顺序（全局覆盖 + 最长前缀路由）
避免将几百个小 `.pak` 塞进扁平线性搜索列表，也避免写死路径截断层数：

1. **全局覆盖栈（Global Overlay Stack，通常 1~3 层，高优先级优先）**：
   - 如 `[ElectronLocalDevFS (priority: 1000), global_patch.pak (priority: 999)]`。
   - 用于开发期散文件热替换、紧急全服补丁包。HTTP 兜底仓库默认挂在根前缀并使用低优先级。
2. **最长前缀挂载表（Longest Prefix Walk，`Map<mountPrefix, MountNode[]>`）**：
   - 每个包或子清单在 `manifest` 中显式声明自己的 `mount` 前缀（如 `"/"`、`"/characters/"`、`"/characters/hero_001/"`、`"/maps/forest/trees/"`）。
   - 查找 `/characters/hero_001/textures/albedo.ktx2` 时，使用 `lastIndexOf('/')` 从最深父目录逐级剥离回溯查 `Map`：
     1. `/characters/hero_001/textures/` → 未命中
     2. `/characters/hero_001/` → **命中 `hero_001.pak`**（若找不到或需要继续兜底，再向 `/characters/` → `/` 回溯）
   - 前缀查询次数取决于目录深度 D（通常 2~5 次哈希查询）。候选快照的开销取决于覆盖层和匹配前缀下的挂载数量。

### 2.3 句柄锁定（`FileHandle`）
同一前缀内按 priority 降序查找。一次解析为同一路径捕获候选快照，同一 Provider 只访问一次。跳过明确缺失项，未知项原位保留。普通读取直接 GET，禁止全局预检或并发竞速。仅 HTTP 404/410、文件缺失错误允许继续，取消、网络错误、403、416、5xx 和内容校验失败原样上报。所有候选缺失才返回 VFS 文件不存在错误。

`resolveHandle()` 可返回待解析的 FileHandle。首次读取成功后锁定该 Provider，后续 Range 读取不跨层拼接。多个并发读取共享首次选择结果。同步 `exists()` 只表示已知存在，`stat()` 可返回 null，不跨过未知高优先级来源借用低层元数据。可选 sidecar 使用 `await vfs.existsAsync(path)`，HTTP 按需 HEAD，普通必需资源直接读。

发布清单 `httpAssets` 只配置挂载地址与可选 Batch 参数。客户端不自动下载 `Assets/index.json`。首包按自身挂载优先级参与同一搜索。每个增量文件也从 VFS 顶层重新查找，以基础 KTX2 的描述校验所获版本。

---

## 3. 嵌套 `manifest`、小包版本管理与 `IndexedDB` 缓存

### 3.1 分级嵌套清单（Hierarchical Manifest）
避免单个根 `manifest.json` 随内容增多而膨胀，同时支持跨平台硬件纹理包自动分发：

- **根 `manifest.json`**（HTTP `Cache-Control: no-cache`，客户端 `fetch('./manifest.json', { cache: 'no-cache' })` 每次启动轻量校验）：
  - 存放首屏包（`boot`、`patch`）与各独立地图/模块的 **`submanifest` 占位节点**。
- **子清单（如 `manifests/forest.json`）**：
  - 其 `version` 与 `hash` 记录在父级清单中，因此**子清单自身也走 `IndexedDB` 缓存**；未更新时进入 `forest` 零网络请求。
  - 展开约束：子清单内所有条目的 `mount` 必须以父节点前缀开头，禁止越权覆盖根级资源；同时防循环引用检测。
- **作用域生命周期（`Scope`）**：
  - 支持显式 `await vfs.enterScope('forest')`（切图 Loading 预拉包）与查找时自动惰性展开；
  - 离开地图时调用 `vfs.leaveScope('forest')`，一键卸载该地图挂载的内存 `ArrayBuffer` 与局部包索引（`IndexedDB` 持久化缓存保留，再进图秒级恢复）。

### 3.2 统一压缩纹理策略（仅启用 ASTC）
为精简管线与资产构建，引擎**只启用 `'texture-compression-astc'` 一种压缩纹理扩展**，不维护 BC7 / ETC2 多格式分包：
- **支持 `'texture-compression-astc'` 的设备**（iPhone / Android / Apple Silicon Mac / 支持该扩展的设备）：直接上传 `astc-*` 压缩块；
- **不支持 `'texture-compression-astc'` 的设备**（如部分 Windows NVIDIA / AMD 桌面独显在 WebGPU 下默认仅支持 BC 而不暴露 ASTC 特性）：自动回退到未压缩 `rgba8unorm(-srgb)` 资产或软件解码为 RGBA8，保证全平台可运行且不因强申请特性而初始化失败。

### 3.3 打开 `.pak` 与 `IndexedDB` 原子更新 + 局部流式读取流程
采用 **`version`（主判）+ `hash`（防手误/篡改兜底）**，网络下载采用**小包完整下载（建议 1~5 MB/包）**，但**打开与读取采用 `Blob.slice()` 局部按需流式提取，不长期全量常驻 JS 内存**：

1. **并发去重**：检查 `mountedPaks` / `loadingPromises`，同包并发请求共享同一个 `Promise`。
2. **查 `IndexedDB`**（`DB_NAME = 'LastDance_PakCache'`，`DB_VERSION = 1`，ObjectStore `paks` 以逻辑包名 `name` 为 `keyPath`，存储 `{ name, version, hash, size, updatedAt, blob }`）：
   - 优先对比 `cached.version === entry.version`，再对比 `cached.hash === entry.hash` 及 `cached.blob.size === entry.size`。
   - 全部命中 → 跳过网络下载，直接拿 `cached.blob` 句柄进入第 5 步（不将整包读入 JS 堆）。
3. **未命中重下与校验**：
   - `fetch(`${entry.url}?v=${entry.version}&h=${entry.hash}`)`，通过 `res.body.getReader()` 流式读取（或 `res.blob()`）完成下载，校验字节数、Magic 与可选 SHA-256，组装为 `Blob`。
4. **事务外下载、事务内覆盖**：
   - 下载校验完成后再开 `readwrite` 事务执行 `store.put(...)` 原地覆盖同 `name` 旧记录（并用 `try/catch` 兜底无痕模式或 `QuotaExceededError`，不阻断游戏启动）。
5. **只读 Header/TOC 常驻，Payload 按需 `Blob.slice()` 读取**：
   - 通过 `await blob.slice(0, headerAndTocBytes).arrayBuffer()`（只读几 KB）解析一级 TOC 后，内存中仅保留 `TOC Map` 与 `blob` 引用，**不常驻整包 `ArrayBuffer`**；
   - 后续 `readRange(path, offset, length)` 直接调用 `await blob.slice(entry.offset + offset, entry.offset + offset + length).arrayBuffer()`（或 `.stream()`），仅把当前需要的 Mesh 或 Mip 切片拉入内存，上传 GPU 后即释放。
6. **启动期孤儿清理**：根据最新根/已展开清单，清理 `IndexedDB` 中已下线的废弃包。

---

## 4. `.pak` 一级目录与开源 `.ktx2` 纹理容器规范

### 4.1 `.pak` 一级格式（只管归档，不懂资产类型）
- **设计原则**：极简二进制索引，支持零拷贝切片。
- **结构**：
  - `FileHeader`（32 B）：`magic ('LDPAK\0\0\0')`、`version (u32)`、`flags (u32)`、`entryCount (u32)`、`tocOffset (u32)`、`tocSize (u32)`、`stringPoolOffset (u32)`、`stringPoolSize (u32)`。
  - `TOC Entries[]`：每条记录 `pathOffset (u32)`、`pathLen (u32)`、`dataOffset (u64/u53)`、`rawSize (u32)`、`storedSize (u32)`、`codec (u8: 0=RAW, 1=DEFLATE)`（Payload 起始偏移按 **16 字节对齐**）。
  - `Data Payload`：各资产连续存放。

### 4.2 纹理容器（标准 `.ktx2` / Khronos KTX 2.0）
放弃自定义 `.ldtex`，直接采用 Khronos 开源标准 **`.ktx2`** 作为压缩与预生成 Mipmap 的贴图容器（零依赖纯 JS 解析 Header 与 Level Index）：
- **天然适配 `readRange` 流式读取**：
  - 固定 **80 B Header**（含 `vkFormat`、`pixelWidth`、`pixelHeight`、`levelCount`、`supercompressionScheme`）紧跟 **`levelCount × 24 B` Level Index**（记录每级 Mip 的 `byteOffset`、`byteLength`、`uncompressedByteLength`）。
  - KTX 2.0 规范强制 Mip 数据按 **从小到大（低清 Mip 在前，高清 Mip 0 在后）** 排列，当前加载器按此顺序读完所有层才返回。
- **Web 分档加载**：见 [Texture Streaming 设计与 TODO](./TextureStreaming.md)，包括独立文件、显存替换、可选 Batch 和 IndexedDB 缓存。
- **格式支持范围**：原生映射 `VK_FORMAT_ASTC_*`（ASTC 4×4/6×6/8×8/10×10，UNORM/SRGB）与未压缩 `VK_FORMAT_R8G8B8A8_UNORM/SRGB`、`VK_FORMAT_R16G16B16A16_SFLOAT`。

---

## 5. `ResourceManager` 运行时管线与热替换机制

### 5.1 普通图片解码与 WebGPU Mipmap 生成
- **普通图片（PNG/JPG/WebP）**：
  - 使用 `createImageBitmap(blob, { colorSpaceConversion: 'none' })` 在浏览器后台线程解码（避免主线程卡顿）；
  - 通过 `device.queue.copyExternalImageToTexture` 写入 Mip 0（`GPUTextureUsage` 需包含 `TEXTURE_BINDING | COPY_DST | RENDER_ATTACHMENT`）。
- **WebGPU Mipmap Blit 生成器**：
  - WebGPU 无内置 `generateMipmap()`，且 `rgba8unorm-srgb` **不允许作为 Compute `STORAGE_BINDING`**；
  - 因此由 `ResourceManager` 预编译一套基于 **Render Pass 全屏三角形双线性降采样（Blit RenderPipeline）** 的 Mipmap 生成器，在 `Mip 0` 上传后自动生成 `Mip 1 .. N`。

- **动态图像源纹理创建（`createTextureFromSource`）**：
  - 除 VFS 路径加载（`loadTexture`）外，`ResourceManager` / `TextureStore` 提供 `createTextureFromSource(source, { key, label, colorSpace, mipmapped, persistent })`，支持直接将 `HTMLCanvasElement`、`OffscreenCanvas`、`ImageBitmap` 或 `HTMLImageElement` 上传为受管 `GPUTexture` 并自动走相同的 Blit Mipmap 与缓存/引用计数体系。
- **内置程序化网格（`MeshAndGLBLoader`）**：
  - 提供 `createBoxMesh`、`createSphereMesh` 与 `createCylinderMesh(resourceMgr, label, { radiusTop, radiusBottom, height, segments, splitTopCap })`。其中 `createCylinderMesh` 默认以 `splitTopCap: true` 输出双 SubMesh（SubMesh 0 为侧面与底面，SubMesh 1 为平面圆盘 UV 顶面），传单材质时整体着色，传 `[bodyMat, topMat]` 时可为顶面独立贴图或套用自定义 Shader。

### 5.2 占位图 → 异步就绪热替换（逐级 Dirty 传播 + 联动 `GPURenderBundle`）
1. 材质创建时，缺失或加载中的贴图槽位立刻绑定内置 `1×1` 默认纹理，保证首帧零等待、立即可进 `DrawBucket` 和 `GPURenderBundle`；
2. 真实纹理上传 GPU（或 Mip 升级新建更大 `GPUTexture` 并 `copyTextureToTexture` 复用旧低级 Mip）完成后，执行**逐级 Dirty 传播**：
   - **Texture → Material**：更新引用了该纹理的所有材质 `GPUTextureView`，重建 `mat.bindGroup` 并标记 `mat.dirty = true`、递增 `resources.materialDirtyVersion++`（与 `mat.bindGroupVersion`）；
   - **Material Dirty → Scene `bucketsDirty` / `RenderBundle` 失效**：各 `Scene` 同步检查其用到的 `materialId`（或统一由 `DeferredRenderer` 在帧首检查 `cache.lastMaterialDirtyVersion !== this.resources.materialDirtyVersion`），发现材质脏时触发对应场景 `scene.bucketsDirty = true`（若排序/Effect 变化）或失效重录受影响的 `GPURenderBundle`；
   - 被替换的旧 `GPUTexture` 放入延迟销毁队列（当前帧提交后或延迟 1~2 帧销毁，避免影响已在队列中录制的命令）。

### 5.3 显存预算与跨场景 Texture / Mesh 共享机制
- **唯一键去重与并发合并（不同于 Three.js）**：
  - `ResourceManager` 维护全局 `textureCache`（键规则：`${path}|${colorSpace}|${mipmapped}`，因为 `GPUSampler` 已解耦在 `Material` 上，不同采样参数的材质可直接共享同一张 `GPUTexture`）与 `meshCache`（键为逻辑路径），以及 `_pendingTextureLoads` / `_pendingMeshLoads` 并发合并表，保证跨材质、跨模型、跨 `Scene` 对同一资产只解码/上传一次、且同一模型拿到同一 `meshId` 维持 `DrawBucket` 合批。
- **跨 `Scene` 引用计数与生命周期联动**：
  - `Scene` 在 `DrawBucket.refCount` 由 `0 → 1` 时向 `ResourceManager` 执行 `retainMesh` / `retainMaterial`，在 `1 → 0` 或 `Scene.dispose()` 时执行 `releaseMesh` / `releaseMaterial`；`Material` 则自动对绑定的受管纹理执行 `acquireTexture` / `releaseTexture`。
  - 当共享资产（`persistent: false`）引用计数归零时，自动从共享缓存移除、回收 `meshId`/`materialId`/`textureId` 至 Free-List，并将底层 GPU 资源交由 `flushPendingDestroys()` 在帧提交后安全销毁（内置原生几何体或常驻资产可设 `persistent: true`）。

---

## 6. 设计审计：与现有代码库的冲突与遗漏检查

对照当前 `LastDance` 已有实现，落地本设计前需解决以下 **9 项真实冲突与遗漏**：

| 编号 | 所在模块 | 当前现状 | 冲突 / 遗漏说明 | 解决措施 |
| :--- | :--- | :--- | :--- | :--- |
| **1** | [DeferredRenderer.js](file:///Users/zkunda/Documents/OWGE/LastDance/src/render/DeferredRenderer.js#L1309-L1352) | `RenderBundle` 仅检测 `pipelineVersion`、`bucketsDirty`、`viewCount` 和 Buffer 扩容 | **已确认改造**：异步贴图就绪或 Mip 升级会重建 `mat.bindGroup` | 建立逐级 Dirty 传播（`Texture -> Material.dirty -> Scene.bucketsDirty / RenderBundle 失效`），并将旧 `GPUTexture` 延迟至帧提交后销毁 |
| **2** | [index.html](file:///Users/zkunda/Documents/OWGE/LastDance/index.html#L6-L9) | CSP 写死 `connect-src 'self' data:`，且未配置 `img-src` | **已确认改造**：外部仓库 `fetch` 与 `blob:` 解码会被 CSP 拦截 | 在 `index.html` 放行 `img-src 'self' blob: data:` 及 `connect-src` 中的外部资产仓库域名 |
| **3** | [GPUContext.js](file:///Users/zkunda/Documents/OWGE/LastDance/src/rhi/GPUContext.js#L51-L58) | 仅检测并申请 `'indirect-first-instance'` | **已确认改造**：未申请 ASTC 压缩纹理特性 | 在 `GPUContext.create()` 仅按需探测并申请 `'texture-compression-astc'`，暴露 `supportsASTC`（未支持时安全回退 `rgba8`） |
| **4** | [ResourceManager.js](file:///Users/zkunda/Documents/OWGE/LastDance/src/resource/ResourceManager.js) | 仅有唯一全局 `defaultSampler`（`repeat`）；且 `emissive` 缺省回退 `white`（`srgb`） | **已确认改造**：缺少多种采样器配置与线性占位图语义区分 | 升级为 `SamplerCache`（按 `addressMode/filter/maxAnisotropy` 缓存）；补充线性白图 `linearWhite` 供 `emissive`/数据槽默认绑定 |
| **5** | [ResourceManager.js](file:///Users/zkunda/Documents/OWGE/LastDance/src/resource/ResourceManager.js) | `meshes[]` / `materials[]` 只增不删，只有整引擎 `dispose()` | **已确认改造**：大地图 `leaveScope` 动态卸载需要释放旧资产 | 将 `meshes` / `materials` / `textures` 改为带 `freeList` 槽位回收与引用计数的资源池，提供 `releaseMesh` / `releaseMaterial` / `releaseTexture` |
| **6** | [Engine.js](file:///Users/zkunda/Documents/OWGE/LastDance/src/Engine.js#L213) & [DeferredRenderer.js](file:///Users/zkunda/Documents/OWGE/LastDance/src/render/DeferredRenderer.js#L1370-L1371) | 仅在 `init()` 末尾调用一次 `warmUpPipelines()`；渲染时取不到 Pipeline 直接 `continue` 跳过 | **已确认改造**：运行期加载带新 `effect` 的材质不会自动编译管线 | `ResourceManager` 注册新 `effect`（或渲染器遇到未编译 `effect`）时触发异步 `_getOrCreateSurfacePipeline`，编译完成递增 `pipelineVersion` |
| **7** | [GPUParticleSystem.js](file:///Users/zkunda/Documents/OWGE/LastDance/src/scene/GPUParticleSystem.js#L110-L133) | 粒子系统自建私有 `defaultTex` 与 `defaultSampler`，未接入 `ResourceManager` | **统计与管理割裂**：粒子贴图脱离资源预算统计、无法复用 VFS/Pak 加载与缓存池 | 后续将粒子贴图加载与默认纹理统一委托给 `ResourceManager` |
| **8** | [WebServer/server.mjs](file:///Users/zkunda/Documents/OWGE/WebServer/server.mjs#L235) | 开发服全部响应统一 `Cache-Control: no-store` | **本地验证提示**：在开发期测试 `IndexedDB` 命中逻辑没问题，但若想本地验证 `manifest (no-cache) + pak (max-age=immutable)` 的生产缓存行为，当前开发服头策略尚未区分 | 后续可在 `server.mjs` 加 `--prod-cache` 开关：`.html` / `manifest.json` 走 `no-cache`（带 `ETag`），`.pak` 走强缓存，方便真机回归缓存策略 |
| **9** | Electron 本地文件层 | [main.js](../main.js) / [preload.js](../preload.js) 已有文件 IPC，但仅用于编辑器弹窗 | **跨端缺失**：桌面 Electron 开发期若想跳过打包直接挂载本地散文件目录作第 0 层覆盖，需注意 `preload` 路径访问边界 | 在 `preload` 仅按白名单资产根目录暴露只读接口给 `ElectronLocalFileSystem`（不可开放任意全盘读取），或者桌面开发期统一通过本地 `WebServer` 访问 |
