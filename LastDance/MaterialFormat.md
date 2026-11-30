# LastDance 材质文件格式规范（`*.material.json` v1）

> **定位**：为 `LastDance`（WebGPU GPU-Driven 引擎）定义统一、扁平、自包含的原生材质文件格式 `*.material.json`。面向 AI 主导的资产生成、解析与快速迭代，与 [ARCHITECTURE.md](./ARCHITECTURE.md)、[ResourceManager.md](./ResourceManager.md) 及 [AnimationSystem.md](./AnimationSystem.md) 保持一致。

---

## 1. 设计原则

1. **命名直观、全称优先**：统一采用 `*.material.json` 后缀（例如 `hero_armor.material.json`），明确表达资产语义与 JSON 文本格式，开箱兼容编辑器高亮、格式化、Git Diff 与 JSON Schema 校验。
2. **纯扁平自包含（不支持 `extends` 继承）**：每个 `*.material.json` 独立完整地描述自身参数、贴图与渲染状态，不引入材质继承链，避免多层覆盖导致的管理混乱与隐式依赖；未显式填写的字段统一回退到引擎规范默认值。
3. **资源引用统一走 VFS 逻辑路径**：`shader` 与 `textures` 均使用 VFS 逻辑路径（如 `"/engine/shaders/pbr.wgsl"`、`"/characters/hero/textures/armor_albedo.ktx2"`），不引入魔法字符串 ID，内置资产与项目资产共用同一套加载、缓存与热替换管线。
4. **兼顾 `.glb` 导入与引擎扩展**：完整兼容 glTF 2.0 PBR 材质参数（含 `normalScale`、`uvTransform`、`alphaMode`、`doubleSided`、`emissive` HDR 强度），同时原生支持自定义 `.wgsl` Hook、`shadingModelId`、`custom0/1` 与 `customTex0/1`。

---

## 2. 完整示例

```json
{
  "version": 1,
  "name": "HeroArmor",

  "shader": "/engine/shaders/pbr.wgsl",

  "renderState": {
    "alphaMode": "opaque",
    "doubleSided": false,
    "castShadow": true
  },

  "params": {
    "baseColor": [1.0, 1.0, 1.0, 1.0],
    "emissive": [0.0, 0.0, 0.0],
    "metallic": 0.85,
    "roughness": 0.35,
    "ao": 1.0,
    "normalScale": 1.0,
    "alphaCutoff": 0.5,
    "shadingModelId": 0,
    "uvTransform": {
      "offset": [0.0, 0.0],
      "scale": [1.0, 1.0],
      "rotation": 0.0
    },
    "custom0": [0.0, 0.0, 0.0, 0.0],
    "custom1": [0.0, 0.0, 0.0, 0.0]
  },

  "textures": {
    "albedo": "/characters/hero/textures/armor_albedo.ktx2",
    "normal": "/characters/hero/textures/armor_normal.ktx2",
    "mr": "/characters/hero/textures/armor_orm.ktx2",
    "emissive": null,
    "custom0": null,
    "custom1": null
  },

  "sampler": {
    "addressModeU": "repeat",
    "addressModeV": "repeat",
    "addressModeW": "repeat",
    "magFilter": "linear",
    "minFilter": "linear",
    "mipmapFilter": "linear",
    "maxAnisotropy": 4
  }
}
```

> 除需要偏离默认值的字段外，其余字段均可省略。例如一个纯色材质仅需：
> ```json
> {
>   "version": 1,
>   "name": "RedPlastic",
>   "params": {
>     "baseColor": [0.85, 0.12, 0.12, 1.0],
>     "roughness": 0.3
>   }
> }
> ```

---

## 3. 字段规范详解

