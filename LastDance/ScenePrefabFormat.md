# LastDance 场景与预制体文件格式规范（`*.scene.json` & `*.prefab.json` v1）

> **定位**：为 `LastDance`（WebGPU GPU-Driven 引擎）定义统一、扁平、组件化、AI 友好的原生场景与预制体文本格式。与 [ARCHITECTURE.md](./ARCHITECTURE.md)、[MaterialFormat.md](./MaterialFormat.md)、[ResourceManager.md](./ResourceManager.md)、[AnimationSystem.md](./AnimationSystem.md)、[AnimSM.md](./AnimSM.md)、[EntityBlackboard.md](./EntityBlackboard.md)、[PhysicsEngine.md](./PhysicsEngine.md) 及 [Editor/Editor.md](./Editor/Editor.md) 保持一致。

---

## 1. 设计原则

1. **命名直观、全称优先**：
   - 场景文件统一后缀 `*.scene.json`（如 `/scenes/arena.scene.json`）。
   - 预制体文件统一后缀 `*.prefab.json`（如 `/prefabs/player_child.prefab.json`）。
2. **扁平节点数组 + 稳定字符串 `id`（放弃深层嵌套树）**：
   - 与 LastDance 引擎的扁平 `SceneNode[]` + `LevelPage` 架构天然对齐。
   - **Git Diff 友好**：节点 Reparent 仅改动一行 `"parent": "new_parent_id"`，不产生整棵子树的缩进漂移。
   - **AI 与 Override 友好**：Prefab 局部覆盖直接通过稳定 `id` 寻址，不依赖易碎的数组下标路径。
3. **Scene 与 Prefab 共享同一套 `Node` + `components` Schema**：
   - 引擎不设重型 OOP 继承树，所有能力通过 `has-a nodeId` 组合挂接；对应地，文件格式中每个节点只包含基础变换与 `components` 字典。
   - `*.scene.json` = 场景全局环境（光照、物理世界、重力/风场）+ `nodes[]`。
   - `*.prefab.json` = 单个可复用子树模板（`rootId` + `nodes[]`），无全局环境配置。
4. **顶层集中 `assets` 资源表 + 数字下标引用（glTF 2.0 风格）**：
   - 每个 `*.scene.json` / `*.prefab.json` 在顶层维护去重后的分类资源表 `assets: { models, materials, animSMs, prefabs, particles }`，所有路径均为以 `/` 开头的 VFS 逻辑路径。
   - 节点组件内**只存数字下标**（如 `"model": 0`、`"material": 1`、`"animSM": 0`、`"ref": 0`），彻底消灭重复长路径，同时让加载器与打包工具 `O(1)` 获取全部依赖；Prefab 持有自己独立的局部 `assets` 表，保证 100% 自包含可移植。
   - *兼容约定*：加载器同时兼容数字下标与直接以 `/` 开头的路径字符串（便于手写极简测试文件），而序列化器落盘时统一规整为紧凑数字下标。
5. **变换与稀疏省略规范**：
   - 坐标系：右手坐标系，`+Y` 向上，默认前向 `-Z`。
   - `pos`: `[x, y, z]`（默认 `[0, 0, 0]`，等于默认时省略）。
   - `rot`: 单位四元数 `[x, y, z, w]`（默认 `[0, 0, 0, 1]`；序列前归一化至 `w >= 0` 以消除双倍覆盖歧义，无旋转时省略）。
   - `scale`: `[x, y, z]` 或等比标量 `s`（默认 `[1, 1, 1]`，等于默认时省略；等比非 1 缩放如 `[2, 2, 2]` 自动简写为 `2`）。
   - 其余所有等于默认值的字段（`parent: null`、`visible: true`、`name === id`、`tags: []`、`castShadow: true`、`loop: true` 等）落盘时一律省略。

---

## 2. `*.prefab.json` 预制体格式（v1）

### 2.1 完整示例（带蒙皮动画、KCC、骨骼挂点与特效的角色预制体）

