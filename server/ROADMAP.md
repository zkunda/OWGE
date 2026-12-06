# OWGE Battle Server Development Roadmap

> **架构基线**：参见 [ARCHITECTURE.md](./ARCHITECTURE.md)、[NetClientArchitecture.md](../LastDance/NetClientArchitecture.md) 与 [shared/README.md](../shared/README.md)。  
> **推进原则**：每个里程碑均可独立运行与验收，前后端零构建、纯 JS 原生 ESM 同步推进。

---

## Milestone 1：打通 Web / PIE ↔ Server 第一道隧道

**目标**：浏览器（`WebServer`）与编辑器 PIE（[PiePreviewSession.js](../LastDance/Editor/Scene/PiePreviewSession.js)）均可稳定连接至 `server/`，跑通二进制握手、RTT 测算与断线清理。

### 任务清单
- [x] `shared/protocol/Codec.js`：定义二进制消息头（`msgType: Uint8`）与 `HELLO` / `WELCOME(playerId, serverTick)` / `PING` / `PONG` 编解码（纯 `ArrayBuffer` + `DataView`）。
- [x] `server/src/index.js` + `server/src/net/WsServer.js`：搭建 Node.js WebSocket 服务（默认 `ws://localhost:9001`，开启 `socket.setNoDelay(true)`，关闭压缩以降低延迟）；在根目录 `package.json` 增加 `"server": "node server/src/index.js"`。
- [x] `LastDance/src/net/NetClient.js`：实现客户端 WebSocket 接入层（连接管理、二进制收发、周期性 Ping/Pong 计算平滑 RTT 与 `serverTimeOffset`）。
- [x] **CSP 放行**：在 [LastDance/index.html](../LastDance/index.html) 与 [LastDance/Editor/index.html](../LastDance/Editor/index.html) 的 `Content-Security-Policy` `connect-src` 中补充 `ws: wss:`，避免浏览器/Electron 拦截 WebSocket 连接。
- [x] 在 Web Demo 与 PIE 中接入最小连接测试与 HUD 状态显示（连接状态、`playerId`、实时 RTT）。

### 验收标准
- 启动 `npm run server` 后，同时打开 1 个 PIE 与 1 个浏览器窗口均可正常连接；
- HUD 实时显示 `Connected | Player #N | RTT: Xms`；
- 关闭客户端窗口时，服务端立刻触发玩家离开与资源清理。

---

## Milestone 2：框架解耦 + 服务器房间启动与寻路/碰撞数据加载

**目标**：客户端落地 `StandaloneFramework` / `NetClientFramework` 常驻分层；服务端运行稳定的 **30Hz 固定步长房间主循环**，按资源级缓存加载篮球场 `.scene.json` + `.navmesh.json`（含预留 `colliders`），完成实体入房与 NavMesh 吸附，并在客户端可视化核对。

### 任务清单
- [x] **客户端框架解耦**：
  - 落地 `LastDance/src/framework/StandaloneFramework.js` 与 `NetClientFramework.js`（常驻 + `attachScene / detachScene`，Web 与 Editor PIE 共用）；
  - 编辑器移除顶栏硬编码 `NetArena` 按钮，改为 `▶ Play` 旁的 Framework 模式下拉选择（`Standalone` / `Net Client`）；
  - `SceneSerializer.js` 透传纯数据 `netSyncNodes` 表（零 Framework 分支）。
- [x] **双端同源 NavMesh 资源（JSON 过渡）**：
  - 提供从 `net_arena.scene.json` 烘焙导出 `.navmesh.json` 的共享逻辑（后期可无缝升级为 Binary `TileParams`）；
  - 并列预留静态 `colliders` 图元数组（未启用 3D 物理查询时零 Crashcat 开销）。
- [ ] `server/src/world/NavMeshCache.js` + 场景逻辑加载：进程级 `Map<path, navMesh>` 资源缓存，多房间共享只读 `NavMesh`。
- [ ] `server/src/room/Room.js` + `server/src/room/HistoryBuffer.js`：
  - 基于 `performance.now()` 的 30Hz 固定步长累加器（防追帧雪崩）；
  - 预分配房间实体池（玩家槽位 + 测试小兵槽位，热循环零分配）；
  - 玩家入房时调用 `navcat.findNearestPoly` 自动吸附合法出生点。
- [ ] 客户端接入 `Lines3D` 绘制同一份 `.navmesh.json` 的 NavMesh 线框，直观核对双端坐标与可行走区域一致。