### 3.1 顶层字段

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `version` | `number` | `1` | 材质格式版本号，用于后续不兼容演进时的版本迁移 |
| `name` | `string` | 文件名（去后缀） | 材质可读名称，映射为 `mat.label` 与 GPU 调试标签 |
| `shader` | `string` | `"/engine/shaders/pbr.wgsl"` | 指向 `.wgsl` Hook 文件的 VFS 逻辑路径 |
| `renderState` | `object` | 见 3.2 | 管线渲染状态 |
| `params` | `object` | 见 3.3 | 材质 Uniform 参数 |
| `textures` | `object` | 见 3.4 | 固定 6 槽贴图引用 |
| `sampler` | `object` | 见 3.5 | 材质采样器配置 |

### 3.2 `renderState`（渲染状态）

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `alphaMode` | `"opaque" \| "mask" \| "blend"` | `"opaque"` | 对齐 glTF 2.0：`opaque` 走 GBuffer；`mask` 启用 `alphaCutoff` 丢弃（含 Shadow）；`blend` 走 Forward 半透明 |
| `doubleSided` | `boolean` | `false` | `false` 时 `cullMode: 'back'`，`true` 时 `cullMode: 'none'` |
| `castShadow` | `boolean` | `true` | 是否默认投射阴影（供节点实例化时作为默认标志参考） |

### 3.3 `params`（Uniform 参数）

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `baseColor` | `[r, g, b, a]` | `[1, 1, 1, 1]` | 线性空间基础反照率与不透明度 |
| `emissive` | `[r, g, b]` | `[0, 0, 0]` | 线性空间自发光颜色，允许 `> 1.0` 表示 HDR 强度 |
| `metallic` | `number` | `0.0` | 金属度系数（`0..1`），与 `mr` 贴图 **B 通道**相乘 |
| `roughness` | `number` | `0.5` | 粗糙度系数（`0..1`），与 `mr` 贴图 **G 通道**相乘（片元内钳制下限 `0.04`） |
| `ao` | `number` | `1.0` | 环境光遮蔽强度（`0..1`），与 `mr` 贴图 **R 通道**相乘 |
| `normalScale` | `number` | `1.0` | 切线空间法线贴图强度系数（缩放切线空间 `xy` 后归一化） |
| `alphaCutoff` | `number` | `0.5` | `alphaMode === "mask"` 时的丢弃阈值（`0..1`） |
| `shadingModelId` | `number` (`u32`) | `0` | 光照模型编号（`0` = 标准 PBR，预留皮肤/卡通/布料等） |
| `uvTransform` | `object` | `{ offset: [0, 0], scale: [1, 1], rotation: 0 }` | 对齐 glTF `KHR_texture_transform`：先 `scale`，再绕原点 `rotation`（弧度），最后 `+ offset` |
| `custom0` | `[x, y, z, w]` | `[0, 0, 0, 0]` | 自定义 `.wgsl` Hook 通用参数槽 0 |
| `custom1` | `[x, y, z, w]` | `[0, 0, 0, 0]` | 自定义 `.wgsl` Hook 通用参数槽 1 |

### 3.4 `textures`（贴图槽位）

与 `@group(3)` 的 6 个固定贴图槽位 1:1 对应。每个槽位支持以下三种取值：
- `null` 或省略：绑定 `ResourceManager` 内置 `1×1` 默认纹理。
- `string`（推荐简写）：直接填 VFS 逻辑路径（如 `"/textures/stone_albedo.ktx2"` 或 `"/textures/stone.png"`），色彩空间按槽位默认规则自动推断。
- `object`（显式覆盖加载选项）：
  ```json
  {
    "path": "/textures/neon_emissive.png",
    "colorSpace": "srgb",
    "mipmapped": true
  }
  ```