```json
{
  "version": 1,
  "type": "prefab",
  "name": "PlayerChild",
  "rootId": "root",
  "assets": {
    "models": ["/Player_Child/Player_Child.glb"]
  },
  "nodes": [
    {
      "id": "root",
      "name": "PlayerRoot",
      "tags": ["player"],
      "scale": 1.35,
      "components": {
        "mesh": { "model": 0 },
        "animation": {
          "clip": "Wait_Normal",
          "sockets": [
            { "bone": "Hand_R", "targetNode": "right_hand_anchor" }
          ]
        },
        "kcc": {
          "radius": 0.35,
          "halfHeightOfCylinder": 0.45
        }
      }
    },
    {
      "id": "right_hand_anchor",
      "name": "RightHandSocket",
      "parent": "root",
      "components": {
        "pointLight": {
          "color": [0.3, 0.85, 1.0],
          "intensity": 6.0,
          "radius": 4.5,
          "localOffset": [0, 0.1, 0]
        }
      }
    }
  ]
}
```

### 2.2 顶层字段说明

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| :--- | :--- | :---: | :--- | :--- |
| `version` | `number` | 是 | `1` | 格式版本号，当前固定为 `1`。 |
| `type` | `"prefab"` | 否 | `"prefab"` | 语义标识，便于校验与编辑器识别。 |
| `name` | `string` | 否 | 文件名 | 预制体可读名称。 |
| `rootId` | `string` | 否 | `nodes[0].id` | 预制体根节点 `id`（该节点的 `parent` 必须为空/省略）。 |
| `nodes` | `NodeDef[]` | 是 | `[]` | 扁平节点定义数组。 |

---

## 3. `*.scene.json` 场景格式（v1）

### 3.1 完整示例

```json
{
  "version": 1,
  "type": "scene",
  "name": "KCC_Sandbox",
  "settings": {
    "maxPages": 128
  },
  "environment": {
    "dirLight": {
      "direction": [-0.45, -0.82, -0.38],
      "color": [1.0, 0.96, 0.90],
      "intensity": 3.1,
      "shadowExtent": 18.0,
      "shadowBias": 0.0005,
      "normalBias": 0.02
    },
    "ambient": {
      "color": [0.24, 0.28, 0.36],
      "intensity": 0.78
    },
    "gravity": [0.0, -9.81, 0.0],
    "wind": {
      "direction": [1.0, 0.0, 0.0],
      "speed": 0.0
    },
    "ibl": null
  },
  "physics": {
    "enabled": true,
    "gravity": [0.0, -9.81, 0.0]
  },
  "assets": {
    "materials": [
      "/materials/floor.material.json",
      "/materials/pillar.material.json"
    ],
    "prefabs": [
      "/prefabs/player_child.prefab.json"
    ]
  },
  "nodes": [
    {
      "id": "floor",
      "name": "Ground",
      "pos": [0, -0.25, 0],
      "scale": [34, 0.5, 34],
      "components": {
        "mesh": { "primitive": "box", "material": 0, "castShadow": false },
        "rigidBody": { "shape": { "type": "box", "autoScale": true } }
      }
    },
    {
      "id": "step_1",
      "name": "Step_0.3m",
      "pos": [4.0, 0.15, 0],
      "scale": [0.85, 0.3, 3.6],
      "components": {
        "mesh": { "primitive": "box", "material": 1 },
        "rigidBody": { "shape": { "type": "box", "autoScale": true } }
      }
    },
    {
      "id": "player",
      "name": "MainPlayer",
      "pos": [0, 0.05, 0],
      "components": {
        "prefab": {
          "ref": 0,
          "overrides": {
            "root": { "components": { "animation": { "clip": "Move_Run" } } },
            "right_hand_anchor": { "visible": false }
          }
        }
      }
    },
    {
      "id": "main_cam",
      "name": "MainCamera",
      "pos": [5.0, 4.5, 9.0],
      "components": {
        "camera": { "isMain": true }
      }
    }
  ],
  "editor": {
    "cameraEye": [8.0, 6.0, 12.0],
    "cameraTarget": [0.0, 1.0, 0.0],
    "gridVisible": true
  }
}
```

### 3.2 顶层字段说明

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| :--- | :--- | :---: | :--- | :--- |
| `version` | `number` | 是 | `1` | 格式版本号，当前固定为 `1`。 |
| `type` | `"scene"` | 否 | `"scene"` | 语义标识。 |
| `name` | `string` | 否 | 文件名 | 传给 `new Scene(gpu, { name })`。 |
| `settings` | `object` | 否 | `{ maxPages: 128 }` | 场景底层容量配置（`maxPages`、`timeScale`、`custom0`、`custom1`）。 |
| `environment` | `object` | 否 | 引擎默认光照 | 对应 `scene.dirLight`、`scene.ambient`、`scene.gravity`、`scene.wind`，并预留 `ibl`（未来对接 `@group(3)`）。 |
| `physics` | `object` | 否 | `{ enabled: false }` | 物理世界开关与全局重力；为 `true` 时按需懒加载 `crashcat.js` 与 `PhysicsSync`。 |
| `nodes` | `NodeDef[]` | 是 | `[]` | 扁平节点数组。 |
| `editor` | `object` | 否 | `null` | 纯编辑期元数据（视口相机、辅助线开关等），**运行时加载器完全忽略**。 |

