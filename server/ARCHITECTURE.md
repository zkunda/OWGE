# OWGE Battle Server Architecture

> **定位**：面向最多 **4v4 紧凑竞技场（约篮球场大小，~30m × 20m）** 第三人称 MOBA 攻防战斗的权威游戏服务器，基于 **Node.js 纯 JavaScript 原生 ESM**，与 [LastDance](../LastDance/ARCHITECTURE.md)（客户端联机框架见 [NetClientArchitecture.md](../LastDance/NetClientArchitecture.md)）共享核心导航、协议与战斗判定代码。

---

## 1. 基础技术栈与设计原则

- **运行时与语言**：**Node.js 原生 ESM（纯 JS，零构建）**，与 `LastDance` 保持完全一致的技术栈，最大化前后端代码复用与 AI 辅助开发效率。
- **同步模型**：**服务端权威状态同步（Server Authoritative State Sync）**，逻辑固定步长 **30Hz（33.33ms/Tick）**。
- **核心性能原则**：
  - **零 3D KCC**：服务端不运行高开销的 3D Character Controller，地面移动统一走 NavMesh 表面步进，垂直运动独立计算。
  - **零锁与房间隔离（Share-Nothing）**：单进程多房间，多核通过多进程水平扩展，彻底避开 Node.js 多线程堆隔离与跨线程序列化短板。
  - **热循环零分配**：30Hz 主循环中复用预分配 `TypedArray` 与对象池，避免触发 V8 GC 停顿。
  - **碰撞数据按需预留 & 零二次封装**：地图与单位结构中预留碰撞元数据，未启用时零开销；后期需要 3D 静态碰撞/射线检测时，业务代码直接调用 [Crashcat](../LastDance/PhysicsEngine.md) 原生 API，不包抽象查询层。

---

## 2. 进程与部署架构（单核多进程）

不使用 `worker_threads` 共享战斗状态，而是采用 **“网关/大厅 + 单核战斗服进程池”** 架构：

```text
                    ┌─────────────────────────┐
                    │  Lobby / Matchmaking    │  匹配、创建房间、路由分配、战绩结算
                    └───────────┬─────────────┘
                                │ (低频内部 RPC / HTTP)
          ┌─────────────────────┼─────────────────────┐
          ▼                     ▼                     ▼
┌───────────────────┐ ┌───────────────────┐ ┌───────────────────┐
│ Battle Process #1 │ │ Battle Process #2 │ │ Battle Process #N │
│ (1 CPU Core)      │ │ (1 CPU Core)      │ │ (1 CPU Core)      │
│ 托管 15~30 个房间  │ │ 托管 15~30 个房间  │ │ 托管 15~30 个房间  │
└───────────────────┘ └───────────────────┘ └───────────────────┘
```

- **单进程承载力**：篮球场大小（~30m × 20m）的 NavMesh 仅含数十至数百个多边形，单房间（8 英雄 + 40~60 小兵）每 Tick 纯计算耗时约 `0.3ms ~ 1ms`，单核可稳定承载 15~30 个活跃房间。
- **故障隔离**：单个进程崩溃只影响该核上的房间，不波及全服。
- **平滑扩容**：单机多核部署与多机分布式部署使用完全相同的代码与路由机制，客户端按大厅下发的 `host:port + roomToken` 直连目标战斗进程。

---

## 3. 前后端同构共享边界（Client ↔ Server）

为消除第三人称移动预测漂移并减少双端维护成本，核心纯逻辑模块抽离为**无平台依赖的纯 JS ESM**（不依赖 DOM / WebGPU / Node `fs`），供 `LastDance` 客户端与 `server/` 直接 `import`：

| 共享模块 | 职责 | 状态 |
| :--- | :--- | :--- |
| **底层物理与导航 (`thirdparty/`)** | `crashcat.js`（3D 碰撞/物理）与 `navcat.js`（Recast/Detour 导航/寻路/Crowd），零二次封装 | 已就位 |
| **二进制协议 (`protocol/`)** | 输入指令包与 16B 实体状态快照包的 `ArrayBuffer` / `DataView` 编解码与定点量化 | 规划中 |
| **战斗配置与移动公式 (`combat/`)** | 共享英雄移动步进 `stepPlayerMovement`、位移曲线、单位配置（移动半径、受击体、技能数值） | 规划中 |