| 槽位名 | `@group(3)` 绑定 | 通道语义 | 默认色彩空间 | 缺失回退默认纹理 |
| :--- | :--- | :--- | :--- | :--- |
| `albedo` | `@binding(1)` | RGB = Albedo, A = Alpha | `srgb` | `white` (`[255,255,255,255]`, sRGB) |
| `normal` | `@binding(2)` | Tangent-space Normal (OpenGL +Y) | `linear` | `flatNormal` (`[128,128,255,255]`, linear) |
| `mr` | `@binding(3)` | R = AO, G = Roughness, B = Metallic (glTF ORM) | `linear` | `mrDefault` (`[255,255,255,255]`, linear) |
| `emissive` | `@binding(4)` | RGB = Emissive | `srgb` | `linearWhite` (`[255,255,255,255]`, linear) |
| `custom0` | `@binding(5)` | 由自定义 Shader 定义 | `linear` | `black` (`[0,0,0,255]`, linear) |
| `custom1` | `@binding(6)` | 由自定义 Shader 定义 | `linear` | `black` (`[0,0,0,255]`, linear) |

### 3.5 `sampler`（采样器配置）

直接对应 [ResourceManager.getSampler](./src/resource/ResourceManager.js) 的缓存键参数，省略则使用引擎 `defaultSampler`：

| 字段 | 可选值 | 默认值 |
| :--- | :--- | :--- |
| `addressModeU` / `addressModeV` / `addressModeW` | `"repeat" \| "clamp-to-edge" \| "mirror-repeat"` | `"repeat"` |
| `magFilter` / `minFilter` / `mipmapFilter` | `"linear" \| "nearest"` | `"linear"` |
| `maxAnisotropy` | 正整数（常用 `1` / `4` / `8`） | `1` |

---

## 4. `.wgsl` Shader 资源约定

- `shader` 字段直接指向 `.wgsl` 文件路径，引擎内置默认 PBR 挂载在 VFS 的 `"/engine/shaders/pbr.wgsl"`。
- `.wgsl` 文件仅允许实现 Hook 函数（及内部辅助函数），严格遵守 [ShaderAssembler.js](./src/render/ShaderAssembler.js) 的禁用检查（禁止声明 `@vertex`、`@fragment`、`@compute`、`@group`、`@binding`、`var<storage|uniform>` 及 `engine_*` 保留前缀）：
  - `fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface`
  - `fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput`
- 若 `.wgsl` 文件中只定义了其中一个 Hook（或文件为空），`ShaderAssembler` 自动为缺失一侧补齐转发至 `default_vertex(in)` / `default_fragment(in, mat)`。

---

## 5. GPU `MaterialDataSchema` 对齐布局（112 B）

为支持 `uvTransform` 与 `normalScale`，[StructSchema.js](./src/rhi/StructSchema.js) 中的 `MaterialDataSchema` 由 `80 B` 扩展为 `112 B`（严格 16 字节对齐，0 隐式 padding）：

```js
export const MaterialDataSchema = defineStruct('MaterialData', [
  ['baseColor',      'vec4f'], // 0..15
  ['emissive',       'vec3f'], // 16..27
  ['metallic',       'f32'],   // 28..31
  ['roughness',      'f32'],   // 32..35
  ['ao',             'f32'],   // 36..39
  ['alphaCutoff',    'f32'],   // 40..43
  ['shadingModelId', 'u32'],   // 44..47
  ['uvOffsetScale',  'vec4f'], // 48..63  (offset.x, offset.y, scale.x, scale.y)
  ['uvRotation',     'f32'],   // 64..67  (radians)
  ['normalScale',    'f32'],   // 68..71
  ['pad0',           'u32'],   // 72..75
  ['pad1',           'u32'],   // 76..79
  ['custom0',        'vec4f'], // 80..95
  ['custom1',        'vec4f'], // 96..111
]);
```

- `ResourceManager._writeMaterialUniform()` 负责将 JSON 中人类可读的 `uvTransform: { offset, scale, rotation }` 打包进 `uvOffsetScale` 与 `uvRotation`。
- `ShaderAssembler` 内置 `engine_transformUV(uv, mat)` 并在 `default_fragment` 中统一对 4 张标准 PBR 贴图应用变换后的 UV；`engine_applyNormalMap` 使用 `mat.normalScale` 缩放切线空间法线 `xy`。