---

## 4. 通用 `NodeDef` 节点与 `components` 规范

### 4.1 节点基础字段

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `string` | **必填** | 文件内唯一稳定字符串 ID（仅建议 `a-zA-Z0-9_-`），用于 `parent`、跨节点引用与 Prefab Override。 |
| `name` | `string` | `id` | 编辑器大纲可读名称。 |
| `parent` | `string \| null` | `null` | 父节点 `id`；`null` 或省略表示挂在场景根节点（`INVALID_ID`）。 |
| `pos` | `[number, number, number]` | `[0, 0, 0]` | 局部平移。 |
| `rot` | `[number, number, number, number]` | `[0, 0, 0, 1]` | 局部单位四元数 `[x, y, z, w]`。 |
| `scale` | `[number, number, number]` | `[1, 1, 1]` | 局部缩放。 |
| `visible` | `boolean` | `true` | 节点可见性标志（映射 `NODE_FLAG_VISIBLE`）。 |
| `tags` | `string[]` | `[]` | 轻量语义标签，供玩法逻辑检索（如 `["enemy", "boss"]`）。 |
| `custom` | `Record<string, any>` | `null` | 玩法自定义属性包（如血量、交互事件 ID），引擎核心透传保存。 |
| `components` | `Record<string, object>` | `{}` | 组合挂接的功能组件字典。 |

### 4.2 标准组件定义

#### 1. `mesh`（静态 / 蒙皮网格渲染）
支持两种来源（二选一）：
- **内置图元**：`primitive: "box" | "sphere"` + `material: "/materials/xxx.material.json"`（或内联材质参数）。
- **外部 GLB 模型**：`src: "/path/to/model.glb"`。
  - `mergeSubMeshes` (`boolean`, 默认 `true`)：同骨架多图元合入单 VB/IB 原生 SubMesh。
  - `castShadow` (`boolean`, 默认 `true`)：是否投射阴影。
  - `materialOverrides` (`Record<string | number, string>`)：按材质名或下标替换为自定义 `*.material.json` 路径。

#### 2. `animation`（GPU 骨骼动画与 `AnimSM` 状态机）
配合带骨架的 `mesh.src` 使用，驱动 `scene.animations.instantiateGLB`（以及可选的 `AnimSM` 状态机）：
- `animSM` (`number | string | null`, 默认 `null`)：指向 `*.animSM.js` 的资源表下标（`assets.animSMs`）或 VFS 逻辑路径（如 `"/Player_Child/PlayerChild.animSM.js"`）。指定后加载器会通过 VFS 零改码加载状态机类并自动实例化 `AnimSM` 绑定至该角色（详见 [AnimSM.md](./AnimSM.md)）；**未指定时**回退至 `clip` 单动作播放模式。
- `clip` (`string | number | null`, 默认 `null`)：单动作模式下的初始动作名或索引（支持自动寻址 `extras.externalAnimations`）。
- `loop` (`boolean`, 默认 `true`)、`speed` (`number`, 默认 `1.0`)、`playing` (`boolean`, 默认 `true`)、`sampleRate` (`number`, 默认 `30`)。
- `rootMotionMode` (`"NONE" | "XZ_ONLY" | "XZ_YAW" | "FULL_3D" | null`, 默认 `null` 表示读取 `.glb` 内置 `extras.rootMotion`)。
- `rootBone` (`string | number | null`, 默认 `null`)。
- `sockets` (`Array<{ bone: string | number, targetNode: string, localPos?: number[], localRot?: number[] }>`)：骨骼挂点绑定到同作用域内其他节点。