---

## 4. 移动、导航与碰撞分层设计

针对 **“有 3D 垂直移动，但高低差不大”** 的紧凑场地特征，移动与碰撞分为三层：

### 4.1 地面移动：全员 NavMesh 表面步进
- **英雄（8 人）与小兵（数十个）统一使用 NavMesh**：不再使用 Heightmap（避免多层地形不支持与数据不同步），也不在服务端运行 3D KCC。
- **O(1) 缓存推进**：每个实体缓存上一帧所在的 `currentPolyId`，每 Tick 沿多边形共享边执行 `moveAlongSurface`，自动完成：
  - 不可通行边界的贴墙滑行（Wall Sliding）；
  - 当前点位近似高度 `navMeshY` 的平面插值采样。
- **群体避障（Separation）**：维护极轻量的 2D 空间哈希网格（Spatial Hash Grid），小兵之间以及英雄与小兵之间通过 2D 圆盘软推挤防止重叠，避免兵线卡死英雄。

### 4.2 3D 垂直运动：独立高度偏移
- 跳跃、击飞、跨低矮高台等 3D 垂直移动独立维护 `vy` 与 `y`（或 `airOffset`）：
  - 空中状态按重力加速度积分 `y += vy * dt`；
  - 水平面继续受极简边界/NavMesh 约束；
  - 当 `y <= navMeshY` 时判定落地并重新吸附至 NavMesh 多边形。
- 客户端渲染层可叠加极轻量的本地视觉贴地（短射线或脚部 IK），抹平 NavMesh 近似高度带来的细微悬浮/陷地误差。

### 4.3 碰撞数据预留（Zero-Cost & Direct Native Exposure）

虽初期不启用 3D 物理引擎，但地图资产与单位配置均预留碰撞数据字段，便于后期支持**弹道撞墙、视野遮挡（LoS）、击退钉墙晕眩、3D 精准受击框**；与 `LastDance` 保持一致，**不做 `WorldQuery` 二次封装**，后期需要时直接按需创建 Crashcat 静态 World 并调用原生 `castRay` / `castShape` / `overlap`：

1. **地图资产 (`arena.json`) 并列预留静态图元 `colliders`**：
   - 不存高模渲染 `TriMesh`，仅存极简图元（`box` / `cylinder` / `capsule`），加载时未启用则直接忽略，0 开销。
   ```json
   {
     "version": 1,
     "bounds": { "min": [-15, -2, -10], "max": [15, 10, 10] },
     "navmesh": { "vertices": [], "polygons": [] },
     "colliders": [
       {
         "id": "pillar_mid_1",
         "shape": "cylinder",
         "pos": [4, 1.5, 0],
         "radius": 1.2,
         "height": 3.0,
         "layer": "STATIC_OBSTACLE",
         "blocksLoS": true,
         "blocksProjectile": true
       }
     ]
   }
   ```
2. **单位配置分离 `moveRadius` 与 `collider`**：
   ```js
   const UNIT_CONFIG = {
     moveRadius: 0.45, // 当前使用：NavMesh 移动与 2D 软分离半径
     collider: {       // 预留：3D 受击/技能命中体
       shape: 'capsule',
       radius: 0.45,
       height: 1.8,
       offsetY: 0.9,
       layerMask: 1 << 1,
     },
   };
   ```

### 4.4 服务端场景加载与资源级共享

服务端与客户端共享同一份 `.scene.json`，但不加载任何渲染资产（忽略 Mesh 顶点、纹理、材质、灯光、骨骼），仅提取逻辑字段（阻挡几何、出生点、`colliders`、`components.netSync`）：

- **资源级共享（不做过早的 `ArenaTemplate` 对象抽象）**：
  - 进程内维护极简的资源缓存表（`Map<path, navMesh>`），按文件路径缓存只读 `navcat` `NavMesh` 对象；同进程下的多个房间直接共享同一份只读 `NavMesh` 进行无状态查询，各房间各自维护独立的实体与血量状态。
