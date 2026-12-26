# LastDance Engine Architecture (Finalized Draft)

> **定位**：运行于 Electron (Chromium WebGPU) 环境，面向 AI 主导的快速迭代与开发。

---

## 1. 基础技术栈与工程约束

- **开发语言与加载**：**纯 JavaScript + 浏览器原生 ESM**（零构建工具、零打包器，修改源码后直接刷新 Electron 即可运行）。
- **面向 AI 的工程护栏**：
  - 统一接入 WebGPU `pushErrorScope('validation')` / `uncapturederror` 监听与 `shaderModule.getCompilationInfo()` 错误定位。
  - Uniform / Storage Buffer 采用显式 16 字节对齐约定与集中偏移定义，杜绝 JS 与 WGSL 内存布局错位。
- **资产格式与 Web 流式红线**：
  - **零自定义二进制容器，优先标准格式**：描述与索引数据统一用 **JSON**（人类与 AI 直读），图像/高度/权重/烘焙光照等 2D 网格数据统一用标准 **`.ktx2`**，几何统一用 **`.glb`**。
  - **严控 Web 首屏传输与显存上限**：按数据性质与能否 Mip 降精度决定传输策略——可降采样的大体量贴图走 `TextureStreaming` Mip 分档加载与固定上限的显存池；不可降精度的小文件整文件直传，网络合批与首包归档直接复用现有 `AssetBatch`（`<= 64 KB` 自动攒批）与 `LDPAK`，不重复造新网络/归档协议。

---

## 2. GPU-Driven 场景结构（多 `Scene` + Level-Paged Flat SceneNode）

引擎支持同时创建、维护并实时切换多个独立 `Scene` 实例，放弃传统的 CPU 树形指针递归与 CPU 矩阵更新，场景层级与变换计算全部迁移至 GPU：

### 2.0 多 `Scene` 资源隔离与共享边界
- **跨 `Scene` 全局共享**：
  - `ResourceManager`：网格资产（`meshes`）、材质资产（`materials`）、默认 `1×1` 纹理与 `@group(2)` 布局。
  - 预编译 Compute/Render `Pipeline` 缓存（`Scene` 的 `PatchNodes` / `TransformUpdate` 管线按 `GPUContext` 共享缓存；表面材质管线由 `DeferredRenderer` 共享缓存）。
- **每 `Scene` 独立持有**：
  - 独立的 `LevelPageAllocator`、GPU `SceneNode[]` / `PageNodeIds[]` / `LevelPageIds[]` / `NodePatch` 缓冲。
  - 独立的 `DrawBucket = (meshId, materialId)` 分桶与引用计数，以及独立的 `dirLight`、`ambient`、`pointLights`。
  - 独立的 `SceneRenderCache`（由 `DeferredRenderer` 惰性创建并随 `scene.dispose()` 销毁）：持有该场景专属的 `indirectArgsBuffer`、`visibleInstanceIdsBuffer`、`activePageIdsBuffer`、`resetParamsBuffer`、`cullingParamsBuffer`、`pointLightBuffer`、对应 BindGroup、排好序的 `sortedBuckets`、脏检查快照及预录 `GPURenderBundle`，切换活动场景零重建抖动。

### 2.1 统一 `SceneNode[]` 大数组（物理下标即稳定句柄）
- 在 GPU 上预分配连续的 `SceneNode` Storage Buffer，每个节点一旦分配下标 `nodeId`，**生命周期内位置固定不变**，外部逻辑直接持有 `nodeId` 作为稳定句柄。
- `SceneNode` 自包含渲染与包围体信息（如 `worldMatrix`、`localPos/Rot/Scale`、`parentIndex`、`flags`、`localBounds`、`meshId`、`materialId`、`lastUpdatedFrame` 等）。

