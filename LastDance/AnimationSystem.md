# LastDance GPU Skeletal Mesh & Animation System 设计稿（Draft v1）

> **定位**：为 `LastDance`（WebGPU GPU-Driven 引擎）设计一套与 [ARCHITECTURE.md](./ARCHITECTURE.md) 和 [ResourceManager.md](./ResourceManager.md) 完全对齐的骨骼蒙皮与 GPU 动画更新系统。以 **标准 `.glb` 资产输入 + 引擎加载期预处理 + Compute 自驱骨骼更新 + VS 蒙皮 + CPU 协同 Root Motion** 为核心，兼顾多角色千人同屏合批、非等比果冻扭曲动画表达、骨骼挂点级联及跨平台 `GPURenderBundle` 零抖动。

---

## 1. 架构约束与天然红利

### 1.1 必须遵守的引擎硬约束
1. **四层 BindGroup 上限（`maxBindGroups = 4`）与共享 `geometryPipelineLayout`**：
   - 渲染阶段 `@group(0..3)` 已由 Engine / Scene / ViewDraw / Material 占满，且所有几何与阴影管线共享同一套显式 `geometryPipelineLayout`（见 [SharedLayouts.js](./src/rhi/SharedLayouts.js) 与 [DeferredRenderer.js](./src/render/DeferredRenderer.js)）。
   - **推论**：所有原始动画资产（`Skeleton`、`AnimationClip` 帧表、`AnimInstance` 状态、中间局部姿态）**全部隔离在 Compute Pass 自己的 BindGroup 内**；渲染阶段仅在 `@group(1)`（Scene Tier）新增 `@binding(2)` 暴露最终成品 **`boneMatrices : array<mat4x4f>`**。
   - **WebGPU 资源上限校验**：`MultiFrustumCullingPipeline` 在 `COMPUTE` 阶段已占满 8 个 Storage Buffer（`nodes` + Culling 7 个），因此 `@group(1) @binding(2) boneMatrices` 必须将 `visibility` 限定为 **`GPUShaderStage.VERTEX`**，使其不计入 `COMPUTE` 阶段的 `maxStorageBuffersPerShaderStage = 8` 配额；渲染 `VERTEX` 阶段仅用 3 个（`nodes`、`boneMatrices`、`visibleInstanceIds`），安全裕度充足。
2. **Safari/WebKit `GPURenderBundle` 校验与零重建原则**：
   - `@group(1)` 新增的 `boneMatrices` 槽位在无骨骼场景也必须绑定最小占位 Buffer（如 64 B dummy buffer），保证共享布局校验通过。
   - 动画播放期间绝不重录 `GPURenderBundle`（仅在 `boneMatrices` 容量突破上限触发 2× 扩容时才重建 `sharedReadGroup1` 并失效 RenderBundle）。
3. **静态网格 48 B 顶点布局不变**：
   - 静态网格保持 Stream 0（`stride = 48 B`）不动，Skinned Mesh 通过 **Stream Splitting（双流顶点输入）** 额外绑定 Stream 1（`16 B`），避免污染任何静态图元和既有管线。
4. **`LevelPage` 层级单向依赖不变量**：
   - [scene_compute.wgsl.js](./src/shaders/compute/scene_compute.wgsl.js) 的 `cs_transform` 按深度逐层推进。动画计算放在 `TransformUpdate` **之前**，通过写回挂点子节点的局部 TRS 并置位 `NODE_FLAG_LOCAL_DIRTY`，无侵入复用整套层级矩阵传播。

### 1.2 引擎架构带来的天然红利
1. **`DrawBucket` + `drawIndexedIndirect` 实现零成本多动作 GPU Instancing**：
   - 同一 `meshId + materialId` 的数百个角色即便处于完全不同的动作与时间点，依然归属**同一个 `DrawBucket`**，单次 `drawIndexedIndirect` 全部画完。
