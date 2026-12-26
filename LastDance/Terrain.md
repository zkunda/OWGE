# OWGE (`LastDance`) Quadtree Terrain 系统架构与格式规范

本文档定义 `LastDance` 引擎通用的 **CDLOD 四叉树流式地形系统**（`owge.terrain.v1`）：涵盖数据格式、固定显存 LRU Chunk Pool、CPU 细分调度、GPU 搭车多视锥 AABB 剔除与 G-Buffer / Shadow 渲染管线。

---

## 1. 设计原则

- **数据与绑定独立，Pass 调度搭便车**：
  - 地形有专属的 `TerrainPatch` 结构与 5 张固定 Pool `Texture2DArray`，不侵入 `SceneNode[]`、`DrawBucket`、`SurfacePipelineCache` 与 `GPURenderBundle`。
  - 剔除搭车现有 `ResetIndirectPass` 与 `MultiFrustumCullingPass`（同 Compute Pass 内追加 1 次 `cs_cull_terrain` dispatch，复用同一份 `frustums[]` 与 `uScene`）。
  - 绘制搭车现有 `ShadowPass` 与 `ThinGBufferPass`（在 `executeBundles` 后执行 1 次共享规则 Grid Mesh 的 `drawIndexedIndirect`）。
- **零自定义二进制容器**：元数据采用纯 JSON（`terrain.meta.json`），各通道瓦片全部采用标准 `.ktx2`，复用 `VFS` 与 `KTX2Parser`。
- **固定显存封顶**：所有 Chunk 纹理池在初始化时一次性分配，换入 Chunk 仅执行 `queue.writeTexture(..., origin: [0, 0, layer])`，运行期 **0 新建 `GPUTexture`、0 重建 `GPUBindGroup`**。

---

## 2. 资产格式：`owge.terrain.v1`

### 2.1 `terrain.meta.json`

```json
{
  "format": "owge.terrain.v1",
  "name": "KokiriForest_01",
  "era": "child",
  "worldScale": 500.0,
  "heightScale": 800.0,
  "texDim": 260,
  "margin": 2,
  "activeTexels": 256,
  "heightFormat": "r16uint",
  "materialFormat": "rgba8uint",
  "aoFormat": "bc5-rg-unorm",
  "giFormat": "bc6h-rgb-float",
  "materials": [
    { "index": 0, "uvScale": [0.25, 0.25] }
  ],
  "nodes": [
    {
      "id": "1000000000",
      "lod": 0,
      "center": [0.0, 0.0],
      "size": 1000.0,
      "parent": null,
      "children": ["1100000000", "1100000001", "1100000002", "1100000003"],
      "quadrant": 0,
      "hght": "/scenes/.../terrain/1000000000_hght.ktx2",
      "mate": "/scenes/.../terrain/1000000000_mate.ktx2",
      "ao": "/scenes/.../terrain/1000000000_ao.ktx2",
      "gi": "/scenes/.../terrain/1000000000_gi.ktx2",
      "minY": 0.0,
      "maxY": 146.5018
    }
  ]
}
```

- **有效采样区间**：`texDim = 260` 包含四周各 `margin = 2` 像素边界，Chunk 局部坐标 `u, v ∈ [0, 1]` 映射到纹理像素坐标 `margin + uv * activeTexels`（即 `[2, 258]`），天然消除双线性滤波与邻块渗色。
- **稀疏通道继承**：平坦区域子节点可省略 `hght` / `mate` / `ao` / `gi`，运行时自动向上回溯最近拥有该通道的祖先 `slotId`，并计算对应的子象限 UV 缩放与偏移 `(scale, offsetX, offsetY)`。

### 2.2 场景声明（`*.scene.json`）

```json
{
  "terrain": {
    "meta": "/scenes/KokiriForest_Child/terrain/terrain.meta.json",
    "castShadow": true,
    "validUvRatio": [0.997807, 0.997807],
    "gridSegments": 32,
    "splitFactor": 2.2
  }
}
```

- 90 层地表纹理数组复用现有 `sceneDoc.bake.terrainTextureArrays`（`alb` / `cmb`）并直接通过 `@group(3)` 读取，不重复占用显存。

---

## 3. 固定显存 LRU Chunk Pool

| Pool 名称 | WebGPU 格式 | 尺寸与层数 | 槽位映射 | 显存估算 |
|---|---|---|---|---|
| `heightPool` | `r16uint` | `260×260×64` | 槽位 `s` → 层 `s` | ~8.6 MB |
| `materialPool` | `rgba8uint` | `260×260×128` | 槽位 `s` → 层 `2s`（4 材质 ID，`127`=空）、`2s+1`（4 权重） | ~34.6 MB |
| `aoPool` | `bc5-rg-unorm` | `260×260×64` | 槽位 `s` → 层 `s`（`R`=Baked AO, `G`=太阳静态阴影） | ~4.3 MB |
| `giPool` | `bc6h-rgb-float` | `260×260×192` | 槽位 `s` → 层 `6s..6s+5`（6 层交错 MonoSH GI） | ~13.0 MB |

