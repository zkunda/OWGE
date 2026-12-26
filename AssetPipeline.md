# OWGE 离线资产处理标准流程（`AssetPipeline.md`）

> **定位**：定义将 `projects/<ProjectName>/RawAssets/<Asset>/` 加工为运行期 `projects/<ProjectName>/Assets/<Asset>/` 的标准端到端流程，供开发者与 AI Agent 直接按步骤执行。相关格式规范见：[README.md](./README.md) · [GLBParser.md](./LastDance/GLBParser.md) · [KTX2Parser.md](./LastDance/KTX2Parser.md) · [MaterialFormat.md](./LastDance/MaterialFormat.md)。

---

## 1. 标准目录映射

`RawAssets/` 与 `Assets/` 保持路径一一对应：

```text
projects/<ProjectName>/
├── RawAssets/
│   ├── pipeline.json                    # 可选，项目加工默认值
│   └── <Asset>/
│       ├── <Asset>.glb                  # 原始合并模型（含网格、骨架、材质、贴图、动画）
│       └── textures/                    # 原始 PNG/JPG/TGA 贴图（可含未打包通道源图）
│           ├── textureA.png            # 普通贴图，继承项目默认值
│           ├── textureB.png            # 需要独立设置的贴图
│           └── textureB.meta.json      # 可选，仅覆盖 textureB 的例外项
└── Assets/
    ├── index.json                       # 服务端和发布工具清单（所有运行期文件 + 精确字节大小）
    └── <Asset>/
        ├── <Asset>.glb                  # 拆分后的主模型（0 条内嵌动画，含 extras.externalAnimations）
        ├── manifest.json                # glb-editor.mjs 生成的动画分组清单
        ├── Animations/                  # 按前缀拆分的纯动画 .glb 分组
        │   └── <Group>.glb
        ├── materials/                   # 按 glTF materials[] 生成的 *.material.json (v1)
        │   └── <MaterialName>.material.json
        └── textures/                    # 转换后的原生 .ktx2（KTX_SS_NONE + 预烘焙 Mipmap）
            └── <TextureName>.ktx2
```

---

## 2. 第 1 步：模型与动画分离

使用引擎内置 CLI 工具 [LastDance/Editor/Animation/glb-editor.mjs](./LastDance/Editor/Animation/glb-editor.mjs)（纯 Node ESM，零依赖）。

### 2.1 预检
```bash
node LastDance/Editor/Animation/glb-editor.mjs inspect \
  projects/<ProjectName>/RawAssets/<Asset>/<Asset>.glb \
  --list-meshes --prefix-stats
```

### 2.2 一键拆分
```bash
node LastDance/Editor/Animation/glb-editor.mjs split \
  projects/<ProjectName>/RawAssets/<Asset>/<Asset>.glb \
  -o projects/<ProjectName>/Assets/<Asset> \
  --mesh-name <Asset>.glb \
  --anims-dir Animations \
  --by-prefix \
  --min-group-size 2
```

产出：
- `Assets/<Asset>/<Asset>.glb`：纯模型 + 骨架，写入 `extras.externalAnimations` 索引。
- `Assets/<Asset>/Animations/*.glb`：按 `_` 前缀分组的纯动画 `.glb`（少于 `2` 条的归入 `misc.glb`）。
- `Assets/<Asset>/manifest.json`：分组、动作名、文件大小与时长汇总。

> **关于主 `.glb` 内嵌贴图**：默认 `extractMeshGLB` 会保留内嵌 PNG 以兼容直接 `loadGLB()`。若项目约定强制走 `*.material.json` + `.ktx2`，可在拆分时或后续管线中明确选择剥离内嵌贴图。

---

## 3. 第 2 步：贴图离线转换为 `.ktx2`

### RawAssets 默认配置与单资源覆盖

**普通资源无需 meta 文件。** 在 `projects/<ProjectName>/RawAssets/pipeline.json` 统一设置项目默认值。只给少数需要独立设置的源文件添加同目录、同名的 `<文件主名>.meta.json`。加工工具不批量生成空 meta，也不要求每个模型或贴图都配一份。先按下文生成完整 KTX2 和材质，再执行 §5 的分档发布。

项目默认配置示例（`RawAssets/pipeline.json`）