2. **Multi-Camera + Shadow Pass “算一次、画 N 次”**：
   - 帧首 Compute 算完一次 `boneMatrices[]` 后，同帧的 `ShadowPass` 与多相机 `ThinGBufferPass` 全部直接复用，算力节省 `N+1` 倍且阴影与主画面绝对帧同步。
3. **`ShaderAssembler` Hook 自动兼容**：
   - 蒙皮在固定 `vs_main` 入口先于 `user_vertex` 完成，AI/用户编写的顶点特效 Hook（如受击膨胀、风吹抖动）无需重复实现蒙皮即可在 Shadow 与 GBuffer 中同步生效。

---

## 2. 显存组织与分页内存管理（防碎片核心设计）

引擎内共有四类骨骼相关缓冲，按生命周期与体量采用针对性的分页/分块回收策略：

### 2.1 `PagedSlabAllocator`：256 骨物理页 + 16 骨量子对齐（用于 `boneMatrices` / `localBonePoses` / `sharedSkeletonBuffer`）
针对单个角色/骨架骨骼数在 `16 ~ 256` 之间变化导致的外部碎片问题，统一使用 **`PagedSlabAllocator`**：
- **物理页规格**：每页固定 **`BONE_PAGE_BONES = 256` 根骨骼**。
- **最小分配量子**：**`16` 根骨骼**，任何模型分配的容量向上对齐到 16 的倍数：$k = \lceil \text{boneCount} / 16 \rceil \in [1, 16]$。
- **`u16` 位图页管理**：由于 $256 / 16 = 16$，**每页占用状态刚好用 1 个 `Uint16`（16 bit）表示**：
  - `0x0000` = 整页全空，立刻退回全局 `freePages` 栈；
  - 分配 $k$ 个连续 16 骨量子只需扫描 `u16` 中连续 $k$ 个 `0` bit，**保证单角色骨骼在显存内 100% 物理连续**，Render 阶段仅需单次直接访存 `boneMatrices[node.skinOffset + jointIdx]`。
- **同档聚页（Page Affinity，防止零星小骨骼钉死大页）**：
  - 按当前页主要服务的尺寸档（如 `16`、`32~48`、`64`、`80~128`、`144~256`）维护各自的半满页列表。
  - `16` 骨小挂件/小兵只往 `16` 骨档的半满页塞，绝不混入 `128` 骨大角色页；当小兵整页死光 `bitmap == 0` 时，物理页立即归还 `freePages` 供任意大骨架重新切割使用。
- **复用范围**：
  1. **每 `Scene` 持有**：`boneMatrices[]`（64 B/骨 `mat4x4f`）与临时中间缓冲 `localBonePoses[]`（48 B/骨 `LocalBonePose`）**共享同一个 `skinOffset`**，无需两套分配器；
  2. **`ResourceManager` 全局共享**：`sharedSkeletonBuffer`（`SkeletonBoneMeta` 静态骨架描述）复用完全同一套 `PagedSlabAllocator` 分配 `skeletonOffset`，随引用计数归零或 `leaveScope` 自动释放回收。

### 2.2 `sharedClipPosesBuffer`：动画帧缓冲管理（主选方案 B + 保留方案 A）
单个 `AnimationClip` 的数据量等于 `alignedBoneCount × frameCount`（例如 64 骨 × 5 秒 @ 30fps = `9,600` 个 Pose ≈ 460 KB），远超 256 骨页规模，因此采用专门面向大变长连续块的管理策略：

- **主选方案 B：单一连续大容量 Arena Buffer + 量子对齐 + 相邻空闲块合并（Coalescing Free-List）**
  - **非零散内存对象**：全引擎所有 `AnimationClip` 的预处理帧统一存放在 **`ResourceManager` 维护的单一连续 `GPUBuffer`（`sharedClipPosesBuffer`）** 中（初始大容量预分配，如 8~16 MB，不足时按 2× 扩容并用 `copyBufferToBuffer` 迁移，不生成海量零散小 `GPUBuffer`）。
  - **大粒度对齐与边界合并**：每次按固定大块量子（如 `CLIP_BLOCK_ALIGN = 256 poses`，即 12 KB）向上对齐分配，避免产生几字节级碎片；释放 Clip（如 `leaveScope('forest')` 卸载整张地图时）通过边界标记 / 偏移有序链表 **立即与前后相邻空闲块合并成大容量连续空闲区**。
  - **优势**：`AnimSampleCS` 直接线性索引 `clipOffset + frame * alignedBoneCount + boneIdx`，访存最简单直接。