- Root 节点（LOD 0）常驻 `pinned = true` 永不淘汰；
- 每帧按并发上限（默认 8）异步通过 `VFS` 拉取并按上传预算（默认 4 块/帧）写入 Pool；
- 只有当父节点的 4 个子节点所需基础通道均已就绪时才切换细分，未就绪时由父节点无缝兜底。

---

## 4. 每帧调度与 GPU 管线分工

### 4.1 CPU（`TerrainSystem.update(camera)`）
1. 从 Root 递归遍历 Quadtree，按相机到 Chunk AABB 距离做细分（`D_merge = 1.25 * D_split` 防抖）。
2. 结合主相机视锥做 **Streaming 优先级加权**：视锥内高优拉取精细块；视锥外降优且限制最大细分层级，防止相机背后挤爆 LRU 池，同时保留粗 LOD 块用于阴影投射。
3. 遍历活跃叶节点集合，查询 4 邻边（`-X, +X, -Z, +Z`）相邻叶节点 LOD 差值，编码为 `hiatusMask`（低 4 位）。
4. 打包活跃叶节点（通常 60~120 个）写入 `terrainPatchesBuffer`（每节点 `96 B`，含精确 AABB `[minXYZ, maxXYZ]`、各通道 `slotId` 与祖先 UV 变换、`hiatusMask`）。

### 4.2 GPU 剔除（`cs_cull_terrain`，搭车 `MultiFrustumCullingPass`）
- 与场景对象共享 `@group(0)`（`uEngine`）、`uScene` 与 `frustums[]`；
- 在 `ResetIndirectPass` 末尾清零 `terrainIndirectArgs[0..viewCount-1].instanceCount`；
- 在 `MultiFrustumCullingPass` 末尾追加 1 次 `dispatchWorkgroups(ceil(activePatchCount / 64))`：
  - 对每个 `TerrainPatch` 用精确 **AABB** 测试 `0..viewCount-1` 所有视锥（主相机 + 阴影视角）；
  - 阴影视角检查 `castShadow` 开关；
  - 通过则 `atomicAdd(&terrainIndirectArgs[viewId].instanceCount, 1u)` 并写 `visibleTerrainIds[viewId * maxPatches + localSlot] = patchIdx`。

### 4.3 GPU 绘制（`TerrainRenderer`，搭车 `ShadowPass` / `ThinGBufferPass`）
- **共享规则 Grid Mesh**：默认 `32×32` 格（`33×33` 顶点，仅 1 份静态 VB/IB），全图地形仅 **1 次 `drawIndexedIndirect`**。
- **BindGroup 布局**：
  - `@group(0)`：`engineGroup0`（`uEngine`）
  - `@group(1)`：`terrainViewGroup1`（`uScene` + `uView` 动态偏移 + `visibleTerrainIds` + `uTerrainDraw` 动态偏移）
  - `@group(2)`：`terrainDataGroup2`（`uTerrainParams` + `terrainPatches[]` + `terrainMaterials[]` + `heightPool` + `materialPool` + `aoPool` + `giPool` + `linearSampler`）
  - `@group(3)`：`scene.getBakeGroup3(0, renderer)`（直接复用 `@binding(0)` `uBakeEnv`、`@binding(5)` `bakeSampler`、`@binding(6..7)` 90 层 `terrainAlbArray` / `terrainCmbArray`）
- **VS（`vs_terrain`）**：按 `hiatusMask` 将粗邻边上的奇数顶点对齐到偶数顶点消除 T-Junction 裂缝；用 `textureLoad` 对 `heightPool`（`r16uint`）做 4 点双线性采样还原世界高度 `Y`（`h / 65535.0 * heightScale`），并用中心差分计算几何法线。
- **FS（`fs_terrain_gbuffer`）**：
  - 采 `materialPool` 获取 4 组 `(matId, weight)`，结合 `terrainMaterials[matId].uvScale` 与 `validUvRatio` 采样 90 层 `terrainAlbArray` / `terrainCmbArray` 做 4-way Splatting（Albedo + 切线空间法线 + Roughness）；
  - 采 `aoPool` 与 `giPool`（MonoSH GI 累加进 `RT3`），按 OWGE Thin G-Buffer 约定输出 `RT0..RT3`。
- **FS（`fs_terrain_shadow`）**：空片元仅写 Reversed-Z 深度。

---

## 5. 模块清单

| 文件 | 职责 |
|---|---|
| `LastDance/src/scene/TerrainSystem.js` | `terrain.meta.json` 解析、Quadtree LOD 调度、LRU Chunk Pool、异步 `.ktx2` 加载与 `terrainPatches` 打包 |
| `LastDance/src/shaders/compute/terrain_cull.wgsl.js` | `cs_reset_terrain_indirect` 与 `cs_cull_terrain`（多视锥精确 AABB 剔除） |
| `LastDance/src/shaders/terrain/terrain_surface.wgsl.js` | `vs_terrain`、`fs_terrain_gbuffer`、`fs_terrain_shadow` |
| `LastDance/src/render/TerrainRenderer.js` | 共享 Grid Mesh、3 条 Pipeline、Pass 编码钩子 |