- **`.navmesh` 序列化过渡路线**：
  - **初期（当前阶段）**：采用 `.navmesh.json` 过渡（`navcat` 原生结构直接 `JSON.stringify / JSON.parse`，30m × 20m 场地约 20 KB，零额外编解码代码），或从 `.scene.json` 的基础图元由前后端共用函数实时生成，保证双端拓扑完全一致。
  - **后期（演进预留）**：待地图复杂度上升或需要严格防版本耦合时，升级为紧凑 Binary `.navmesh`（仅存 `TileParams` 的 5 段连续 `TypedArray`：`vertices / polys / detailMeshes / detailVertices / detailTriangles`，加载时调 `navcat.addTile()` 在 `< 0.5ms` 内重建索引）。

---

## 5. 单房间 30Hz 主循环与性能护栏

### 5.1 固定步长累加器
不直接信任 `setInterval(33)` 的调度精度，使用 `performance.now()` 驱动固定步长（`FIXED_DT = 1 / 30`）累加器，并对单次追帧步数设上限（如最多 2 步），防止突发卡顿导致雪崩。

### 5.2 单 Tick 执行流水线
```text
Tick N (33.33ms):
  1. 消费玩家输入队列（移动方向、视角 Yaw/Pitch、跳跃、技能释放，附带 inputSeq 与 renderTimeMs）
  2. 英雄移动更新：共享 stepPlayerMovement（NavMesh moveAlongSurface + 垂直重力积分）
  3. 小兵 AI 决策（错峰调度：每 Tick 仅更新 1/3~1/6 批次，等效 5~10Hz 决策）
  4. 小兵移动更新（全量）：沿路径推进 + 2D 空间网格软分离 + 高度采样
  5. 弹道 / 技能 / 普攻结算：按技能类型结合 HistoryBuffer 时空回溯做命中判定（后期按需直接调用 Crashcat 原生查询）
  6. 伤害、Buff、击杀、防御塔/兵线波次状态机结算
  7. 将本帧全员位置与受击体写入 HistoryBuffer（供后续 Tick 延迟补偿查询）
  8. 二进制快照打包并广播给房间内 8 个客户端（附带各玩家最后处理的 lastInputSeq）
```

### 5.3 GC 抖动控制
- 房间内所有活跃实体采用固定容量预分配结构（SoA `Float32Array` / `Int32Array` 或预分配对象池）。
- 移动向量、碰撞结果、二进制发包缓冲全部复用房间级 Scratch Buffer，确保 Tick 循环内接近 **0 堆内存分配**。

---

## 6. 角色同步：Transform、动画状态机与二进制协议

### 6.1 Transform 同步（本地预测纠偏 + 远端插值）

服务端每帧仅同步极简 Transform（`pos` + `yaw`，俯仰角 `pitch` 仅作为上半身瞄准表现参数，不旋转整个人体）：

- **本地玩家（客户端预测 + 服务端重放纠偏，CSP + Reconciliation）**：
  1. 发送带递增序号的输入 `(inputSeq, moveDir, yaw, actions, renderTimeMs)` 的同时，客户端立即调用 `shared` 中与服务端完全一致的 `stepPlayerMovement`（内部走 `navcat.moveAlongSurface`）本地推进，并将 `(inputSeq, input, predictedPos)` 存入未确认输入队列。
  2. 收到服务端快照（附带 `lastProcessedInputSeq` 与权威 `serverPos / serverPolyRef`）后，丢弃 `<= lastProcessedInputSeq` 的历史记录并比对误差：
     - 误差 `< 0.02m`（正常移动 99% 命中）：忽略，零回滚；
     - 误差 `>= 0.02m`（如突遇控制、击退、丢包）：回滚逻辑坐标至 `serverPos`，在当前帧内将队列中剩余未确认输入（通常 1~4 帧，耗时 `< 0.01ms`）重新 `stepPlayerMovement` 重放一遍，保留玩家最新操作不丢失。
  3. **视觉误差平滑**：将重放前后的微小位移差记入 `visualErrorOffset`，在 `80~120ms` 内指数衰减归零（`renderPos = logicalPos + visualErrorOffset`），消除画面瞬移感。
- **远端实体（其他 7 英雄 + 所有小兵：快照插值）**：
  - 维护 Snapshot 缓冲队列，渲染时间刻意滞后 **2~3 个 Tick（66~100ms）**，在前后两帧权威快照间对 `pos` 做线性插值、对 `yaw` 做最短角插值，在 30Hz 服务端下保持 60/120fps 丝滑渲染。
  - 短暂丢包超出缓冲时允许 ≤100ms 速度外推，超时则原地等待新包。