### 2.2 层级分页间接寻址（`LevelPage`）
- **只对索引分页，不搬动节点本体**：按树深度 `L` 分配页池，每个 `LevelPage` 存放 **64 个 `u32` 的 `nodeId`**（256 Bytes/Page），精确对应 Compute Shader 的 `@workgroup_size(64)`。
- **无痛 Reparenting**：节点更换父节点时，`SceneNode` 本体不移动，只需修改其 `parentIndex`，并在 CPU 侧将该节点及其子树的 `nodeId` 从旧层 Page 迁移至新层 Page 即可；所有下级子节点的 `parentIndex` 无需修改。
- **硬件不变量**：CPU 维护 `LevelPage` 时保证 `Level L` 中的所有节点的 `parentIndex` 均位于 `Level L - 1`。

### 2.3 无竞态 GPU 层级矩阵更新 + 增量传播
- **每层一个独立的 `GPUComputePassEncoder`**：按 `level = 0 .. activeMaxDepth` 依次开启独立 Compute Pass（复用同一 `ComputePipeline` 并通过 Dynamic Uniform Offset 切换层参数），确保 WebGPU 自动在层间插入 Memory Barrier 与缓存刷新，彻底消除“子读取父未写完 / L1 Cache 滞后”的数据竞争。
- **增量同步（`NodePatch` + 帧号时间戳）**：
  - CPU 本帧对节点参数的修改打包为 `NodePatch[]` 上传，帧首由 `Patch Compute Pass` 写入对应 `nodes[nodeId]` 并置位 `FLAG_LOCAL_DIRTY`。
  - 在第 `L` 层 Transform Pass 中，仅当 `selfDirty || nodes[parentIndex].lastUpdatedFrame == uniforms.frameId` 时才重算 `worldMatrix` 与 `worldBounds`，并刷新本节点的 `lastUpdatedFrame = uniforms.frameId` 将更新波传递给第 `L + 1` 层；静止子树零重算开销。

---

## 3. One-Pass Multi-Frustum GPU Culling

### 3.1 统一视锥数组与 Bitmask 记录
- 将 **1 个或多个相机视锥（`viewId = 0 .. N-1`）** 与 **投影光源视锥（`viewId = N .. K-1`）** 放入同一个 `Frustum[]` 数组，并通过 `shadowViewMask` 位掩码区分“相机视角（测 `FLAG_VISIBLE`）”与“阴影视角（测 `FLAG_CAST_SHADOW`）”。
- 通过 1 个 Compute Pass 按活跃 Page（64 线程/Workgroup）遍历场景节点：
  - 每个节点仅读取 1 次 `SceneNode`、变换 1 次世界包围体，在寄存器内循环测试所有相机与阴影视锥。
  - 同帧同一 `Scene` 在多相机各自对应不同 `RenderTarget` 时，各相机在 `VisibleInstanceIds` 中的偏移段物理隔离，共享同一次 `TransformUpdate`、`One-Pass Culling` 与 `Shadow Pass`，零冲突。

### 3.2 `ResetIndirectPass` + `VisibleInstanceIds` 原子压缩
- **Step 1（方案 B：Reset Compute Pass）**：每帧 Culling 前执行轻量 Compute Pass，仅将 `indirectArgs[i].instanceCount = 0u`，保留 `indexCount / firstIndex / baseVertex / firstInstance` 静态字段不动。
- **Step 2（One-Pass 剔除 + 流压缩）**：在 Culling Shader 中使用 `countTrailingZeros(mask)` + `mask &= mask - 1u` 仅遍历命中的 `viewId`，通过 `atomicAdd(&indirectArgs[argIdx].instanceCount, 1u)` 直接写入 `VisibleInstanceIds`。
- **分桶与 Buffer 预留模型（按 `(meshId, materialId)` 拆桶）**：
  - 渲染批次按 **`DrawBucket = (meshId, materialId)`** 划分（Node 上同时记录所属 `bucketId` 或由 `(meshId, materialId)` 映射），同一模型不同材质拆分至独立桶，各自持有独立的 `@group(2)` 材质 BindGroup，避免在标准 WebGPU 下强行引入 Bindless Texture。
  - 设总视图数为 `viewCount`，各 `DrawBucket` 最大实例数之和为 `totalInstances = sum(bucketMaxCount[b])`，则 `VisibleInstanceIds` 所需容量为 `viewCount * totalInstances`（运行时按容量倍增扩容）。
  - 所有 View 共用同一套 `bucketBaseOffset`，`firstInstance = viewId * totalInstances + bucketBaseOffset[bucketId]`。
  - 请求 `'indirect-first-instance'` 设备特性以原生支持非零 `firstInstance`（并保留不支持时的 Dynamic Offset 兜底方案）。

