# LastDance GLB 二进制解析与加载器设计（`GLBParser`）

> **定位**：为 `LastDance` 提供零第三方依赖、无 WebGPU 强耦合的 glTF 2.0 二进制容器（`.glb`）解析器（[GLBParser.js](./src/resource/GLBParser.js)），并通过 [ResourceManager.loadGLB](./src/resource/ResourceManager.js) 无缝对接引擎的 `Mesh`、`Skeleton`、`Material`、`Texture` 与 `SkinMesh` 管线。

---

## 1. 职责分层

| 层级 | 模块 | 职责边界 |
| :--- | :--- | :--- |
| **纯数据解析层** | [GLBParser.js](./src/resource/GLBParser.js) | 只读 `ArrayBuffer` / `Uint8Array`，解析 glTF 2.0 JSON + BIN Chunk，输出纯 JS 结构化数据（TypedArray），**不碰任何 WebGPU API**，可在 Node 工具链或 Worker 中独立运行 |
| **GPU 资产注册层** | [ResourceManager.loadGLB](./src/resource/ResourceManager.js) | 通过 VFS 读取 `.glb`，将解析产物按唯一键缓存并注册为 `Skeleton`、`GPUTexture`、`Material` 与静态/蒙皮 `Mesh` |

---

## 2. 二进制容器与 Accessor 解码

### 2.1 GLB 头部与 Chunk 扫描
- 校验 12 字节文件头：`magic === 0x46546C67 ('glTF')`、`version === 2`、`totalLength <= buffer.byteLength`。
- 按顺序扫描 Chunk（每块 8 字节头 `chunkLength + chunkType`）：
  - `0x4E4F534A ('JSON')`：UTF-8 解码并 `JSON.parse()`；
  - `0x004E4942 ('BIN\0')`：零拷贝切片为 `Uint8Array` 二进制视图。

### 2.2 `readAccessor()` 解码策略
- 支持全部 glTF `componentType`（`BYTE=5120`、`UNSIGNED_BYTE=5121`、`SHORT=5122`、`UNSIGNED_SHORT=5123`、`UNSIGNED_INT=5125`、`FLOAT=5126`）与 `type`（`SCALAR`、`VEC2`、`VEC3`、`VEC4`、`MAT2`、`MAT3`、`MAT4`）。
- **快速路径**：当 `bufferView` 紧凑无交错（`stride === elemBytes`）、无需 `normalized` 转换且字节对齐满足要求时，直接基于 `TypedArray` 视图拷贝。
- **通用路径**：支持任意 `bufferView.byteStride` 交错读取与 `accessor.normalized` 整型归一化（例如 `WEIGHTS_0` 以 `UNSIGNED_BYTE` / `UNSIGNED_SHORT` 存储时自动归一化到 `[0, 1]`）。
- 当 `accessor.bufferView === undefined` 时按 glTF 规范返回全零数组。

---

## 3. 几何、骨架与材质提取规范

### 3.1 静态与蒙皮网格（`meshes[]`）
- 仅处理标准三角形图元（`mode === 4` 或省略），按图元（`primitive`）输出独立几何描述：
  - `positions`（`Float32Array`）与 `bounds`（自动计算包围球 `[cx, cy, cz, radius]`）；
  - `indices`（`Uint16Array` / `Uint32Array`，无索引时自动生成 `0 .. vertexCount - 1`）；
  - `normals`（缺失 `NORMAL` 属性时自动计算平滑顶点法线）；
  - `uvs`（`TEXCOORD_0`，缺失时补零）；
  - `tangents`（`TANGENT`，缺失为 `null`，由 `registerMesh` 填充默认 `[1, 0, 0, 1]`）；
  - `joints`（`JOINTS_0` → `Uint16Array`）与 `weights`（`WEIGHTS_0` → `Float32Array`），用于 `ResourceManager.registerMesh` 生成 Stream 1 蒙皮顶点缓冲（16 B/顶点）。

### 3.2 骨架自动拓扑排序（`skins[]`）
[ResourceManager.registerSkeleton](./src/resource/ResourceManager.js) 与 GPU 骨骼 FK 更新严格要求 **`parentIndex < boneIndex`**，但 glTF `skins[].joints` 并不保证拓扑顺序。`GLBParser` 在解析期自动完成重排：
1. 根据 `json.nodes[].children` 建立节点父指针映射 `nodeParentMap`；
2. 对 `skin.joints` 执行 DFS 拓扑排序，生成新旧关节下标映射表 `oldToNew`；
3. 按新拓扑序重新排列 `parentIndices`、`restPos`、`restRot`、`restScale`、`inverseBindMatrices` 与 `jointNames`；
4. 同步遍历引用该 `skin` 的所有蒙皮图元，将其 `JOINTS_0` 顶点关节下标通过 `oldToNew` 重映射，确保蒙皮权重与重排后的骨架 100% 对齐。

### 3.3 材质与内嵌图片（`materials[]` / `images[]`）
- 严格遵循 [MaterialFormat.md](./MaterialFormat.md) 第 6 节的 glTF 字段映射表：
  - `metallicFactor` / `roughnessFactor` 遵循 glTF 缺省值 `1.0`；
  - `emissive` 自动乘以 `KHR_materials_emissive_strength.emissiveStrength`；
  - `uvTransform` 解析自 `KHR_texture_transform`；
  - `normalScale` 解析自 `normalTexture.scale`；
  - `alphaMode`（转小写）、`alphaCutoff`、`doubleSided` 映射到 `renderState` 与 `params`；
  - `samplers[]` 枚举映射为 WebGPU `addressModeU/V`、`magFilter`、`minFilter`、`mipmapFilter`。