- **保留演进方案 A：固定大物理页 + 虚拟页表（`1024 poses/页` ≈ 48 KB/页）**
  - *触发时机*：若未来开放世界长跑期间出现大量跨生命周期小 Clip 混装、导致单一 Arena 在总剩余空间充足时仍无法凑出连续数 MB 空间而频繁扩容，则平滑切换至此保留方案。
  - *设计要点*：将 `sharedClipPosesBuffer` 划分为固定 `1024 poses` 物理页，每个 Clip 持有若干物理页下标存入 `clipPageTable[]`（或按页打包完整帧块，确保同一帧不跨页）。因为 `AnimSampleCS` 每骨每帧仅采样 2 帧，多查 1 次页表几乎零开销，可彻底根除外部碎片。

---

## 3. 核心内存布局（`StructSchema` 16 B 对齐约定）

所有结构体均通过 [StructSchema.js](./src/rhi/StructSchema.js) 的 `defineStruct` 生成 JS 偏移与 WGSL 源码，确保 0 padding：

### 3.1 `SceneNode`（144 B → 160 B）与 `NodePatch`（80 B → 96 B）
在原有 `SceneNodeSchema` 尾部追加 16 B：
```text
SceneNode (160 Bytes, 0 padding):
├── [0..143]   原有字段 (worldMatrix, localPos, parentIndex, localRot, localScale, flags, localBounds, meshId, materialId, bucketId, lastUpdatedFrame)
└── [144..159] skinOffset (u32, INVALID_ID 表示静态节点), animFlags (u32), custom0 (u32), custom1 (u32)
```
`NodePatchSchema` 同步增加对应 4 个 `u32` 字段，`cs_patch` 负责同步写入。

### 3.2 `LocalBonePose`（48 B）与 `BoneMatrix`（64 B）
- **`LocalBonePose`（48 B，支持非等比缩放）**：
  - `pos : vec3f` + `pad0 : f32`（16 B）
  - `rot : vec4f`（16 B，四元数）
  - `scale : vec3f` + `pad1 : f32`（16 B，独立三轴缩放，支持果冻/拉伸扭曲）
- **`BoneMatrix`（64 B，`mat4x4f`）**：
  - 最终输出到 `@group(1) @binding(2) boneMatrices : array<mat4x4f>`。

### 3.3 `SkeletonBoneMeta`（112 B）与 `SkeletonHeader`（16 B）
存放在 `ResourceManager` 的 `sharedSkeletonBuffer` 中：
```text
SkeletonBoneMeta (112 Bytes, 0 padding):
├── [0..15]   restPos : vec3f, parentIndex : u32     // 原始 Bind/Rest Pose 局部平移 + 拓扑父下标 (根为 INVALID_ID)
├── [16..31]  restRot : vec4f                        // 原始局部旋转
├── [32..47]  restScale : vec3f, depth : u32         // 原始局部缩放 + 骨骼拓扑深度 (0..maxDepth)
└── [48..111] inverseBindMatrix : mat4x4f            // 逆绑定矩阵 (IBM)
```

### 3.4 `AnimInstance`（64 B）与 `ClipMeta`（32 B）与 `BoneSocket`（48 B）
- **`AnimInstance`（64 B，Per-Scene 活跃实例缓冲）**：
  ```text
  AnimInstance (64 Bytes, 0 padding):
  ├── [0..15]  nodeId (u32), skeletonOffset (u32), skinOffset (u32), flags (u32)
  ├── [16..31] clipAId (u32), clipATime (f32), boneCount (u32), blendWeight (f32)
  ├── [32..47] clipBId (u32), clipBTime (f32), maxDepth (u32), pad0 (u32)
  └── [48..63] layerClipId (u32), layerTime (f32), layerWeight (f32), layerMaskOffset (u32)
  ```
  *说明*：主动作时间 `clipATime` / `clipBTime` / `blendWeight` 由 CPU 状态机统一推进并每帧下发给活跃角色（配合 Root Motion 精确帧同步，详见第 5 节）。