---

## 4. 渲染管线：Thin G-Buffer Deferred Shading Path

不采用实验性的 Subpass / `pixel_local` / `framebuffer_fetch` 扩展，采用标准 WebGPU 跨平台多 Pass 架构：

### 4.1 Thin G-Buffer 布局（按 Camera 分辨率独立实例化，20 Bytes Color + 4 Bytes Depth）
控制在 WebGPU 默认 `maxColorAttachmentBytesPerSample <= 32` 约束内；每个离屏 `RenderTarget` 与主屏幕各自拥有匹配其分辨率的 `GBuffer` 实例：
- **RT0 (`rgba8unorm-srgb`, 4 B)**：`Albedo.rgb` + `BakedAO`
- **RT1 (`rg16float`, 4 B)**：Octahedral 八面体编码法线 (`xy`)
- **RT2 (`rgba8unorm`, 4 B)**：`Metallic` + `Roughness` + `ShadingModelID` + `Flags`
- **RT3 / HDR (`rgba16float`, 8 B)**：Geometry Pass 直接写入 `Emissive.rgb`，Lighting Pass 以 `loadOp: 'load'` 累加光照结果（无需单独的 Emissive RT，总带宽 20 B/px）
- **Depth (`depth32float`, 4 B)**：开启 `RENDER_ATTACHMENT | TEXTURE_BINDING`，配合 **Reversed-Z**（近 `1.0`、远 `0.0`），供 Lighting、SSAO、Forward 半透明共享；World/View 坐标均由深度 + `invViewProj` / `invProj` 反算。

### 4.2 多 Camera 同帧渲染流程与 Lighting / Shadow 策略
整帧通过 **单个 `GPUCommandEncoder`** 录制并提交（支持传入 `[cam0, cam1, ...]`，其中每个 `Camera` 可输出至主屏 SwapChain 或独立的离屏 `RenderTarget`）：
1. `NodePatch` 上传 & `Patch Compute Pass`（整帧仅 1 次）
2. `Transform Update`（`level = 0 .. activeMaxDepth`，每层独立 Compute Pass，整帧仅 1 次）
3. `ResetIndirectPass`（仅清零 `instanceCount`，整帧仅 1 次）
4. `Multi-Frustum Culling`（1 次 Compute Pass 同时完成所有 `Camera`（`viewId = 0 .. N-1`）与阴影视角（`viewId = N`）剔除，通过 `shadowViewMask` 区分可见性标志）
5. `Shadow Pass`（**暂不做 CSM，先采用单层 Shadow Map**：整帧仅执行 1 次，`viewId = N`，渲染至共享 `depth32float` `2d-array` 纹理，供本帧所有相机复用）
6. **遍历各 Camera（`camIdx = 0 .. N-1`）依次输出到各自目标**：
   - `Geometry Pass`（`viewId = camIdx`，Thin G-Buffer MRT，消费 `drawIndexedIndirect`）
   - `Screen-Space Passes`（可选：如基于 `depth32float` + RT1 法线的 SSAO & Bilateral Blur）
   - `Lighting Pass`（**先做 Lighting Volume，后续再演进 Clustered**，通过 `hasDynamicOffset: true` 绑定 `camIdx` 对应的 `uCamera`、`vec2f(textureDimensions(depthTex))` 自适应不同视口尺寸，输出至当前相机的 `rgba16float` HDR）：
     - **方向光 / 环境光**：Fullscreen Triangle Pass。
     - **点光源 / 聚光灯**：绘制 Light Volume 几何体（球体 / 锥体），采用 `cullMode: 'front'`（仅画背面）+ `depthCompare: 'less-equal'`（Reversed-Z 下避免相机进入体积被裁切）+ Additive Blending，无需 Stencil。
     - **WebGPU 只读深度约束**：Lighting Pass 同时采样 `depthTex` 且做硬件深度测试时，Pass 必须配置 `depthReadOnly: true`（且**省略** `depthLoadOp`/`depthStoreOp`），Pipeline 必须设置 `depthWriteEnabled: false`。
   - `Forward Transparent Pass`（复用只读 Depth，`depthReadOnly: true`）
   - `Post-Process Pass`（ACES Tone Mapping / Debug Views → 输出至 `cam.renderTarget.view` 或主屏 SwapChain）