- 内嵌图片按 `bufferView` 零拷贝切出 `bytes` + `mimeType`；外部引用保留 `uri`。

### 3.4 节点层级与动画轨道（`nodes[]` / `scenes[]` / `animations[]`）
- `nodes[]` 保留每个节点的局部 TRS、`parentIndex`、`meshIndex`、`skinIndex` 与 `children`；
- `animations[]` 提取每条动画的 `name`、`duration` 及所有 `channels`（`targetNode`、`path`、`interpolation`、`times`、`values`），供后续 GPU 动画烘焙管线消费。

### 3.5 自定义扩展数据（`extras`）
`GLBParser` 原样透传 glTF 根级 `json.extras` 以及每条动画的 `animations[].extras`，供引擎资产管线消费：

1. **根级 `json.extras.externalAnimations`（外部拆分动画包索引）**
   用于将大型角色的上百/上千条动画按分组拆分到独立动画 `.glb` 文件中（主 `.glb` 只留网格、材质、骨架与轻量索引），实现按需懒加载：
   ```json
   {
     "externalAnimations": {
       "files": [
         "Animations/Wait.glb",
         "Animations/Move.glb",
         "Animations/Sword.glb"
       ],
       "clips": {
         "Wait": [0, 0, 1.5],
         "Move_Dash": [1, 0, 0.72],
         "Sword_Attack_Horizontal1_From_L": [2, 4, 0.65]
       }
     }
   }
   ```
   - **`files: string[]`**：外部动画 `.glb` 文件列表；支持相对主 `.glb` 所在目录的相对路径（如 `"Animations/Move.glb"`），也支持以 `/` 开头的 VFS 绝对路径。
   - **`clips: Record<string, [fileIndex, animIndex, duration?]>`**：以动作名为键的紧凑映射表：
     - `tuple[0]`（`fileIndex`）：对应 `files[]` 的数组下标；
     - `tuple[1]`（`animIndex`）：该动作在目标外部 `.glb` 的 `animations[]` 中的下标；
     - `tuple[2]`（`duration`，可选）：动作时长（秒），用于未加载外部文件前的目录展示与估算。
   - **加载与合并机制**：
     - [MeshAndGLBLoader.loadGLB](./src/resource/MeshAndGLBLoader.js) 解析主 `.glb` 时将 `files` 统一归一化为 VFS 路径，产出 `glbAsset.externalAnimations`（`{ files, clips: Map }`），并将全部外部动作名并入 `glbAsset.allAnimationNames` 与 `glbAsset.hasAnimation(name)`；
     - 外部动画 `.glb` 仅包含骨架节点名与 `animations[]`（不含重复网格与纹理），通过 [AnimationResourceStore.loadAnimationGLB](./src/resource/AnimationResourceStore.js) **按骨骼名匹配**重映射到主 `.glb` 骨架（不要求节点下标一致）；
     - 业务调用 `ensureGLBAnimationClipAsync`、`GPUAnimInstance.setClipAsync` 或 `AnimSM.playMontageAsync` 时，若目标动作尚未载入，引擎按 `clips.get(name).path` 自动按需加载对应分组 `.glb`（自带并发去重与已加载路径缓存），合并进 `glbAsset.animations` 后即时烘焙上传 GPU。

2. **单动画 `animations[].extras.rootMotion`（Root Motion 元数据）**
   记录单条动画的根骨骼位移剥离策略（`enabled`、`mode`、`rootBone`、`useGravity`），由编辑器 [AnimationResourceEditor](./Editor/Animation/AnimationResourceEditor.js) 通过 `patchAnimationExtrasGLB` 无损写回，详见 [AnimationSystem.md](./AnimationSystem.md) 第 4 节。

---

## 4. `ResourceManager.loadGLB()` 运行时接入

```js
const asset = await resources.loadGLB('/models/hero.glb', {
  persistent: false,
  decodeTextures: true,
  shader: '/engine/shaders/pbr.wgsl',
});
```

内部流程：
1. 通过 `vfs.readAll()` 读取 `.glb` 并调用 `parseGLB()`；
2. 缓存键按 `${path}#skin:${i}` 注册全部 `Skeleton`；
3. 按 `${path}#img:${i}` + 色彩空间（`albedo`/`emissive` 为 `srgb`，`normal`/`mr` 为 `linear`）解码内嵌图片并生成 GPU Blit Mipmap；
4. 按 `${path}#mat:${i}` 创建共享材质（绑定指定 `.wgsl` Shader 与映射后的 `renderState`）；
5. 按 `${path}#mesh:${mIdx}:${pIdx}` 注册静态或蒙皮 `Mesh`（自动关联 `skeleton`）。

---

## 5. 当前边界与演进方向

- **已支持**：标准未压缩 `.glb`、多图元、静态/蒙皮网格、乱序骨架拓扑重排、PBR 材质与扩展（`KHR_materials_emissive_strength`、`KHR_texture_transform`）、内嵌图片、节点层级与动画轨道。
- **暂不包含**：Draco / `EXT_meshopt_compression` 几何压缩、Morph Targets（`weights` 变形目标）、外部 `.bin` 散文件（`.gltf`）。若未来存在高模流量瓶颈，优先接入轻量的 `EXT_meshopt_compression` 解码器。