```json
{
  "version": 1,
  "texture": {
    "streaming": {
      "enabled": true,
      "levels": [64, 256, 512, 1024, 2048, 4096]
    }
  }
}
```

上例中，2048 方图 `textureA.png` 直接得到 64 及以下的基础组、128 与 256 合并组，以及 512、1024、2048 各自独立的组。超出原图的档位不产生文件。

若 `textureB.png` 需要从 128 开始，只添加 `RawAssets/<Asset>/textures/textureB.meta.json`，继承项目的启用状态。

```json
{
  "version": 1,
  "type": "texture",
  "streaming": { "levels": [128, 512, 1024, 2048] }
}
```

- **覆盖顺序**：引擎默认值 → `pipeline.json` 中的 `texture` → 单图 meta。对象按字段覆盖，数组整组替换。删除 meta 即恢复继承。若要单图退出分档，把上例的 `streaming` 改为 `{ "enabled": false }`。
- **兼容性**：项目和单图均未启用时沿用原完整文件。启用后若未指定档位，使用上例的默认序列。无效配置报出具体路径。同目录存在多个同主名源图时，禁止将一份 meta 静默套用到多个源图。
- **发布边界**：配置文件只用于加工，不改变材质引用筛选规则，不复制到 Assets 或首包。运行时只读加工结果。分组、文件命名与清单字段见 [Texture Streaming](./LastDance/TextureStreaming.md)。

### 3.1 工具路径
- **macOS**：`./utils/KTX/osx/ktx`
- **Windows**：`.\utils\KTX\win\ktx.exe`
- **Linux**：`./utils/KTX/linux/ktx`

（缺失时按 [README.md](./README.md) §1.5 从 Khronos `KTX-Software` Release 获取。）

### 3.2 转换范围与格式规则
- **默认范围**：仅转换模型 `materials[]` 实际引用的贴图（与 `gltf.images[]` 对应），避免把 `RawAssets/<Asset>/textures/` 中已合包或未使用的原始源图（如独立的 `*_AO.png`、`*_Rgh.png`、`*_Mtl.png`、`*_Thc.png`、LUT）重复转入 `Assets/`。
- **格式约束**：当前 [KTX2Parser.js](./LastDance/src/resource/KTX2Parser.js) 仅支持 **`KTX_SS_NONE`（无超压缩）** 的原生 ASTC 4×4/6×6/8×8/10×10（UNORM/SRGB）与未压缩 RGBA8/RGBA16F。
- **色彩空间映射**：

| 贴图用途 | 推荐格式 | 参数 |
| :--- | :--- | :--- |
| `albedo` / `emissive` | `ASTC_4x4_SRGB_BLOCK`（`vkFormat=158`） | `--generate-mipmap` |
| `normal` / `mr` (ORM) / `occlusion` | `ASTC_4x4_UNORM_BLOCK`（`vkFormat=157`） | `--generate-mipmap` |

> 若同一张贴图同时被 sRGB 槽位和 linear 槽位引用，处理脚本应直接报错退出，避免色彩空间冲突。

### 3.3 单张转换命令示例（macOS）
```bash
# Albedo / Emissive (sRGB)
./utils/KTX/osx/ktx create \
  --format ASTC_4x4_SRGB_BLOCK \
  --generate-mipmap \
  projects/<ProjectName>/RawAssets/<Asset>/textures/Example_Alb.png \
  projects/<ProjectName>/Assets/<Asset>/textures/Example_Alb.ktx2

# Normal / ORM (Linear)
./utils/KTX/osx/ktx create \
  --format ASTC_4x4_UNORM_BLOCK \
  --generate-mipmap \
  projects/<ProjectName>/RawAssets/<Asset>/textures/Example_Nrm.png \
  projects/<ProjectName>/Assets/<Asset>/textures/Example_Nrm.ktx2
```

---

## 4. 第 3 步：生成 `*.material.json` (v1)

严格遵循 [MaterialFormat.md](./LastDance/MaterialFormat.md) §3 与 §6：