7. 可选 `PIP / Composite Pass`：将离屏 `RenderTarget` 叠加或合成到主屏（如画中画预览）。

### 4.3 Reversed-Z 统一规范（WebGPU `[0, 1]`，近 `1.0` / 远 `0.0`）
- **投影矩阵**：透视与正交投影均由引擎数学库按右手坐标系（相机朝 `-Z`）生成 Reversed-Z 矩阵：
  - `perspectiveReversedZ`: `M[2][2] = near / (far - near)`, `M[3][2] = (near * far) / (far - near)`, `M[2][3] = -1`
  - `orthoReversedZ`: `M[2][2] = 1.0 / (far - near)`, `M[3][2] = far / (far - near)`
- **视锥提取（Gribb-Hartmann）**：沿用 WebGPU `[0, 1]`Clip Space 提取公式（`row3 ± row0`、`row3 ± row1`、`row2`、`row3 - row2`），对所有视角（主相机与单层 Shadow）一致成立。
- **坐标反算与线性深度**：`invProj` / `invViewProj` 反算坐标天然匹配 Reversed-Z；需要线性深度时优先用 `invProj` 还原 `viewPos.z` 或使用 Reversed-Z 线性化公式。
- **Depth Clear & Compare 约定**：
  - `Shadow` / `Geometry`: `depthClearValue = 0.0`, `depthWriteEnabled = true`, `depthCompare = 'greater'`
  - `Light Volume (cullMode: 'front')`: `depthReadOnly = true`（省略 Load/Store Op）, `depthWriteEnabled = false`, `depthCompare = 'less-equal'`
  - `Forward` 半透明: `depthReadOnly = true`, `depthWriteEnabled = false`, `depthCompare = 'greater-equal'`
  - `Skybox`: `depthReadOnly = true`, `depthWriteEnabled = false`, `depthCompare = 'equal'`（绘制于 `0.0`）
- **阴影比较与防自遮挡**：`sampler_comparison` 设 `compare: 'greater-equal'`；优先使用沿世界法线偏移的 Normal Offset Bias（硬件 `depthBias` 在 Reversed-Z 下符号取反）。
- **SSAO 遮挡判断**：统一转换至 View Space（`viewPos.z`）进行比较，避免深度方向混淆。

---

## 5. Shader Framework 组织方式（强约束 Hook + 运行时拼接）

基于 WGSL 语言特性（无 `#include` / `#ifdef` 宏、严格统一控制流与内存对齐）以及面向 AI 开发的防错目标，采用 **“引擎锁死骨架 + 用户/AI 仅覆盖 Hook 函数”** 的架构：