- **`ClipMeta`（32 B，`ResourceManager` 全局缓冲）**：
  `poseOffset (u32)`, `frameCount (u32)`, `alignedBoneCount (u32)`, `sampleRate (f32)`, `duration (f32)`, `flags (u32)`, `pad0 (u32)`, `pad1 (u32)`。
- **`BoneSocket`（48 B，Per-Scene 挂点映射表）**：
  `animIdx (u32)`, `boneIndex (u32)`, `targetNodeId (u32)`, `pad0 (u32)`, `localOffsetPos (vec3f)`, `pad1 (f32)`, `localOffsetRot (vec4f)`。

### 3.5 Skinned Mesh 顶点输入布局（Stream 0 + Stream 1）
| 槽位 | 步长 | 属性布局 |
| :--- | :--- | :--- |
| **Stream 0 (`slot 0`)** | 48 B | `@location(0) position: float32x3`, `@location(1) normal: float32x3`, `@location(2) uv: float32x2`, `@location(3) tangent: float32x4`（与静态 Mesh 完全一致） |
| **Stream 1 (`slot 1`)** | 16 B | `@location(4) joints: uint16x4` (8 B), `@location(5) weights: unorm16x4` (8 B) |

---

## 4. 标准 `.glb` 加载与引擎侧预处理管线

引擎直接读取标准 **glTF 2.0 `.glb`** 二进制文件，在 `ResourceManager`（可配合 Worker 避免阻塞主线程）完成一次性的 GPU 友好化预处理，无需维护额外的自研二进制中间文件格式：

1. **`.glb` 容器解析**：通过 `VFS`（[ResourceManager.md](./ResourceManager.md)）读取 `JSON Chunk` 与 `BIN Chunk`，按需切分网格、材质、皮肤（`skins`）与动画（`animations`）。
2. **网格双流整理**：
   - 提取 `POSITION / NORMAL / TEXCOORD_0 / TANGENT` 打包为 48 B Stream 0（缺失切线时自动生成 MikkTSpace/简易正交切线）；
   - 将 `JOINTS_0`（无论是 `UNSIGNED_BYTE` 还是 `UNSIGNED_SHORT`）统一规整为 **`Uint16Array` (`uint16x4`)**；将 `WEIGHTS_0`（`FLOAT` / `UNSIGNED_BYTE` / `UNSIGNED_SHORT`）归一化后重新确保 $\sum w_k = 1.0$ 并量化为 **`Uint16Array` (`unorm16x4`)**，写入 16 B Stream 1。
3. **骨架拓扑排序与对齐（`Skeleton`）**：
   - 将 glTF `skin.joints` 节点树做**拓扑重排**，保证所有骨骼满足 `parentIndex < boneIndex`（根骨骼位于靠前位置），同步重映射顶点 `joints` 索引与 `inverseBindMatrices` 顺序；
   - 计算每根骨骼的树深度 `depth` 与 `maxDepth`；
   - 从初始局部 TRS 提取 `restPose`；向上补齐到 **16 的倍数** 后向 `sharedSkeletonBuffer` 的 `PagedSlabAllocator` 申请空间上传。