---

## 6. `.glb` (glTF 2.0) → `*.material.json` 映射规范

`.glb` 作为源资产输入，导入或解析其 `materials[]` 时按如下规则生成 `*.material.json`（或等价运行时材质对象）：

| `.glb` (glTF 2.0) 字段 | `*.material.json` 目标字段 | 转换说明 |
| :--- | :--- | :--- |
| `name` | `name` | 缺省按 `material_<index>` 生成 |
| `pbrMetallicRoughness.baseColorFactor` | `params.baseColor` | 直接拷贝（glTF 为线性空间） |
| `pbrMetallicRoughness.metallicFactor` | `params.metallic` | glTF 缺省为 `1.0`（导出时需显式写入，避免落回引擎默认 `0.0`） |
| `pbrMetallicRoughness.roughnessFactor` | `params.roughness` | glTF 缺省为 `1.0`（导出时需显式写入，避免落回引擎默认 `0.5`） |
| `emissiveFactor` + `KHR_materials_emissive_strength` | `params.emissive` | `emissiveFactor * emissiveStrength` |
| `occlusionTexture.strength` | `params.ao` | 无 AO 贴图时为 `1.0` |
| `normalTexture.scale` | `params.normalScale` | 缺省为 `1.0` |
| `KHR_texture_transform`（来自 `baseColorTexture` 等） | `params.uvTransform` | 直接映射 `offset` / `scale` / `rotation` |
| `alphaMode` / `alphaCutoff` / `doubleSided` | `renderState.alphaMode` / `params.alphaCutoff` / `renderState.doubleSided` | `alphaMode` 转小写（`"opaque" \| "mask" \| "blend"`） |
| `pbrMetallicRoughness.baseColorTexture` | `textures.albedo` | 默认 `srgb` |
| `normalTexture` | `textures.normal` | 默认 `linear` |
| `pbrMetallicRoughness.metallicRoughnessTexture` (+ `occlusionTexture`) | `textures.mr` | 默认 `linear`（若 AO 与 MR 分离，导入管线应合包为单张 ORM 图） |
| `emissiveTexture` | `textures.emissive` | 默认 `srgb` |
| `samplers[i]` | `sampler` | glTF 常量枚举映射为 WebGPU 字符串枚举（`REPEAT` → `"repeat"` 等） |

---

## 7. 现有模块改造清单（落地参考）

1. **[StructSchema.js](./src/rhi/StructSchema.js)**：扩展 `MaterialDataSchema` 增加 `uvOffsetScale`、`uvRotation`、`normalScale`、`pad0`、`pad1`（80 B → 112 B）。
2. **[ShaderAssembler.js](./src/render/ShaderAssembler.js)**：
   - 增加单 `.wgsl` 文本拆分/检测能力（自动识别 `fn user_vertex` 与 `fn user_fragment` 是否存在）；
   - `default_fragment` 接入 `engine_transformUV` 与 `mat.normalScale`；
   - Pipeline 变体参数与材质 `renderState` 解耦。
3. **[ResourceManager.js](./src/resource/ResourceManager.js)**：
   - 升级 `createMaterial` / `updateMaterial` 支持 `normalScale`、`uvTransform`、`renderState` 与 `shader` 路径；
   - 新增 `loadMaterial(vfsPath)` 解析 `*.material.json` 并按路径缓存共享 `materialId`（维持跨模型/跨场景 `DrawBucket` 合批）。
4. **[DeferredRenderer.js](./src/render/DeferredRenderer.js)**：Pipeline 缓存键调整为 `(shaderPath, passMode, alphaMode, doubleSided, skinned)`，使同一份 `.wgsl` 自动复用双面、镂空与蒙皮变体。