### 5.1 固定硬件契约（3+1 层 BindGroup 频率金字塔）
- **固定顶点输入（4 属性）**：`position (vec3f)`、`normal (vec3f)`、`uv (vec2f)`、`tangent (vec4f)`（蒙皮网格额外附带 Stream 1：`joints (uint16x4)` + `weights (unorm16x4)`）。
- **固定 3+1 层 BindGroup 分频（禁止自定义 Shader 自行声明 `@group/@binding`，渲染 Pass 仅占 `@group(0..2)`，腾出 `@group(3)` 供全局扩展）**：
  - `@group(0)` **Engine Tier**（全引擎全局唯一，每帧由 `Engine` 通过 `renderer.beginFrame()` 在帧首更新 1 次）：`uEngine : EngineUniforms`（`time / deltaTime / frameId / debugMode`），全部 `Scene` 与 Pass 共享。
  - `@group(1)` **Scene + View / Pass 合并 Tier**（由 `SceneRenderCache` 持有并随 `scene.bindGroupVersion` 自动同步重建，通过 Dynamic Offset 切视角）：
    - 几何 / 阴影阶段（`sceneViewDrawGroup1Layout`）：`uScene`、`nodes[]`、`boneMatrices[]`（仅 VERTEX 可见）、`uView`（Dynamic Offset）、`visibleInstanceIds[]`、`uDrawOffset`（Dynamic Offset）。
    - 光照阶段：`uScene`、`nodes[]`、`uCamera`（Dynamic Offset）+ `uDirLight`（DirLight）或 `pointLights[]`（PointLightVolume）。
    - Forward 透明阶段（`forwardViewGroup1Layout`，按 `GBuffer` 缓存）：`uScene`、`nodes[]`、`uCamera`（Dynamic Offset）、`depthTex`（供软粒子与 `Lines3D` 共享）。
    - Compute 阶段（TransformUpdate / Culling / ParticleSimulate）：保留独立 `@group(1)`（`computeGroup1` / `sharedReadGroup1`）+ `@group(2)`（Compute 专属页表/剔除/粒子缓冲），避免挤占 Compute 阶段 8 个 Storage Buffer 上限。
  - `@group(2)` **Material / Target Tier**（随 `DrawBucket` 或相机 GBuffer 切换）：几何阶段为 `uMaterial`（含预留 `custom` 参数）+ 4 张标准 PBR 贴图 + **2 个预留自定义贴图槽 `customTex0`、`customTex1`** + `matSampler`（缺省回退内置 `1×1` 默认纹理）；光照阶段为当前相机的 GBuffer 与 ShadowMap；Forward 阶段为粒子 Emitter 或 `Lines3D` 专属 Uniform。
  - `@group(3)` **Reserved Tier**：全渲染管线空闲预留，供后续 IBL 环境贴图、SSAO 或全局特效资源统一绑定。

### 5.2 Hook 契约（AI 唯一可编辑层）
- **Vertex Hook**：`fn user_vertex(in: VertexInput, node: SceneNode, instanceIdx: u32) -> VertexSurface`
  - 可直接复用或基于 `default_vertex(in)` 微调局部位置、法线、切线、UV 与 `worldOffset`。
  - 引擎主入口 `vs_main` 统一负责 Indirect 实例查询、`worldMatrix` 变换与 `viewProj` 投影，保证主相机与 Shadow Pass 顶点动画完全一致。
- **Fragment Hook**：`fn user_fragment(in: VertexOut, mat: MaterialData) -> SurfaceOutput`
  - 仅负责产出标准化线性空间 `SurfaceOutput`（`albedo / alpha / normalWS / metallic / roughness / ao / emissive / shadingModelId / flags`），**禁止**在 Geometry 阶段做光照计算或直接操作 G-Buffer 压缩编码。
  - 引擎自动根据 `passMode`（`'gbuffer'` / `'shadow'`）及材质配置（`alphaMask`、`doubleSided`）派生 `fs_main` 或 `fs_shadow`（不透明阴影生成空 `@fragment fn fs_shadow() {}` 且 `targets: []`，在零颜色带宽开销下兼容 Safari/WebKit `GPURenderBundle` 校验）。

### 5.3 运行时 `ShaderAssembler` 5 段式拼接与 `StructSchema` 对齐
- **内存布局单点真源（`StructSchema`）**：核心数据结构体（`EngineUniforms`、`SceneUniforms`、`ViewUniforms`、`SceneNode`、`NodePatch`、`MaterialData`、`Frustum`、`DirectionalLight`、`PointLight`）通过轻量 `defineStruct` 工具统一定义，按 WGSL 对齐规则自动生成 JS 字节偏移常量与 WGSL `struct` 源码，杜绝内存布局错位。
- **内存拼装流水线**（不在源码目录生成静态 `.wgsl` 产物）：
  1. 引擎公共结构体（由 `StructSchema` 自动生成 + 固定内置结构体如 `IndirectArgs` / `VertexInput/Out` / `SurfaceOutput`）
  2. 引擎固定 `@group(0..2)` 资源绑定（`@group(3)` 预留）
  3. 工具函数与默认实现（Octahedral 编解码、安全贴图采样封装、`default_vertex` / `default_fragment`）
  4. 用户 Hook 注入（静态禁用检查：拦截 `@vertex`/`@fragment`/`@group`/`@binding` 等越界声明；未提供 Hook 时自动生成转发至 `default_*`）
  5. 引擎锁定主入口（`vs_main` / `fs_main`）
