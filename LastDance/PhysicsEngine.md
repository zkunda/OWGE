# LastDance Physics & Collision System (`Crashcat`)

> **定位**：为 `LastDance` 提供**完全可选、零二次封装、纯 JavaScript 原生 ESM** 的 3D 碰撞检测与物理模拟能力。以 **碰撞检测（Raycast / Shapecast / TriMesh / KCC 角色控制器）** 为核心，刚体物理模拟为辅；业务代码直接使用 [Crashcat](https://github.com/isaac-mason/crashcat) 原生 API 与对象，引擎仅提供极轻量的 `Scene ↔ Crashcat` 同步胶水。

---

## 1. 选型与设计原则

### 1.1 为什么选择 Crashcat
| 维度 | 说明 |
| :--- | :--- |
| **统一纯 JS 技术栈** | 零 WASM、零 Emscripten 胶水、零手动 `free()`/`destroy()` 内存泄漏风险；DevTools 可直接单步调试，面向 AI 编程时可读性、可维护性与排错效率最高。 |
| **碰撞能力完备** | 架构参考 Jolt Physics：内置动态 BVH 宽相、GJK/EPA 窄相、**TriMesh（含 Active Edge 防幽灵碰撞）**、Box/Sphere/Capsule/Cylinder/ConvexHull/Compound、Raycast/Shapecast/Overlap 查询，以及原生 **KCC（Kinematic Character Controller）**。 |
| **体积可控 & 零构建** | 完整版未压缩可读单文件 ESM（内联 `mathcat`）约 **1.2 MB**（gzip 后 **~189 KB**；如发版需更小体积，加 `--minify` 可压至 443 KB / gzip ~125 KB），远小于 Rapier WASM（~600–800 KB gzip）；无需修改 [index.html](./index.html) 的 CSP 策略，Electron 与 `WebServer/pack.mjs` 静态 Web 开箱即用。 |
| **协议** | MIT License。 |

### 1.2 核心架构原则
1. **模块完全可选（Zero-Cost When Unused）**：
   - [Scene.js](./src/scene/Scene.js) 与 [Engine.js](./src/Engine.js) **不静态依赖**任何碰撞/物理文件。
   - 仅当场景或业务需要碰撞时才 `import`（或动态 `await import()` 懒加载），未启用时 **0 字节加载、0 每帧 CPU 开销**。
2. **零二次封装（Direct Native Exposure）**：
   - 不对 Crashcat 的 `World`、`RigidBody`、`Shape`、`castRay`、`kcc` 做重包装或转译层；直接暴露 Crashcat 原生接口与对象，完整保留其过滤器、传感器、事件监听、CCD、序列化等全部特性。
3. **极简胶水边界（`PhysicsSync`）**：
   - 引擎侧只解决 Crashcat 无法感知的两件事：`nodeId ↔ RigidBody/KCC` 双向索引与变换同步、以及 `LastDance` 网格数据提取。

---

## 2. 文件布局

```text
OWGE/
├── shared/
│   └── thirdparty/
│       └── crashcat.js               # Crashcat 0.0.5 + mathcat 0.0.13 自包含可读单文件原生 ESM（Client/Server 共享，MIT）
└── LastDance/
    ├── PhysicsEngine.md              # 本文档
    ├── src/
    │   └── scene/
    │       └── PhysicsSync.js        # 可选轻量胶水：CPU 世界变换级联、双向同步、TriMesh 提取
    └── tests/
        └── physics_sync.test.mjs     # Crashcat + TriMesh + Raycast + KCC + PhysicsSync 单元测试
```

---

## 3. 快速上手（原生 Crashcat + `PhysicsSync`）

### 3.1 按需加载与创建世界
```js
// 支持静态 import，也支持按场景需求动态懒加载（以 LastDance/src/scene/* 为例）：
const crashcat = await import('../../../shared/thirdparty/crashcat.js');
const { PhysicsSync, extractMeshTriangles } = await import('./PhysicsSync.js');

// 1. 注册碰撞形状（全局调用一次即可）
crashcat.registerAll();

// 2. 配置宽相层（Broadphase）与对象层（Object Layer）
const settings = crashcat.createWorldSettings();
const BP_MOVING = crashcat.addBroadphaseLayer(settings);
const BP_STATIC = crashcat.addBroadphaseLayer(settings);

const LAYER_MOVING = crashcat.addObjectLayer(settings, BP_MOVING);
const LAYER_STATIC = crashcat.addObjectLayer(settings, BP_STATIC);

crashcat.enableCollision(settings, LAYER_MOVING, LAYER_STATIC);
crashcat.enableCollision(settings, LAYER_MOVING, LAYER_MOVING);
settings.gravity = [0, -9.81, 0];

// 3. 创建原生 Crashcat World 与可选同步器
const world = crashcat.createWorld(settings);
const physicsSync = new PhysicsSync(scene, world);
```

> **纯碰撞模式提示**：如果场景只有静态碰撞体（如地形、石头）+ 射线/形状查询或 KCC 角色移动，不需要刚体动力学求解，每帧甚至可以**不调用 `crashcat.updateWorld()`**，直接调用 `castRay` / `castShape` / `kcc.update` 即可。

### 3.2 静态石头 / GLB 模型 TriMesh 碰撞
直接复用 [GLBParser.js](./src/resource/GLBParser.js) 或 [ResourceManager.js](./src/resource/ResourceManager.js) 的顶点与索引：

```js
// rockMesh 可以是单个 { positions, indices } 或 GLBParser 解析出的 primitives 数组
const triData = extractMeshTriangles(rockMesh, { scale: [1, 1, 1] });
const rockShape = crashcat.triangleMesh.create(triData);

const rockBody = crashcat.rigidBody.create(world, {
  motionType: crashcat.MotionType.STATIC,
  shape: rockShape,
  objectLayer: LAYER_STATIC,
});

// 绑定到 SceneNode（initFromScene: true 自动从 Scene 读取世界坐标并同步到 body）
physicsSync.bindBody(rockNodeId, rockBody, { initFromScene: true });
```

### 3.3 空间查询（Raycast / Shapecast / Overlap）
直接调用 Crashcat 原生查询 API，命中后通过 `physicsSync.getNodeId(hit.bodyIdB)` 一行反查 `SceneNode`：

```js
const rayCollector = crashcat.createClosestCastRayCollector();
const raySettings = crashcat.createDefaultCastRaySettings();
const queryFilter = crashcat.filter.create(world.settings.layers);

// 复用 collector 时每次查询前 reset()
rayCollector.reset();
crashcat.castRay(world, rayCollector, raySettings, origin, dir, maxDist, queryFilter);

if (rayCollector.hit.status === crashcat.CastRayStatus.COLLIDING) {
  const hitDist = rayCollector.hit.fraction * maxDist;
  const hitNodeId = physicsSync.getNodeId(rayCollector.hit.bodyIdB);
  const hitBody = crashcat.rigidBody.get(world, rayCollector.hit.bodyIdB);
  // 可选：计算命中点法线
  const hitPoint = [
    origin[0] + dir[0] * hitDist,
    origin[1] + dir[1] * hitDist,
    origin[2] + dir[2] * hitDist,
  ];
  const normal = crashcat.rigidBody.getSurfaceNormal([0, 0, 0], hitBody, hitPoint, rayCollector.hit.subShapeId);
}
```

其他常用查询函数（均为 `crashcat` 顶层导出）：
- `crashcat.castShape(world, collector, settings, shape, pos, quat, scale, displacement, filter)`：形状扫掠（如相机防穿墙、球体/胶囊体前向判定）
- `crashcat.collideShape(world, collector, settings, shape, pos, quat, scale, filter)`：范围重叠/穿透检测（以及防内部边卡顿的 `collideShapeWithInternalEdgeRemoval`）
- `crashcat.collidePoint(world, collector, settings, point, filter)`：点包含检测

### 3.4 角色控制器（KCC）
```js
const character = crashcat.kcc.create(
  {
    shape: crashcat.capsule.create({ halfHeightOfCylinder: 0.5, radius: 0.35 }),
    maxSlopeAngle: Math.PI / 4, // 45° 最大可走坡度
  },
  [0, 1.0, 0],
  [0, 0, 0, 1]
);

// 可选：把角色挂到 SceneNode，syncToScene() 会自动写回位置
physicsSync.bindKCC(playerNodeId, character, { syncRotation: false });

const kccUpdateSettings = crashcat.kcc.createDefaultUpdateSettings();
const kccFilter = crashcat.filter.create(world.settings.layers);

// 每帧驱动（包含碰撞滑行、贴地 stickToFloor、跨台阶 walkStairs）
character.linearVelocity = [moveX, velY, moveZ];
crashcat.kcc.update(world, character, dt, [0, -9.81, 0], kccUpdateSettings, undefined, kccFilter);

// 地面状态判断：ON_GROUND / ON_STEEP_GROUND / NOT_SUPPORTED / IN_AIR
const isGrounded = character.ground.state === crashcat.kcc.GroundState.ON_GROUND;
```

#### 与 GPU 骨骼动画 Root Motion 联动
当角色由 `GPUAnimInstance` 驱动且当前动作在 `.glb` 的 `animation.extras.rootMotion` 中开启了 Root Motion 时（详见 [AnimationSystem.md](./AnimationSystem.md)），可在 `kcc.update()` **之前**显式推进动画并将相对 `frame0` 的根位移增量换算为世界空间速度输入 KCC：

```js
// 1. 使用与 kcc.update 相同的 dt 先推进动画相位（同帧 encodeCompute 会自动跳过重复推进）
playerAnim.advance(dt);
const rm = playerAnim.getRootMotionDelta();

// 2. 换算为世界空间速度（自动乘以节点 scale 与当前朝向 rot，再除以 dt）
if (rm.active && playerAnim.computeRootMotionVelocity(tmpRmVel)) {
  moveX = tmpRmVel[0];
  moveZ = tmpRmVel[2];
  if (rm.mode === 'FULL_3D' && !rm.useGravity) {
    velY = tmpRmVel[1]; // 关闭重力时由 FULL_3D Root Motion 直接驱动 Y 速度
  }
  facingYaw += rm.yaw;
}

// 3. 送入 KCC 解算碰撞、贴地与跨台阶，再 syncToScene() 写回 SceneNode
character.linearVelocity = [moveX, velY, moveZ];
crashcat.kcc.update(world, character, dt, gravity, kccUpdateSettings, undefined, kccFilter);
physicsSync.syncToScene();
```

### 3.5 每帧主循环同步顺序
在 `Scene` 提交 GPU `TransformUpdate` 之前完成 CPU 碰撞/物理更新：

```js
// 1. 将 Scene 中由逻辑驱动的 Kinematic 节点推送到 Crashcat
physicsSync.syncToPhysics(dt);

// 2. 步进物理世界（纯碰撞+KCC 场景可省略）与 KCC 角色控制器
crashcat.updateWorld(world, undefined, dt);
crashcat.kcc.update(world, character, dt, world.settings.gravity, kccUpdateSettings, undefined, kccFilter);

// 3. 将动态刚体与 KCC 结果增量写回 Scene（未变化的静止/休眠节点零 NodePatch 开销）
physicsSync.syncToScene();

// 4. 正常执行引擎渲染（内部执行 PatchNodes -> GPU TransformUpdate -> Culling -> Render）
renderer.render(scene, cameras);
```

### 3.6 调试线框显示（配合通用 `Lines3D`）
引擎已提供通用的 [Lines3D.js](./src/scene/Lines3D.js)（通过 `scene.addForwardRenderable(lines)` 插件式接入 Forward Pass，不硬编码进 `DeferredRenderer`）。其双流顶点布局与 `crashcat.debug` 输出 `{ vertices, colors, numLines }` **1:1 零重排对齐**，推荐按动静分离使用：

```js
import { Lines3D } from './scene/Lines3D.js';

// 1. 静态碰撞体线框（关卡加载时只生成上传一次，之后零 CPU 开销）
const staticDebugLines = await new Lines3D(gpu, { label: 'StaticCollisionDebug', depthTest: true }).init();
scene.addForwardRenderable(staticDebugLines);
const staticDbg = crashcat.debug.body(rockBody);
staticDebugLines.setLines(staticDbg.vertices, staticDbg.colors, staticDbg.numLines);

// 2. 动态体 / KCC 线框（仅在开启调试开关时每帧更新，可设 depthTest: false 透视显示）
const kccDebugLines = await new Lines3D(gpu, { label: 'KCCDebug', depthTest: false }).init();
scene.addForwardRenderable(kccDebugLines);
// 每帧更新：
const kccDbg = crashcat.debug.shape(character.shape, character.position, character.quaternion, { color: [0, 1, 0.4] });
kccDebugLines.setLines(kccDbg.vertices, kccDbg.colors, kccDbg.numLines);
```

---

## 4. `PhysicsSync.js` 导出清单与引擎约束

| 导出 | 用途 |
| :--- | :--- |
| `PhysicsSync` | 持有 `(scene, world)`，提供 `bindBody` / `unbindNode` / `unbindBody` / `bindKCC` / `unbindKCC` / `getBody` / `getNodeId` / `syncToPhysics(dt)` / `syncToScene()` / `clear()`。 |
| `computeNodeWorldTransform(scene, nodeId, outPos, outRot, outScale)` | 纯 CPU 沿 `scene.allocator.parentOf` 级联计算世界空间 TRS，根节点 O(1) 快速路径，**绝不触发 GPU 回读**。 |
| `extractMeshTriangles(meshOrPrimitives, { scale })` | 将 `GLBParser` / `ResourceManager` 的图元或图元数组展平为 `{ positions: number[], indices: number[] }`，直接传入 `crashcat.triangleMesh.create()`。 |

### 工程注意事项
1. **坐标系与四元数一致**：`LastDance` 与 `Crashcat` 均为**右手坐标系**，四元数均采用 `[x, y, z, w]`，可直接互通零转换。
2. **动态刚体与 KCC 挂根节点**：`syncToScene()` 直接将世界坐标写回 `scene.setLocalTransform(nodeId, ...)`，因此 `DYNAMIC` 刚体和 `KCC` 对应的渲染节点应挂在 Scene 根节点（`parentId = INVALID_ID`）；子挂件（武器、特效等）作为其子节点由 GPU 层级矩阵自动跟随。
3. **TriMesh 缩放**：Crashcat 的 `triangleMesh` 直接使用原始顶点坐标。若石头等静态模型存在非单位缩放，在调用 `extractMeshTriangles(mesh, { scale })` 时直接烘焙缩放，或使用 `crashcat.scaled.create(...)` 包装。
4. **避免每帧 GC 抖动**：高频调用 `castRay` / `castShape` / `collideShape` 时，应将 `collector`、`settings`、`filter` 复用为成员变量，每次查询前调用 `collector.reset()`。
5. **传感器（Trigger）**：创建触发区时在 `rigidBody.create` 中设置 `sensor: true`，并结合 `updateWorld(world, listener, dt)` 的 `onContactAdded` / `onContactRemoved` 监听进出事件。

---

## 5. 升级与重新打包 `crashcat.js`

当前内置版本：**`crashcat@0.0.5`**（内联 **`mathcat@0.0.13`**）。

如需升级到新版本，在临时目录执行以下命令重新生成未压缩的可读单文件原生 ESM 即可（不污染项目 `package.json`；如发版需要压缩版本，追加 `--minify`）：

```bash
mkdir -p /tmp/crashcat-bundle
npm --prefix /tmp/crashcat-bundle install crashcat@latest esbuild
/tmp/crashcat-bundle/node_modules/.bin/esbuild \
  /tmp/crashcat-bundle/node_modules/crashcat/dist/index.js \
  --bundle --format=esm \
  --outfile=LastDance/src/thirdparty/crashcat.js
```

升级后运行测试验证兼容：

```bash
node --test LastDance/tests/physics_sync.test.mjs
```