4. **动画重采样与 Root 剥离（`AnimationClip`）**：
   - **定频采样**：按目标采样率（默认 `30 Hz`，支持单 Clip 配置 `60 Hz`）对 glTF 稀疏关键帧（`STEP / LINEAR / CUBICSPLINE`）统一重采样为密集 `LocalBonePose` 数组；未在当前 Clip 出现动画轨道的骨骼自动填充 `Skeleton.restPose`；
   - **纯文本侧车配置（`*.anim.json`）与 `.glb` 内置 `extras.rootMotion`**：
     - 推荐将动画包的 Root Motion 等导入配置保存在同目录同名纯文本侧车文件 **`*.anim.json`**（如 `Move.glb` 旁放 `Move.anim.json`，结构为 `{ "version": 1, "type": "anim", "clips": { "<clipName>": { "rootMotion": { ... } } } }`），便于 AI 直接读写、Git Diff 审查与美术重导 `.glb` 不丢配置；
     - 加载 `.glb` 时若同目录存在 `*.anim.json`，自动合并并优先覆盖 `.glb` 内置的 `animation.extras`；若无侧车文件则兼容回退读取 `.glb` 内置 `animation.extras`（不读取 glTF 根级 `extras`）：
     ```json
     {
       "rootMotion": {
         "enabled": true,                // 是否剥离根骨并烘焙 rootMotionTrack（具体用法由 *.animSM.js 决定）
         "mode": "FULL_3D",              // "NONE" | "XZ_ONLY" | "XZ_YAW" | "FULL_3D"
         "rootBone": "Root",             // 骨骼名或索引，缺省 0
         "useGravity": true,             // 仅 driveVelocity + FULL_3D 下生效（false 时覆盖 Y 速度并关闭 KCC 重力）
         "bakeRootRotToChildren": false  // 可选：仅 XZ_ONLY / NONE 生效；烘焙进显存前将 Root 相对 frame0 的旋转合入直接子骨骼（如 Skl_Root）并将 Root 旋转归位为 q0，消除 30fps 下 Root 极速翻转时的插值弦长缩水抖动
       }
     }
     ```
   - **相对 `frame0` 的 Root Motion 剥离**：设第 0 帧目标根骨局部变换为 $(p_0, q_0)$：
     - CPU 轻轨 `clip.rootMotionTrack` 存储相对 `frame0` 的位移 $p_f - p_0$（`FULL_3D` 取全三轴，`XZ_ONLY`/`XZ_YAW` 取 `xz` 且 `y=0`）、相对旋转 $q_0^{-1} \cdot q_f$（第 0 帧恒为 `(0,0,0)` 与单位四元数 `(0,0,0,1)`），以及烘焙期预计算的 **参考水平步速** `refSpeed = hypot(endX, endZ) / duration`（`1.0x` 播速下的局部根骨水平速率，供 Locomotion 播放倍率匹配使用）；
     - GPU 帧表里将被剥离的水平 `XZ` 统一锁回 **`restPos.xz`**（对 `Root` 即胶囊体原点 `(0, 0)`，消除如 `Move_Run_Ed_FootL` 等 `frame0` 带非零水平偏移在过渡到 `Wait` 时产生的前后漂移）；`XZ_YAW` 额外按 Swing-Twist 剥离相对 `q0` 的 Yaw 旋转；`FULL_3D` 额外将 `Y` 与旋转锁回 `frame0` 的 `(p0.y, q0)`，保证根骨为 `Hips` 时第 0 帧高度不陷地；
     - 若开启 **`bakeRootRotToChildren: true`**（仅 `XZ_ONLY` / `NONE`）：在烘焙 `poseData` 上传显存前，逐帧取 $\Delta R = q_0^{-1} \cdot q_f$，将 `rootBone` 的烘焙旋转锁回 $q_0$，并对其所有直接子骨骼 $c$ 执行 $\text{pos}'_c = \Delta R \cdot \text{pos}_c$、$\text{rot}'_c = \Delta R \cdot \text{rot}_c$。每帧合成世界姿态与 `rootMotionTrack` 位移 100% 不变，适用于 `Brake_180` 等在极短帧数内翻转 `Root` 并由 `Skl_Root` 反向抵消的动画（退出切回常规循环动作时需配合 `duration: 0` 硬切 + 翻转实体 `facingYaw`）。

---

## 5. CPU/GPU 协同 Root Motion 闭环与帧内流水线