- **缓存与报错定位**：
  - 按 `(effect.id, passMode)` 缓存 `GPUShaderModule` 与 `GPURenderPipeline`。
  - 拼接时记录各段行号偏移；遇到 `getCompilationInfo()` 编译错误时，自动换算并输出出错所属段（如 `user_fragment 第 N 行`）及带行号的完整 WGSL 源码；按需提供 `dump` 调试导出能力。

### 5.4 显式 PipelineLayout 约束（防多 Pass / 多视角兼容冲突）
- 所有几何类 Pipeline（`gbuffer` 与 `shadow`）**禁止使用 `layout: 'auto'`**，必须共享同一个显式 `GPUPipelineLayout`（固定绑定 `@group(0..2)`），避免纯深度 `shadow` Pipeline 因不引用 `@group(2)` 导致 RenderPass 绑定材质报错。
- 凡是依赖 `hasDynamicOffset: true` 的管线（`TransformUpdate` 的 `@group(2)`、合并后的 `SceneViewDraw` / `DirLight` / `PointLight` / `ForwardView` 的 `@group(1)` 切视角偏移）均必须使用显式 `GPUPipelineLayout`，不可使用 `layout: 'auto'`。

---

## 6. 材质、渲染分桶与渲染提交优化

- **按材质拆桶绘制**：`DrawBucket = (meshId, materialId)`。同 Mesh 同材质的所有实例合并进同一桶单次 `drawIndexedIndirect`；不同材质拆分为独立桶，`sortedBuckets` 仅在 `bucketsDirty` 时按 `(effect.id, materialId)` 重排并缓存，以最小化 `setPipeline` 和 `setBindGroup(2)` 切换次数。
- **零变体贴图缺失兜底**：标准 PBR 材质缺失某张贴图时绑定引擎默认 `1×1` 纹理，保持所有标准 PBR 物体共用同一个 `GBuffer` Pipeline。
- **`GPURenderBundle` 预录制与跨浏览器兼容规范**：
  - `ShadowPass` 与各相机 `ThinGBufferPass` 的 `drawIndexedIndirect` 命令序列在 `SceneRenderCache` 中预录为 `GPURenderBundle`（仅在 `bucketsDirty`、`viewCount` 变更、缓冲区扩容或材质管线版本变化时重建），每帧主循环仅调用 `pass.executeBundles([bundle])`。
  - **Apple Metal / Safari WebKit 兼容两点约束**：
    1. 录制 `GPURenderBundle` 时为每个桶显式写出完整绑定（`setPipeline`、`setBindGroup(0..2)`、`setVertexBuffer`、`setIndexBuffer`），兼容 Metal `MTLIndirectCommandBuffer` 间接槽位不跨绘制继承状态的特性；
    2. 不透明 `Shadow` 管线统一附带空片元 `fs_shadow()`（`targets: []`），避免 Safari/WebKit `RenderBundleEncoder.setPipeline` 对 `fragment: undefined` 校验失败，使 `ShadowPass` 与 `ThinGBufferPass` 在 Chrome 与 Safari 下均原生走 `GPURenderBundle`。
  - 直接非 Bundle 回退路径仍保留跨桶状态去重，并在支持 `'indirect-first-instance'` 时将 `@group(0..1)` 提至循环外；`DeferredLightingPass` 中 `PointLightVolume` 直接延续 `DirectionalLight` 兼容布局的 `@group(0)` 绑定。
- **脏检查上传与零每帧临时分配**：
  - `beginFrame()` 与 `render()` 解耦，Tier 0 `EngineUniforms` 每帧仅上传 1 次；静态常量（如 `pipRectBuffer`）在初始化时写入。
  - `resetParamsBuffer` / `cullingParamsBuffer` 归属各 `SceneRenderCache` 并复用预分配 Staging `Uint32Array`；`activePageIdsBuffer`、`dirLightBuffer`（含 Shadow 正交矩阵缓存）与 `pointLightBuffer` 仅在参数或 `dispatchTable` 实际变化时上传。