### 6.2 动画状态机分工与 Root Motion 策略

**核心铁律**：服务端**不运行动画状态机、不加载骨骼、不计算 BlendTree / CrossFade**，只同步玩法语义状态；客户端结合 [AnimationSystem.md](../LastDance/AnimationSystem.md) 的 `GPUAnimInstance` 自主驱动表现：

- **基础移动类（Locomotion：待机 / 走 / 跑 / 8向移动 / 跳跃 / 下落）→ 隐式推导**
  - 服务端零额外字段。客户端根据实体插值后的速度向量 `vel`、面朝 `yaw` 与 `isGrounded` 标志，投影至局部坐标系得到 `(forwardSpeed, strafeSpeed)`，直接驱动移动动画混合与起跳/落地切换。
- **战斗与受控类（Combat：普攻、技能、受击、眩晕、击飞、死亡）→ 显式状态 + 卡点对齐**
  - 服务端在快照中下发 `actionId`、`actionSeq`（递增防同动作连发漏触发）、`actionElapsedTicks`（动作已运行 Tick 数）。
  - 客户端监测到 `actionSeq` 变化即切换对应 Clip 并本地 CrossFade，按 `actionElapsedTicks * FIXED_DT` 对齐播放进度，确保特效、受击帧与动画严格卡点。
- **联机 Root Motion 边界**：
  - 日常移动禁止使用 Root Motion，完全由逻辑速度驱动 NavMesh 移动。
  - 带位移的技能（冲刺、跳斩、翻滚）采用**前后端共享速度曲线**（或离线烘焙极轻量帧位移表至 `shared/`）驱动 `navcat.moveAlongSurface`，动画按时长配合播放，服务端无需加载任何 GLB 模型或骨骼。

### 6.3 传输层与 16 字节二进制快照协议

- **传输层**：初期采用 **WebSocket**（开启 `socket.setNoDelay(true)` 禁用 Nagle 算法）；协议编解码与传输层解耦，后期可平滑升级至 **WebTransport** 或 **WebRTC DataChannel（不可靠无序通道）**。
- **可插拔业务钩子（`createBattleServer` 扩展契约）**：[server/src/index.js](./src/index.js) 在完成基础 `HELLO / WELCOME / PING / PONG / PLAYER_EVENT` 隧道握手与心跳后，通过可选回调将业务生命周期开放给外部游戏服务端复用（零游戏业务侵入 `server/` 核心）：
  - `onPlayerJoin(session, conn, ctx)`：玩家完成 `HELLO` 握手后触发；
  - `onPlayerLeave(session, conn, ctx)`：连接断开清理会话后触发；
  - `onMessage(session, conn, msgType, payload, ctx)`：收到非核心 `MsgType`（如业务自定义 `MsgType >= 100`）的二进制包时透传；
  - `ctx` 提供 `{ sessions, broadcast, getServerTimeMs, getServerTick, log }`，外部独立项目（如 `projects/ChineseChess/server/index.js`）可直接组合搭建权威房间服。
- **二进制快照布局（`ArrayBuffer` + `DataView`，单实体固定 16 Bytes）**：

| 字段 | 类型 | 字节 | 说明 |
| :--- | :--- | :---: | :--- |
| `entityId` | `Uint16` | 2 | 实体唯一句柄 |
| `posX, posY, posZ` | `Int16 × 3` | 6 | 毫米级定点坐标（1 单位 = 1mm，覆盖 ±32.7m） |
| `yaw` | `Uint16` | 2 | 量化水平朝向（0~65535 映射 0~2π） |
| `flags` | `Uint8` | 1 | 位标志：`isGrounded` / `isAlive` / `team` / `invulnerable` 等 |
| `actionId` | `Uint8` | 1 | 当前战斗/受控动作 ID（`0` 表示自由移动） |
| `actionSeq` | `Uint8` | 1 | 动作触发递增序号（区分连续同动作重入） |
| `actionElapsedTicks` | `Uint8` | 1 | 当前动作已持续 Tick 数（用于客户端精准卡点） |
| `hp` | `Uint16` | 2 | 当前生命值 |