> **`.glb` + `*.animSM.js` 组合复用约定**：引擎不另设 `*.model.json` 格式，**`*.prefab.json` 就是 `.glb` 与 `*.animSM.js` 的标准组合装配层**。
> - **极简角色组合 Prefab**（1 个节点即可完成 `.glb` + `AnimSM` 绑定）：
>   ```json
>   {
>     "version": 1,
>     "type": "prefab",
>     "name": "PlayerChild",
>     "assets": {
>       "models": ["/Player_Child/Player_Child.glb"],
>       "animSMs": ["/Player_Child/PlayerChild.animSM.js"]
>     },
>     "nodes": [
>       {
>         "id": "root",
>         "components": {
>           "mesh": { "model": 0 },
>           "animation": { "animSM": 0 }
>         }
>       }
>     ]
>   }
>   ```
> - **跨模型重用与换皮 / 换状态机**：多个不同 `.glb` 的 Prefab 可共享同一份 `*.animSM.js`；在场景里引用同一基础 Prefab 时，也可通过 `overrides` 仅覆盖 `animation.animSM` 或 `mesh.materialOverrides` 实现变体复用。

#### 3. `pointLight`（点光源）
映射到 `scene.addPointLight({ nodeId, ... })`：
- `color`: `[r, g, b]`（默认 `[1, 1, 1]`）
- `intensity`: `number`（默认 `10.0`）
- `radius`: `number`（默认 `8.0`）
- `localOffset`: `[x, y, z]`（默认 `[0, 0, 0]`）

#### 4. `particle`（GPU 粒子发射器）
映射到 `scene.createParticleEmitter({ nodeId, ... })`：
- `effect`: VFS 路径（如 `"/particles/sparks.wgsl"`）或内置/注册效果 ID。
- `targetNode`: `string | null`（可选，追逐/贝塞尔目标节点 `id`）。
- `localOffset` / `targetOffset`、`maxParticles`、`rate`、`startColor` / `endColor`、`startSize` / `endSize`、`minLife` / `maxLife`、`speedMin` / `speedMax`、`drag`、`spreadAngle`、`softDistance`、`custom0`、`custom1`。

#### 5. `rigidBody`（Crashcat 刚体）

> 模型尚未加载时的静态碰撞、共享代理及 Prefab 导出约定见 §10（规划中）。

映射到 `crashcat.rigidBody.create` + `PhysicsSync.bindBody`：
- `motionType`: `"static" | "dynamic" | "kinematic"`（默认 `"static"`）。
- `layer`: `"static" | "moving"`（默认随 `motionType` 自动推导）。
- `sync`: `"auto" | "physicsToScene" | "sceneToPhysics" | "none"`（默认 `"auto"`）。
- `shape`:
  - `{ "type": "box", "halfExtents": [hx, hy, hz] }` 或 `{ "type": "box", "autoScale": true }`（自动取节点 `scale * 0.5`）。
  - `{ "type": "sphere", "radius": 0.5 }`。
  - `{ "type": "capsule", "radius": 0.35, "halfHeightOfCylinder": 0.45 }`。
  - `{ "type": "triangleMesh" }`（预留，当前 SceneSerializer 未实现。依赖渲染网格的形状不能用于首帧碰撞）。
- `friction`、`restitution`、`mass` 等可选物理参数。

#### 6. `kcc`（Crashcat 角色控制器）
映射到 `crashcat.kcc.create` + `PhysicsSync.bindKCC`：
- `radius` (`0.35`)、`halfHeightOfCylinder` (`0.45`)、`maxSlopeAngleDeg` (`45`)、`syncRotation` (`false`)、`shapeOffset`（默认 `[0, halfHeightOfCylinder + radius, 0]`，脚底对齐节点原点）。

#### 7. `camera`（相机）
映射到 `new Camera(...)`：
- `isMain` (`boolean`, 默认 `false`)、`fovYDeg` (`60`)、`near` (`0.1`)、`far` (`200.0`)。
- `renderTarget` (`{ width, height } | null`, 默认 `null` 输出主屏)。

#### 8. `prefab`（预制体引用与局部覆盖）
- `src`: `string`（必填，VFS 逻辑路径，如 `"/prefabs/player_child.prefab.json"`）。
- `overrides`: `Record<string, Partial<NodeDef>>`（可选，键为 Prefab 内部的局部节点 `id`；支持嵌套 Prefab 路径如 `"sub_prefab/child_id"`）。