---

## 7. Electron 启动集成
- 保留 `npm start`（`electron .`）默认启动原 `three.js/editor`。
- 新增 `npm run lastdance`（`electron . --lastdance`），[main.js](../main.js) 检测 `--lastdance` 参数后加载 `./LastDance/index.html`。
- `LastDance/index.html` 必须接入 `window.electronAPI.onWindowWillClose` → `windowCloseReady()` 握手逻辑，保证正常关闭窗口与清理 WebGPU 资源。

---

## 8. GPU Particle 系统架构（组合挂接 + GPU 自驱 + 多相机 Billboard）

### 8.1 组合式空间挂接（无重型继承基类）
- 引擎不设立类似 `Object3D` 的重型 OOP 继承基类；所有功能模块通过 **“持有 `nodeId`（`has-a nodeId`）”** 组合挂接到 `Scene` 的扁平 `SceneNode[]` 上（可选提供轻量 `NodeHandle` 语法糖）。
- **`SceneNode` 只服务于发射器空间锚点，粒子个体不占 `SceneNode`**：`ParticleEmitter` 引用 `nodeId`（发射挂点）与可选 `targetNodeId`（追逐/贝塞尔飞渡目标），成千上万颗粒子全部住在各自 `Emitter` 私有的轻量缓冲中，不进 `LevelPageAllocator`、`DrawBucket` 或 `SceneNode` Culling。

### 8.2 内存布局与 3-Pass GPU 自驱环形队列
- **`Particle`（96 B, 0 padding）**：`position + life`、`velocity + maxLife`、`originPos + size`、`color`、`custom (vec4f)`、`rotation + angularVel + seed + flags`。
- **`EmitterData`（144 B, 0 padding）**：`localOffset + nodeId`、`targetOffset + targetNodeId`、`startColor / endColor`、`startSize / endSize / minLife / maxLife`、`speedMin / speedMax / drag / spreadAngle`、`custom0 / custom1`、`spawnCount / maxParticles / rngSeed / softDistance`。
- **帧内自驱流水线**（CPU 零回读粒子存活数，严格按独立 `ComputePass` 划分以保证屏障）：
  1. `PrepareDispatchCS`（1 线程）：读 `aliveCountRead` 写入 `simIndirectArgs`；单线程夹紧 `actualSpawn = min(spawnCount, deadCount)` 并推进环形 `deadHead`（杜绝 `u32` 原子减法下溢）；清零 `aliveCountWrite`。
  2. `EmitParticlesCS`：从环形 `DeadList` 取槽位，调用 `user_particle_spawn`（可读取 `@group(0) uEngine` 与 `@group(1) uScene / nodes[]`），写入 `particles[]` 并压入 `aliveListWrite`。
  3. `SimulateParticlesCS`（`dispatchWorkgroupsIndirect`）：遍历上一帧 `aliveListRead`（钳制 `dt = min(sceneDeltaTime, 0.05)`）；死亡粒子回收至环形 `DeadList`；存活粒子调用 `user_particle_update` 写回并压入 `aliveListWrite`，末尾将 `aliveCountWrite` 拷贝至 `drawIndirectBuffer.instanceCount`。帧末交换 `aliveListRead` ↔ `aliveListWrite`。
- **持续发射与瞬时爆发（`burst`）**：`ParticleEmitter` 既支持按 `rate * dt` 持续发射，也提供 `emitter.burst(count, localOffset)` 接口在单帧内触发瞬时爆发（不受 `emitting` 开关限制，自动合并至下一帧 `spawnCount` 并推进 `rngSeed`，适合吃子/受击/爆炸等单次事件特效）。