### 5.1 Root Motion 闭环（零脚滑 + CPU KCC 碰撞解算）
为同时满足 **CPU 物理胶囊体碰撞/贴墙滑动/地形贴合** 与 **GPU 全骨架加速**，采用 **CPU 先步进相位 + 瞬时速度驱动 KCC + GPU 同帧复用相位**：

1. **时间推进与局部增量求取（`GPUAnimInstance.advance(dt)`）**：
   - 在每帧物理/KCC 更新**之前**，业务层使用与 `kcc.update` 完全一致的 `dt` 调用 `playerAnim.advance(dt)`；
   - 内部推进 `clipATime / clipBTime / blendWeight`，对 `clipA.rootMotionTrack`（过渡期间同步采样 `clipB` 按 `blendWeight` 混合）执行 O(1) 采样求得本帧局部增量 $(\Delta p_{\text{local}}, \Delta q_{\text{local}}, \Delta \text{yaw})$，自动处理循环回绕（跨尾帧）与倒放；
   - 结果写入零 GC 复用对象，可通过 `playerAnim.getRootMotionDelta()` 只读获取；同时置位 `_advancedThisFrame = true`，确保同帧后续 `GPUAnimationSystem.encodeCompute` 直接复用该相位、绝不重复步进。
2. **局部增量 → 世界速度（`GPUAnimInstance.computeRootMotionVelocity(outVel)`）**：
   - 将局部增量先乘角色节点 `scale`、再按角色朝向四元数旋转至世界空间，最后除以同一个 `dt` 得到瞬时速度：
     $$v_{\text{world}} = \frac{\text{rotate}(q_{\text{char}},\ \Delta p_{\text{local}} \odot \text{scale})}{dt}$$
   - 送入 Crashcat KCC 的 `character.linearVelocity`（未启用 Root Motion 的动作返回 `false`，平滑回退代码输入速度），由 KCC 完成贴墙、爬坡、跨台阶与重力解算，再经 `PhysicsSync.syncToScene()` 写回 `SceneNode`。
3. **双端精确同步下发（CPU → GPU）**：
   - 物理碰撞后的 `finalPos / finalRot` 经 `NodePatch` 更新 `SceneNode`；
   - 同帧 `GPUAnimationSystem.encodeCompute` 上传完全一致的 `(clipATime, clipBTime, blendWeight)` 供 `AnimSampleCS` 采样其余骨骼。
   - **结果**：CPU 只计算 **1 根** Root 骨头参与碰撞，GPU 拿到完全一致的时间戳计算其余几十上百根骨骼，**彻底杜绝脚滑（Foot Sliding）**。

#### 5.1.1 角色移动速度归属与 Root Motion 参考步速规则（Play-Rate Matching）
在 `AnimSM` + `KCC` 驱动的常规移动（Locomotion）场景中，遵循 **「KCC 加速度控速为主，Root Motion 作为参考步速反推播放倍率」** 原则：
1. **真实速度由 KCC 加速度积分决定（而非 Root Motion 覆写）**：
   - 角色控制器（如 `StandaloneFramework`）按配置的 `groundAccel / groundDecel / airAccel / airDecel` 对水平速度 `(velX, velZ)` 执行积分，在达到 `desiredSpeed`（跑/冲刺上限）后执行 **clamp**，保证起步平滑、松键/反向制动跟手且网络预测确定。
   - 积分后的真实水平速率 `actualSpeed = hypot(velX, velZ)` 写入 `EntityBlackboard.locomotion.speed` 驱动 `AnimSM`。