### 验收标准
- `server/tests/room_nav.test.mjs` 单测通过：60 个实体 @ 30Hz 连续运行 100 帧，单 Tick 平均耗时 `< 2ms`，所有实体均保持在合法 NavMesh 多边形内；
- PIE / Web 客户端能清晰渲染出与服务端完全一致的篮球场 NavMesh 调试线框。

---

## Milestone 3：Transform 同步 + 弱网预测与纠偏

**目标**：双端共享移动函数，实现**本地玩家预测（CSP）+ 服务端重放纠偏（Reconciliation）+ 远端 66~100ms 缓冲插值（Interpolation）**，并通过内置弱网模拟器验证高延迟/丢包下的操作手感。

### 任务清单
- [ ] `shared/combat/Movement.js`：实现前后端 100% 共享的 `stepPlayerMovement(state, input, navMesh, dt)`（地面走 `navcat.moveAlongSurface` + 贴墙滑行，垂直方向独立重力积分与落地吸附）。
- [ ] 扩展 `shared/protocol/Codec.js`：实现 `INPUT` 包（`inputSeq, moveX, moveZ, yaw, buttons, renderTimeMs`）与固定 **16 字节/实体** 的 `SNAPSHOT` 包（`serverTick, lastProcessedInputSeq, entities[]`）。
- [ ] 服务端 `Room.js`：每 Tick 消费输入队列 → 执行 `stepPlayerMovement` → 写入 `HistoryBuffer`（为后续时空回溯做准备）→ 广播二进制快照。
- [ ] `LastDance/src/net/SyncController.js`：
  - **本地玩家**：维护 `pendingInputs` 队列实时本地预测；收到快照比对误差 `>= 0.02m` 时回滚至 `serverPos` 并重放未确认输入，偏差交由 `visualErrorOffset` 在 80~120ms 内平滑衰减；
  - **远端实体**：维护 Snapshot 缓冲队列，在 `serverTime - 80ms` 处做位置 Lerp + Yaw 最短角插值（支持 ≤100ms 丢包短外推）。
- [ ] **弱网模拟器（NetEm）**：在 `NetClient` 内置调试开关，可人为注入延迟（如 `80~120ms`）、抖动（`±20ms`）与随机丢包（`5%`）。

### 验收标准
- 双开客户端（1 PIE + 1 Web）并开启 `100ms 延迟 + 5% 丢包` 模拟：
  - 本地 WASD 移动、贴墙滑行与跳跃零延迟感、不抖动；
  - 对方窗口内看到自己移动流畅无瞬移；
  - 服务端主动触发一次强制击退/位置修正时，本地平滑纠偏且后续按键输入不丢失。

---

## Milestone 4：同步动画状态（隐式移动 + 显式动作卡点）

**目标**：服务端保持**零动画状态机**，客户端基于快照中的速度、状态标志与 `actionId / actionSeq / actionElapsedTicks` 驱动 `GPUAnimInstance` 完成流畅的动作同步与精准卡点。

### 任务清单
- [ ] 服务端 `Room.js` 玩法状态机：接入基础普攻、技能、跳跃、受击状态切换，维护 `actionId`、`actionSeq`、`actionStartTick` 与 `flags`（`isGrounded`、`isAlive`、`invulnerable`），并写入 16B 快照。
- [ ] `LastDance/src/net/AnimSyncDriver.js`：
  - **Locomotion（隐式推导）**：根据实体插值速度投影至局部坐标系 `(forwardSpeed, strafeSpeed)` 与 `isGrounded`，自动驱动 `Idle / Run / Jump / Fall` 切换与混合；
  - **Combat（显式卡点）**：监听 `actionSeq` 递增触发对应 `AnimationClip` 切换与本地 CrossFade，并按 `actionElapsedTicks * FIXED_DT` 对齐播放进度。
- [ ] 明确联机 Root Motion 边界：普通移动禁用 Root Motion；如有位移技能，采用 `shared/combat/` 共享速度曲线驱动 `navcat.moveAlongSurface`。

### 验收标准
- 双端联机下，玩家 A 跑动、起跳、连续释放普攻/技能时，玩家 B 窗口能实时同步看到对应动作切换与混合；
- 连续释放相同动作（如普攻连击）靠 `actionSeq` 正常重播无漏帧，技能前摇与服务端逻辑时间严格对齐。