#### 9. `nodeDebugDraw`（节点调试线框 `NodeDebugDraw`）
映射到 `new NodeDebugDraw(gpu, scene, { nodeId, config })`（基于 `Lines3D`），用于绘制节点脚底参考网格、精确落点圆环、局部坐标轴、速度矢量与移动轨迹：
- `enabled` (`boolean`, 默认 `true`)、`depthTest` (`boolean`, 默认 `true`)。
- `footGrid`: `{ enabled?: true, size?: 30, cellSize?: 1.0, subDivisions?: 1, snapToGrid?: true, followY?: false, yOffset?: 0.005, majorColor?, minorColor?, accentColor? }`（`snapToGrid: true` 时网格钉在世界坐标整数刻度上并随角色窗口滚动，便于精确观察步幅与移动距离）。
- `footRing`: `{ enabled?: true, radius?: 0.4, segments?: 32, yOffset?: 0.008, color? }`（紧跟节点脚底精确位置）。
- `axes`: `{ enabled?: true, length?: 0.6, yOffset?: 0.01 }`（随节点旋转的 RGB 局部三轴）。
- `velocity`: `{ enabled?: true, scale?: 0.25, minSpeed?: 0.05, yOffset?: 0.03, color? }`（实时速度矢量箭头）。
- `trail`: `{ enabled?: true, maxPoints?: 200, minDist?: 0.05, yOffset?: 0.012, colorStart?, colorEnd? }`（脚底移动轨迹折线，支持回放重建）。

---

## 5. Prefab 实例化与 Override 合并规则

为防止多层继承失控，LastDance 采用**显式、确定性、浅合并**的实例化规则：

1. **命名空间展开**：
   - 当场景节点 `id = "player"` 引用 `prefab` 时：
     - Prefab 的 `rootId` 节点直接与宿主节点 `"player"` 合并：宿主节点的 `pos / rot / scale / parent / name / visible` **优先于** Prefab 根节点（若宿主未写 `scale` 等字段，则沿用 Prefab 根节点默认值）。
     - Prefab 内其余子节点（如 `"right_hand_anchor"`）在运行期展开为完整路径 ID `"player/right_hand_anchor"`，其 `parent` 与内部引用（如 `targetNode`、`sockets[].targetNode`）自动重映射到同一实例命名空间内。
2. **Override 合并语义**：
   - 节点基础字段（`pos / rot / scale / visible / name / tags`）：直接替换。
   - `components.<compName>`：**组件内单层浅合并**（例如只覆盖 `animation.clip = "Move_Run"` 时，保留 Prefab 原有的 `loop / speed / sockets`）。
   - 若要移除 Prefab 上的某个组件，在 Override 中显式设为 `null`（例如 `"pointLight": null`）。
3. **防循环引用**：
   - 展开时维护访问栈 `visitingPaths: Set<string>`，检测直接/间接循环引用立即抛错；最大嵌套深度限制为 **8 层**。

---

## 6. 运行时加载流程（`SceneLoader` 5 阶段确定性流水线）

> 以下为现有加载路径。§10 的流式路径将静态碰撞注册提前到场景模型、材质预热完成之前。

1. **阶段 1 — 解析与展开（纯 CPU / JSON）**：
   - 通过 `vfs.readJSON(path)` 读取 `.scene.json`（或 `.prefab.json`），递归加载并展开所有 `components.prefab`，应用 `overrides`，产出扁平化后的 `ExpandedNode[]`。
2. **阶段 2 — 资产并行预热（I/O 与 GPU 上传）**：
   - 扫描全部 `ExpandedNode[]` 提取去重后的 VFS 路径集合（`.glb`、`.material.json`、`.animSM.js`、`.wgsl`、粒子效果），使用 `Promise.all` 并行调用 `resources.loadGLB / loadMaterial / loadAnimSM / loadShader`，避免串行等待与重复解码。
3. **阶段 3 — 拓扑排序与 `SceneNode` 批量创建**：
   - 对 `ExpandedNode[]` 按 `parent` 依赖做拓扑排序（若存在环则报错），保证父节点永远先于子节点调用 `scene.createNode / createMeshNode`，天然满足 `LevelPageAllocator` 的层级不变量（`level(child) == level(parent) + 1`）。
   - 建立双向映射：`idToNodeId: Map<string, number>` 与 `nodeIdToId: Map<number, string>`。
4. **阶段 4 — 组件装配与跨节点引用解析**：
   - 按 `idToNodeId` 装配 `animation`（含 `animSM` 实例化与 `sockets`）、`pointLight`、`particle`（解析 `targetNode`）、`rigidBody`、`kcc`、`camera`。