- **带宽估算**：8 英雄 + 52 小兵 = 60 实体 × 16 B = **960 Bytes / 帧**，30Hz 下单玩家下行带宽约 **28 KB/s**。

---

## 7. 服务端延迟补偿（时空回溯 / Lag Compensation）

为解决网络延迟导致“攻击者准星套中敌人、指令到达服务器时敌人已移走”的挫败感，服务端对攻击判定引入轻量级**时空回溯**：

### 7.1 历史状态环形缓冲区（`HistoryBuffer`）
- 每个房间维护最近 **300ms ~ 500ms（30Hz 下 10~15 帧）** 的历史快照环形队列，仅存存活实体的 `entityId, x, y, z, radius, height, isAlive`（静态墙体不随时间变化，无需记录）。
- 内存占用极低：60 实体 × 15 帧 × 28 B ≈ **25 KB / 房间**。

### 7.2 虚拟回溯判定流程（零世界回滚）
1. **附带渲染时空**：客户端发送攻击指令时，一并附带当前渲染远端实体所用的 `renderTimeMs`。
2. **安全钳位防作弊**：服务端强制限制最大回溯窗口 **`MAX_REWIND_MS = 200ms`**，避免红网玩家或外挂伪造远古时间戳穿墙击杀：
   ```js
   const rewindTime = clamp(cmd.renderTimeMs, serverNow - MAX_REWIND_MS, serverNow);
   ```
3. **按需临时插值判定**：在 `HistoryBuffer` 中定位 `rewindTime` 前后两帧 `H0`、`H1`，**不回滚整个物理/导航世界**，仅对敌方候选单位（最多约 30 个）在临时变量里插值算出 `(rx, ry, rz)`，直接执行射线 / 扇形 / 圆柱体命中判定（静态墙体遮挡查当前地图）。
4. **当前帧结算**：命中成立后，直接在**当前 `serverTick`** 对目标扣除血量、施加控制或结算击杀。

### 7.3 技能分档回溯与防守方公平性护栏
- **按技能类型分档**：
  - **瞬发射线 / 近战挥砍 / 瞬发锁定**：完整回溯（≤200ms），保证“所见即所打”。
  - **飞行弹道（火球 / 箭矢 / 钩子）**：发射瞬间按单程延迟做小幅起点前推或短回溯（≤100ms），飞行途中按当前真实位置碰撞。
  - **地面预警延迟 AOE（如 0.8s 陨石）**：**不回溯**，按落地瞬间服务器真实位置判定，确保防守方走出预警圈必能躲开。
- **保命技优先原则（Favor the Defender 例外）**：
  - 若防守方在服务器**当前帧**已成功进入无敌（`invulnerable`）、格挡或完成闪现瞬移，即使攻击方回溯判定命中，也优先判定防守方保命生效（避免“按出无敌/闪现仍被拉回击杀”的极端负体验）。

---

## 8. 规划目录结构

```text
OWGE/
├── LastDance/               # WebGPU 客户端引擎
├── shared/                  # 前后端同构纯 JS ESM（无 DOM / WebGPU / Node 专属依赖）
│   ├── README.md            # 共享目录约束与导入说明
│   ├── thirdparty/          # 共享第三方单文件纯 JS 库
│   │   ├── crashcat.js      # 3D 碰撞/物理库（已就位，零二次封装）
│   │   └── navcat.js        # Recast/Detour 纯 JS 导航/寻路库（0.4.1 + blocks，已就位）
│   ├── protocol/            # 二进制输入/16B 快照 Codec（规划）
│   └── combat/              # 共享 stepPlayerMovement、位移曲线、单位配置（规划）
└── server/                  # Node.js 权威战斗服务器
    ├── ARCHITECTURE.md      # 本文档
    ├── src/
    │   ├── index.js         # Battle Process 入口（单核实例）
    │   ├── net/             # WebSocket 接入、连接与会话管理
    │   ├── room/            # Room 生命周期、30Hz 固定步长循环、实体池、HistoryBuffer
    │   ├── world/           # 地图加载（NavMesh 与预留静态 colliders 数据）
    │   └── gameplay/        # 英雄、小兵 AI、兵线波次、技能回溯判定与结算逻辑
    └── tests/               # 寻路压测、单核多房间 Benchmark、回溯与协议单测
```