2. **Root Motion 提供参考步速（`ctx.refSpeed`）并驱动动画加速**：
   - 烘焙阶段在 `clip.rootMotionTrack.refSpeed` 记录动作 `1.0x` 播速下的自然水平步速；`AnimSM` 每帧结合节点缩放 `localScale` 与 `blend1d` 采样权重算出当前状态的 `ctx.refSpeed`。
   - 当角色真实速度高于或低于动作参考步速时，状态机 `speed` 回调（如 `calcMoveSpeed(ctx)`）按 $\text{playRate} = \text{clamp}(\text{actualSpeed} / \text{ctx.refSpeed},\ \text{minRate},\ \text{maxRate})$ 动态缩放播速，实现**不牺牲操控响应的零脚滑**。
   - **适用边界（Tip）**：`MATCH_SPEED` 仅适用于**整段位移接近匀速**的循环移动动作（如 `Move_Walk`、`Move_Run`、`Move_Dash`）；对于停步（`Ed_*`）、起步（`St_*`）等剧烈加减速的非匀速动作，禁止用平均 `refSpeed` 调速（末段速度趋近 0 易定格且与非匀速曲线失配），应改用固定 `1.0x` 播速、Distance Matching 或 `DRIVE_VELOCITY`。
3. **单一真源分工（`*.anim.json` 提取数据，`*.animSM.js` 决定用法）**：
   - `*.anim.json` 与 Animation 编辑器仅通过 `enabled` 开关决定是否剥离根骨并烘焙 `rootMotionTrack`（`pos / rot / refSpeed / cumDist`）；
   - 运行时具体如何使用这份轨道完全由 `*.animSM.js` 状态字段唯一决定：`driveVelocity: true`（直接驱动 KCC 位移）、`speedMatch`（按参考步速缩放播速）、`distanceMatch`（按累计距离反查帧），避免资产与状态机双真源冲突。

### 5.2 单帧 GPU 调度时序（Single `GPUCommandEncoder`）
```text
1. PatchNodesCS        -> 更新 SceneNode 局部参数 (含 Root Motion 碰撞后的 finalPos/finalRot)
2. AnimSampleCS        -> [骨骼级并行] 按 activeAnimIds 采样 Clip A/B/Layer，做 mix/nlerp 混合
                          输出局部 TRS (含 vec3f scale) 至 localBonePoses[skinOffset + b]
3. AnimHierarchyCS     -> [1 Workgroup = 1 骨架] 按 depth=0..maxDepth 在 Shared Memory 求 FK
                          乘 IBM 写入 @group(1) boneMatrices[skinOffset + b]；
                          若存在 BoneSocket，写回 socketNode.localPos/Rot 并置位 NODE_FLAG_LOCAL_DIRTY
4. TransformUpdate     -> [原有 LevelPage 逐层 Pass] 算角色根节点 worldMatrix，并将变化
                          自动向下传播至挂载在骨骼上的武器 SceneNode 与 GPUParticleSystem 发射器
5. ResetIndirectPass   -> 清零 indirectArgs.instanceCount
6. MultiFrustumCulling -> 主相机 + Shadow 一次剔除
7. ShadowPass          -> 读取 @group(1) boneMatrices[] 执行 VS 蒙皮阴影
8. Per-Camera GBuffer  -> 读取 @group(1) boneMatrices[] 执行 VS 蒙皮几何输出 (RenderBundle 零失效)
```

### 5.3 `AnimHierarchyCS` 片上内存优化（256 骨 + `mat4x4f` 支持）
- `AnimHierarchyCS` 采用 `1 Workgroup = 1 角色骨架`，在 `var<workgroup>` 内按 `depth` 层次逐层调用 `workgroupBarrier()` 完成 FK。
- **关键内存技巧**：由于任意 TRS 仿射矩阵（含任意不等比果冻缩放与组合旋转）第 4 行恒为 `(0, 0, 0, 1)`，片上 `var<workgroup>` 仅存储 **3 行 `vec4f`（48 B/骨）**——256 根骨骼仅占 **`12 KB`**，安全落入 WebGPU `16 KB` Workgroup 共享内存保障上限；最终写出至全局 `boneMatrices[]` 时补全第 4 行转置为标准列主序 `mat4x4f`（64 B/骨）。

---

## 6. `ShaderAssembler` 与 `DeferredRenderer` 整合规范