- **落盘路径**：`projects/<ProjectName>/Assets/<Asset>/materials/<MaterialName>.material.json`（文件名对非 `[a-zA-Z0-9._-]` 字符替换为 `_`）。
- **默认 `shader`**：`"/engine/shaders/pbr.wgsl"`。
- **贴图引用**：统一使用 VFS 逻辑路径 `"/Assets/<Asset>/textures/<ImageName>.ktx2"`，未使用的槽位填 `null`。
- **glTF 字段映射要点**：
  - `metallicFactor` / `roughnessFactor` 缺省按 glTF 规范显式写入 **`1.0`**（不要落回引擎默认 `0.0` / `0.5`）。
  - `emissive` = `emissiveFactor * KHR_materials_emissive_strength.emissiveStrength`。
  - `alphaMode` 转小写（`"opaque" | "mask" | "blend"`）；`castShadow` 默认为 `alphaMode !== "blend"`。
  - `uvTransform` 取自 `KHR_texture_transform`（无则 `{ offset: [0, 0], scale: [1, 1], rotation: 0 }`）。
  - `sampler` 将 glTF 常量映射为 WebGPU 字符串枚举（`10497` → `"repeat"`，`33071` → `"clamp-to-edge"`，`33648` → `"mirror-repeat"`，`9729` / `9987` → `"linear"`），建议默认 `maxAnisotropy: 4`。

---

## 5. 第 4 步：生成 `Assets/index.json`

对完成 §2～4 的项目，在仓库根目录执行最后一道加工步骤。将示例项目名换成目标项目名。

```bash
node LastDance/Editor/Texture/texture-streaming.mjs projects/Example
```

[分档 CLI](./LastDance/Editor/Texture/texture-streaming.mjs) 以 Assets 中已转换的完整 KTX2 为输入，在同一目录写入分组并生成索引。普通贴图沿用完整文件。分档以基础 KTX2 内的 OWGE.streaming 为准，保留各增量即可重新分组或恢复完整贴图。仅首次迁移旧格式时需要保留原索引和增量。生成文件名冲突或增量文件遭到改写时，先检查源文件并在干净的输出目录重建。

可选参数 `--external-materials` 仅用于由 glb-editor 拆分且已完整制作外部材质的模型。它会改写 Assets 中的主 GLB，移除内嵌图片，保留骨架和 externalAnimations。检查所有材质名与同目录 `materials/<名称>.material.json` 一一对应。未指定此参数时保留 GLB 原件，下载 GLB 仍可能包含内嵌图片。工具不改 RawAssets。

扫描 `projects/<ProjectName>/Assets/` 下全部运行期文件（排除 `index.json` 本身与 `.DS_Store`），按路径排序写入：

```json
{
  "files": [
    { "path": "/Assets/<Asset>/<Asset>.glb", "size": 51212288 },
    { "path": "/Assets/<Asset>/materials/Example.material.json", "size": 912 },
    { "path": "/Assets/<Asset>/textures/Example_Alb.ktx2", "size": 786896 }
  ]
}
```

`size` 必须为磁盘上的**精确字节数**。上述为旧版最小示例。CLI 为每个文件写入 SHA-256 `hash`，增量文件同样独立登记。分组只写入[基础图 KVD](./LastDance/TextureStreaming.md)，此清单不下发给运行时。

---

## 6. 第 5 步：验收清单

每次加工完成后必须执行以下校验（全部通过才算完成）：

1. **主 `.glb`**：用 `LastDance/Editor/Animation/glb-core.mjs` 的 `readGLBJsonOnly()` 检查：
   - `animations.length === 0`；
   - `extras.externalAnimations.files` 中所有相对路径均存在；
   - `extras.externalAnimations.clips` 条数与预期一致。
2. **`.ktx2` 贴图**：用 `LastDance/src/resource/KTX2Parser.js` 的 `parseKTX2Header()` 检查每张贴图：
   - 启用分档后，抽查无 meta 继承、单图覆盖、单图关闭和删除 meta 恢复默认四种情况。逐层核对各组与原链一致且无重复或缺失，配置文件不进入运行时清单；
   - `supercompressionScheme === 0`；
   - `vkFormat` 为 `158`（`ASTC_4x4_SRGB_BLOCK`）或 `157`（`ASTC_4x4_UNORM_BLOCK`）等引擎支持格式。
3. **`.material.json`**：每份 JSON 含 `version: 1`、`name`、`shader`、`renderState`、`params`、`textures`，且所有非 `null` 的 VFS 贴图路径在磁盘上均存在。
4. **`Assets/index.json`**：每条记录对应的文件均存在，且 `fs.statSync(file).size === entry.size`。