5. **阶段 5 — 返回 `LoadedSceneHandle`**：
   - 返回统一句柄 `{ scene, physics, cameras, animations, animSMs, idToNodeId, getNodeId(id), getAnim(id), getAnimSM(id), dispose() }`，并由编辑器直接映射为 Hierarchy 列表，实现**加载 → 编辑 → 无损序列化写回 → PIE 复用显存启动**闭环。

---

## 7. 编辑器序列化约定

- **只写脏值 / 偏离默认值的字段**：导出 JSON 时自动剔除与默认值相同的字段（如 `pos: [0,0,0]`、`rot: [0,0,0,1]`、`scale: [1,1,1]`、`visible: true`），保持文件精简可读。
- **Prefab 实例保持引用完整性**：在场景编辑器中移动或修改某个 Prefab 实例的属性时，保存 `.scene.json` **只写 `prefab.src` + 最小化 `overrides` 差量**，不把整个 Prefab 展开写死进场景文件；点击「Apply to Prefab」时才将差量写回原 `*.prefab.json`。
- **浮点数规范化**：序列化时对接近 `0` 的极小浮点误差（如 `-0`、`1e-7`）做归零清理，避免每次保存产生无意义的 Git Diff。

---

## 8. 原地（In-Place）Prefab 编辑规范

与 [Editor/Editor.md](./Editor/Editor.md) 中的 `AnimationResourceEditor` 保持一致，`*.prefab.json` 采用**继承 `Core/ResourceEditor.js` 的原地资源编辑模式**（`LastDance/Editor/Prefab/PrefabResourceEditor.js`），确保在真实场景光照/地形参照下编辑 Prefab 时**零污染外部场景**：

1. **进入编辑（`onEnter`）**：
   - 隐藏原场景中选中的 Prefab 实例节点子树（`scene.setNodeVisible(targetNodeId, false, true)`），不改动场景中其他任何对象。
   - 在原实例的世界变换 `(worldPos, worldRot, worldScale)` 处创建临时预览根节点 `previewRootNodeId`，在其下实例化一份**纯净的 `*.prefab.json` 模板子树**（不含当前实例的 scene overrides）。
2. **严格作用域隔离（新增对象强制挂接在 `prefabRoot` 下）**：
   - 左侧 Hierarchy 仅展示当前 Prefab 的内部节点树（以 `rootId` 为顶层根），屏蔽外部场景节点。
   - 编辑期间通过菜单/按钮新增的任何对象（空节点、Box、GLB、点光源、粒子、碰撞体等），**默认以当前选中的 Prefab 内部节点为父节点；若未选中则强制挂接在 `prefabRoot`（`previewRootNodeId`）下**，禁止将节点创建或 Reparent 到 `prefabRoot` 之外，彻底避免影响整个场景。
3. **保存与热同步（`save`）**：
   - 将当前临时子树序列化为标准 `*.prefab.json`（节点坐标均为相对 `prefabRoot` 的局部变换），写回磁盘并同步更新 VFS Overlay。
   - 退出或保存时，自动通知 `SceneWorkspace` 按最新模板热刷新当前场景中所有引用该 `prefab.src` 的实例（各自保留原有 `overrides`）。
4. **退出清理与恢复（`onExit`）**：
   - 彻底销毁 `previewRootNodeId` 及其下所有临时子节点与关联资源（动画实例、灯光、粒子、辅助线），恢复原场景节点可见性；未保存的修改直接丢弃，零残留。


---

## 9. 旁挂导航资产约定（`*.navmesh.json` 同目录自动发现）

为保持 `*.scene.json` 的纯粹性与解耦，**场景文件本身不记录 NavMesh 引用、不记录 `navMeshConfig` 烘焙参数，也不记录运行框架模式（Standalone / Net Client）**，导航数据统一通过同目录命名约定自动关联：

1. **命名与路径规则**：
   - 若场景路径为 `<dir>/<name>.scene.json`，其对应的导航网格文件固定为同目录下的 **`<dir>/<name>.navmesh.json`**（例如 `/scenes/net_arena.scene.json` ↔ `/scenes/net_arena.navmesh.json`）。
2. **文件内容（`navcat-json` v1 过渡格式）**：
   - 由 [NavMeshBuilder.js](../shared/navigation/NavMeshBuilder.js) 统一序列化与反序列化，包含 `version`、`format`、`sceneName`、`config`（烘焙参数）、`colliders`（预留静态碰撞体元数据）与原生 `navcat` `navMesh` 对象。
   - 后期可按需平滑演进为同目录紧凑 Binary `.navmesh`（仅存 `TileParams` 五段连续 `TypedArray`），不改动 `*.scene.json`。