1. **`@group(1)` 布局扩展（[SharedLayouts.js](./src/rhi/SharedLayouts.js)）**：
   - `sceneReadGroup1Layout` 增加 `@binding(2) var<storage, read> boneMatrices : array<mat4x4f>;`。
   - `Scene` 构造时预分配初始 `boneMatricesBuffer`（或 64 B dummy），仅在 `PagedSlabAllocator` 扩页导致 Buffer 重建时触发 `rebuildReadGroup1()` 与 `cache.invalidateRenderBundles()`。
2. **`ShaderAssembler` 蒙皮 Hook 契约（[ShaderAssembler.js](./src/render/ShaderAssembler.js)）**：
   - `Effect` 支持 `skinned: true`（新增默认内置 `DefaultSkinnedPBRShader`）。
   - 当 `effect.skinned === true` 时，`vs_main` 自动读取 `@location(4) joints` 与 `@location(5) weights`、执行 4 骨骼 `mat4x4f` 混合：
     - **位置**：`skinnedPos = (skinMat * vec4f(in.position, 1.0)).xyz`
     - **切线**：`skinnedTangent = normalize((skinMat * vec4f(in.tangent.xyz, 0.0)).xyz)`
     - **法线（支持非等比果冻缩放）**：对 `skinMat` 左上 `3×3` 求伴随矩阵（`mat3x3f(cross(c1, c2), cross(c2, c0), cross(c0, c1))`）变换 `in.normal` 并归一化。
   - 随后将蒙皮后的局部坐标/法线/切线填入 `VertexInput` 传入 `user_vertex(skinnedIn, node, instanceIdx)`，再乘以 `node.worldMatrix`（支持角色整体再次被场景节点非等比缩放）。
3. **`DeferredRenderer` 双流绘制（[DeferredRenderer.js](./src/render/DeferredRenderer.js)）**：
   - `_getOrCreateSurfacePipeline(effect, passMode)` 根据 `effect.skinned` 决定挂接 1 个（48 B）或 2 个（48 B + 16 B）`vertexBuffers` 描述，仍共用同一个 `geometryPipelineLayout`。
   - 录制 `GPURenderBundle` 与直接绘制循环中，遇到 `mesh.isSkinned` 时额外执行 `pass.setVertexBuffer(1, mesh.skinVertexBuffer)`，满足 Safari Metal 对间接绘制每桶完整显式绑定的要求。

---

## 7. 演进路线 TODO

- [ ] **一期落地**：`PagedSlabAllocator`、`SceneNode` 160 B 扩展、`.glb` 预处理加载器、`AnimSampleCS` / `AnimHierarchyCS`、`ShaderAssembler` Skinned 管线与 `BoneSocket` 回写、CPU Root Motion 同步闭环。
- [ ] **同屏人群 LOD 分帧**：为 `AnimInstance` 加入降频掩码（远景 NPC 每 2~4 帧更新一次 `boneMatrices[]`，跳过帧直接复用上一帧结果）。
- [ ] **动态动画包围体**：在需要剧烈位移/拉伸特效时，由 `AnimHierarchyCS` 归约关键骨骼坐标写回 `SceneNode.localBounds` 防止视锥误剔除。
- [ ] **同骨架分部件换装共享**：支持多个子网格 `SceneNode`（头盔/铠甲/披风）共享同一角色实例的 `skinOffset`（只算 1 遍骨骼驱动多套 Mesh）。
- [ ] **动画帧数据半精度压缩**：`sharedClipPosesBuffer` 显存压力增大时，旋转四元数 `rot` 改用 `snorm16x4`（`pack4x16snorm` / `unpack4x16snorm`，不依赖 `'shader-f16'` 扩展且尾数精度高于 `f16`），位移与缩放视艺术表现需求可选 `pack2x16float`，将 `LocalBonePose` 从 48 B 压降至 24~32 B。
- [ ] **Morph Targets / 面部表情**：复用 `SceneNode.custom0` 预留位接入 BlendShape Storage Buffer。
- [ ] **开放世界超长流式防碎片兜底**：若 `sharedClipPosesBuffer` 长期混载出现碎片告警，切换启用 **保留方案 A（`1024 poses/页` 虚拟分页）**。