### 8.3 Hook 扩展与多相机 `Forward Transparent Pass`
- **Particle Hook 契约**：复用 `ShaderAssembler` 约束，用户/AI 只允许实现 `user_particle_spawn`、`user_particle_update` 与 `user_particle_fragment`（内置 PCG 随机数 `engine_rand`、无散度 `engine_curlNoise` 与 `engine_getNodeWorldPos`）。
- **绘制落点与多相机 Billboard**：在每个相机的 `LightingPass` 之后、`PostProcessPass` 之前执行 `Forward Transparent Pass`（写 `gbuf.views.hdr` `loadOp: 'load'`，读 `gbuf.views.depth` 设 `depthReadOnly: true` + `depthCompare: 'greater-equal'`）。
  - Billboard 模式：在 VS 内通过 `@builtin(vertex_index)`（6 顶点 Quad，无需 VB/IB）从 `@group(1) uCamera.view` 实时提取当前相机的 `camRight` / `camUp` 展开，调 `drawIndirect`，多相机共享同一份粒子显存且各自朝向正确。
  - **Soft Particles（软粒子）**：在 Reversed-Z 下须通过 `uView.invProj` 将场景与粒子深度统一转至线性 View-Space 再做 `smoothstep` 边缘淡出。
- **Culling 边界**：物理存活列表 `aliveList` 与渲染可见列表严格解耦（不在 `Simulate` 内按单相机可见性丢弃粒子）。起步阶段粒子系统依赖 `Simulate` 死活剔除 + VS 视锥退化，不进 `SceneNode` Culling。

- **相机拾取射线（Reversed-Z）**：`Camera` 提供 `screenPointToRay(ndcX, ndcY)`（在 Reversed-Z 下取 `z = 1.0` 与 `z = 0.5` 经 `invViewProjMat` 反投影，兼容 `far = Infinity`）以及静态辅助 `Camera.rayIntersectPlaneY(ray, planeY)`，便于桌面/棋盘/RTS 场景直接做 O(1) 平面拾取或对接 Crashcat 3D 射线检测。

---

## 9. 未来优化 TODO

- [ ] **光照与阴影演进**：
  - 将 Lighting Pass 升级为 **Compute Tiled / Clustered Deferred Lighting**（高效支撑数百个动态局部光源）。
  - 将单层方向光 Shadow Map 扩展为 **4-Cascade CSM**（扩充 `VisibleInstanceIds` 视图段与阴影纹理层数）+ 点光源/聚光灯局部阴影。
- [ ] **屏幕空间后处理与高级特性**：
  - 基于 `depth32float` + `RT1` 法线实现 **SSAO / GTAO + 双边滤波降噪**。
  - 实现 **SSR（屏幕空间反射）**、**HDR Bloom** 与 **TAA**。
- [ ] **Hi-Z GPU 遮挡剔除**：基于上一帧 `depth32float` 生成 Reversed-Z 最小深度 Mip 金字塔，在 `MultiFrustumCullingPass` 中为主相机视角加入遮挡剔除。
- [ ] **GPU Particle 进阶优化**：
  - 十万~百万级粒子开启独立 **`ParticleCullCS`**（复用 `DeferredRenderer.frustumsBuffer`，将 `aliveList` 剔除后按 `camIdx` 写入隔离的 `visibleParticleIds[camIdx]` 与 `perCamDrawIndirect[camIdx]`）。
  - 支持 **3D Mesh 粒子（`drawIndexedIndirect`）**、**同特效多 Emitter 合批池**、**半透明粒子 GPU 距离排序（Bitonic Sort）**、**Texture Atlas 序列帧动画** 以及 **裁剪八边形（减少空白透明像素 Overdraw）**。
- [x] **BindGroup 槽位合并演进**：已将渲染 Pass 的 `@group(1)`（Scene）与 `@group(2)`（View/Pass）合并至 `SceneRenderCache` 并通过 Dynamic Offset 切换，原 `@group(3)` 前移为 `@group(2)`，腾出 `@group(3)` 供 IBL 环境贴图 / SSAO / 全局特效资源使用。
- [ ] **资产与工具链完善**：glTF 2.0 / GLB 加载器、骨骼蒙皮（`SKINNED` 顶点 Hook）、异步 `ShaderAssembler.dump()` 本地文件导出调试、补充根目录 `owge.png` 窗口图标。