3. **编辑器与双端自动发现**：
   - **编辑器（`SceneWorkspace`）**：加载场景时自动检测同目录 `<name>.navmesh.json`；若存在则自动回填 `SceneSettings → Nav` 面板的 `navMeshConfig` 并在视口渲染 `Lines3D` 预览线框；点击 `Build NavMesh` 时直接覆盖写回同目录文件。
   - **客户端 / 服务端运行时**：按需根据场景路径推导同目录 `.navmesh.json` 加载并按路径做资源级只读缓存，零场景耦合。

---

## 10. 场景碰撞代理（Collision Proxy，规划中）

**目标**：即使场景 GLB 和贴图都未下载，玩家仍能站在平台上、被墙挡住、从桥下通过。场景文件直接携带这些空间约束。首版面向静态场景。

**模型升级建议（可选）**：如果初始代理已满足玩法需求，建议沿用它，减少角色站立时因接触面变化产生的位移。需要更精细的碰撞时，可随模型升级调整形状、切换碰撞 LOD 或替换刚体。具体策略由项目决定。

**实现边界**：[SceneSerializer.js](./src/scene/SceneSerializer.js) 已能从 `rigidBody.shape` 创建 Box、Sphere、Capsule，但当前仍先等待资源预热。下文的 `bounds`、`assets.proxies`、`components.proxy`、形状偏移和碰撞先行流程是拟议扩展。现有加载器不能直接运行这些扩展示例。动态刚体、移动平台和角色 KCC 保留各自的初始化与同步逻辑。

### 10.1 场景记录什么

| 数据 | 用途 | 缺省行为 |
|---|---|---|
| `components.bounds` | 模型局部空间包围盒，记录 `center`、`halfExtents`。模型到达前可用于空间索引、按玩家距离调度和占位显示。 | 可由已知碰撞形状估算范围。 |
| `components.rigidBody.shape` | 单个节点直接描述真实阻挡面和支撑面。简单物体沿用 §4.2 的基本形状。 | 仅有 bounds 的节点不自动产生碰撞。 |
| `assets.proxies[]` | Scene 或 Prefab 内去重的代理定义，内含 `bounds` 和可选的 `collider`。表项是 JSON 数据，无需再请求文件。 | 不复用时可省略整个表。 |
| `components.proxy.ref` | 数字下标，指向所属文档的 `assets.proxies`。静态实例共享形状定义，分别创建世界中的刚体。 | 未引用时沿用节点内联定义。 |

**包围盒不能直接充当所有对象的碰撞体。** 桥的包围盒覆盖桥下通道，房屋的包围盒覆盖门洞。应分别描述桥面、桥墩和墙段，保留通行空间。装饰物可只有 bounds。地形、斜坡等基本形状无法准确表达的表面，后续需独立提供简化碰撞几何。导航网格不替代物理支撑面。

### 10.2 场景示例：桥面与复用的桥墩

下例只展示桥梁相关节点。根节点持有待加载的桥梁模型和整体 bounds。本例选择由三个无 Mesh 的子节点提供常驻碰撞，两个桥墩复用同一份代理。首版采用多节点组合，不依赖原生 Compound Shape。

```json
{
  "version": 1,
  "type": "scene",
  "physics": { "enabled": true },
  "assets": {
    "models": ["/Bridge/Bridge.glb"],
    "proxies": [
      {
        "bounds": { "center": [0, 0, 0], "halfExtents": [0.5, 1.5, 2] },
        "collider": { "type": "box", "halfExtents": [0.5, 1.5, 2] }
      }
    ]
  },
  "nodes": [
    {
      "id": "bridge",
      "pos": [20, 0, 0],
      "components": {
        "mesh": { "model": 0 },
        "bounds": { "center": [0, 1.75, 0], "halfExtents": [5, 1.75, 2] }
      }
    },
    {
      "id": "deck",
      "parent": "bridge",
      "pos": [0, 3.25, 0],
      "components": {
        "rigidBody": { "shape": { "type": "box", "halfExtents": [5, 0.25, 2] } }
      }
    },
    {
      "id": "pier_left",
      "parent": "bridge",
      "pos": [-4, 1.5, 0],
      "components": { "proxy": { "ref": 0 } }
    },
    {
      "id": "pier_right",
      "parent": "bridge",
      "pos": [4, 1.5, 0],
      "components": { "proxy": { "ref": 0 } }
    }
  ]
}
```

验收坐标：桥面顶面在世界 `y = 3.5`，底面在 `y = 3`。两个桥墩中心的世界 `x` 分别为 16 和 24。在桥下另设地面后，净高小于 3 的角色可沿 `x = 20` 穿过。根节点本身不创建实心盒。

### 10.3 解析、变换与 Prefab 导出

1. **引用与覆盖**。先在定义所在的 Scene 或 Prefab 中解析本地索引，按 §5 应用实例覆盖。代理的 `collider` 作为静态 `rigidBody.shape` 的默认值。节点显式声明的 bounds 或 shape 分别整体覆盖对应默认值。同一节点最多创建一个刚体。显式移除刚体时保留禁用语义，不能再从代理补回。旧场景中未引用代理的节点沿用原行为。
2. **局部到世界**。形状中心 `center` 缺省为零，半尺寸和半径须为正。先按父子层级求世界变换，再变换局部中心、方向和尺寸。偏移只作用于形状，不能移动渲染节点。尺寸只缩放一次，旧 `autoScale` 不重复乘缩放。旋转盒计算空间索引时取世界 AABB，物理仍保留盒体方向。遇到无法精确表示的剪切或球、胶囊非均匀缩放，导出时要求烘焙或明确报错。
3. **静态 Prefab 烘焙**。编辑源文件保留 Prefab 链接。发布时将覆盖后的静态碰撞子树、必要父变换和代理表一并写进运行时场景，重映射局部索引，沿用 §5 的实例路径 ID。这样加载碰撞无需逐个请求视觉 Prefab。后续展开视觉组件时按稳定 ID 复用节点，禁止重复注册碰撞。Prefab 或实例覆盖变化后重新导出。
4. **缺失与错误**。校验引用范围、父子循环、变换和形状参数。必需代理无效时报告场景路径及节点 ID，保持受影响区域不可进入。不得回退到默认单位盒，也不能让角色在缺失地面的区域开始模拟。

### 10.4 加载与卸载顺序

1. **读场景**。解析代理表并拓扑创建空节点，建立 ID 映射和世界变换。可同时预取视觉资源，静态 GLB、材质和贴图不加入碰撞就绪的等待列表。
2. **先建物理世界**。扫描内联刚体与代理碰撞，注册 Crashcat 静态刚体并绑定 PhysicsSync。出生区域地面、墙体、必要逻辑与玩家控制器就绪后才允许第一步移动和重力模拟。传送到新区域时复用该检查。
3. **后挂渲染**。按玩家距离向已有节点挂接低模、正常模型和[流式贴图](./TextureStreaming.md)。可选用共享基础几何按碰撞面显示白盒，避免出现不可见的墙或平台。占位几何不额外注册碰撞。模型请求失败时保留现有支撑面和占位显示。
4. **分离生命周期**。区域仍参与模拟时，建议在隐藏模型或释放视觉资源后保留所需碰撞。切换碰撞代理时可解绑并移除旧刚体，区域退出模拟或场景销毁时清理剩余刚体。丢弃已卸载实例的延迟下载结果，避免重建旧节点。

### 10.5 TODO 与验收

- [ ] **格式与编辑器**：实现 bounds、代理表、引用校验、局部偏移和序列化往返。验证两个 Prefab 各自引用本地索引 0 时不会串用定义，实例覆盖和禁用碰撞可正确保存。
- [ ] **发布**：实现静态 Prefab 碰撞烘焙与索引去重。阻断外部视觉 Prefab 和场景模型请求，仅凭发布场景即可得到预期静态碰撞。
- [ ] **运行时**：拆分 §6 全局预热，支持无 Mesh 节点先注册刚体、后挂渲染。验证父节点平移、旋转、缩放和形状偏移后，碰撞调试线框与模型重合。
- [ ] **断网与恢复**：保留玩家和必要逻辑，阻断场景 GLB、KTX2。验证出生不下坠、墙不可穿、桥面可站、桥下可通行。恢复网络后，按项目选定的碰撞策略验证模型升级后的站立和通行行为。
- [ ] **卸载与异常**：覆盖视觉卸载、重复进出、场景销毁、无效引用和延迟响应。确认碰撞不提前消失、不重复创建，退出后无残留刚体。
