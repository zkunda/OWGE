# LastDance Client Network & Framework Architecture

> **定位**：定义 `LastDance` 客户端（Web 独立运行 & Electron Editor PIE）的**运行框架分层（Standalone vs NetClient）**、**场景解析边界**与**联机实体同步机制**。服务端权威架构参见 [server/ARCHITECTURE.md](../server/ARCHITECTURE.md)。

---

## 1. 核心架构原则

1. **场景资产与运行框架正交解耦**：
   - `.scene.json` 只描述**“地图里有什么”**（几何、灯光、NavMesh 引用、预留碰撞体、出生点、纯数据 `netSync` 标签），不包含运行时代码。
   - **Framework（运行框架）** 决定**“场景如何驱动”**（单机本地模拟 vs 权威联机同步）。
2. **唯一 Scene Parser（零 Framework 分支）**：
   - 客户端永远只有一套 [SceneSerializer.js](./src/scene/SceneSerializer.js)。
   - `loadSceneFromData(gpu, resources, sceneDoc, options)` 只负责把 `.scene.json` 实例化为 GPU `Scene`、索引表（`idToNodeId`、`animations`、`physics`）并透传纯数据标签表（`netSyncNodes`），**不感知也不依赖任何网络模块**。
3. **Zero-Cost When Unused**：
   - 场景对象（`SceneNode`）是纯粹的被动表现载体，**不在对象上挂载网络组件，不写 `if (isNetworked)` 分支**。
   - `StandaloneFramework` 完全不 `import NetClient`，单机运行零网络代码开销。
4. **Web 客户端与 Editor PIE 共用同一套 Framework**：
   - 独立 Web 页面与 Editor PIE 均退化为薄宿主（Host），加载 `.scene.json` 后直接挂载相同的 `StandaloneFramework` 或 `NetClientFramework`，消除双端重复代码。

---

## 2. 生命周期分层：常驻 Framework + 场景热挂载

为避免切换地图（如“大厅 → 4v4 篮球场 → 结算”或服务器指令换图）时断开 WebSocket 长连接与会话，**Framework 生命周期与 Scene 生命周期彻底解耦**：

```text
[ 应用启动 / Editor 点击 ▶ Play ]
              │
              ▼
   创建一次 Framework 实例（运行模式级常驻）
   ├── StandaloneFramework：本地输入绑定、单机配置
   └── NetClientFramework：NetClient 长连接、玩家身份、RTT、同步器
              │
              ▼
   地图加载 / 热切换（不断网、不重建 Framework）：
     1. framework.detachScene()         // 清理旧地图 entityMap 与 debugLines，释放旧 loaded
     2. loaded = await loadSceneFromData(gpu, resources, sceneDoc, opts)
     3. framework.attachScene(loaded)   // 登记新地图 netSyncNodes、绑定相机与本地节点
              │
              ▼
[ 退出应用 / Editor 点击 Stop ]
   framework.dispose()                  // detachScene() + 断开 NetClient + 解绑输入
```

| 层级 | 生命周期 | 持有内容 | 何时重建 |
| :--- | :--- | :--- | :--- |
| **`Framework`** | 运行模式级（常驻） | `NetClient`（仅联机）、键鼠输入、玩家 Session、同步器 | 切换运行模式或 Stop PIE 时 |
| **`loaded`**（`SceneSerializer` 产出） | 地图级（可热切） | GPU `Scene`、`physics`、`animations`、`idToNodeId`、`netSyncNodes` | 切换地图 / 换房间时 |

---

## 3. 双 Framework 职责对比

### 3.1 `StandaloneFramework`（单机运行框架）
- **输入与移动**：直接读取键鼠输入，调用本地 Crashcat KCC 或 `shared/combat/Movement.js`，直接写回 `loaded.scene`。
- **场景对象**：忽略 `loaded.netSyncNodes`，按单机本地逻辑直接驱动角色、AI 与 Root Motion 试跑。
- **网络开销**：零网络模块导入，零后台定时器。

### 3.2 `NetClientFramework`（权威联机框架）
- **连接与会话**：持有 [NetClient.js](./src/net/NetClient.js)，维护二进制 WebSocket 隧道、RTT 与 `serverTimeOffset` 估算；内置弱网模拟器（NetEm，可配置延迟/抖动/丢包）。
  - `resolveBattleServerUrl()` 地址解析优先级：`?server=...` 参数 > HTTPS 页面默认走同源 `wss://${location.host}/ws`（配合 `WebServer` 内置反向代理，解决局域网自签名证书跨端口被拒问题）> HTTP 页面默认 `ws://${location.hostname}:9001` > `file://` 回退 `ws://localhost:9001`。
- **实体控制权**：
  - **地图自带动态物（防御塔、水晶等）**：`attachScene(loaded)` 时扫描 `loaded.netSyncNodes`，将 `{ id, nodeId, config }` 登记进 `entityMap`（零重建开销），交由服务器快照接管状态。
  - **动态战斗实体（英雄、小兵、弹道）**：由服务端快照动态 `spawn / despawn` 对应 `SceneNode`（无模型阶段用空 `SceneNode` + `Lines3D` 胶囊线框表示）。
- **Transform 同步**：
  - **本地玩家**：发送 `INPUT(inputSeq, ..., renderTimeMs)` 并立即调用共享 `stepPlayerMovement`（内部走 [navcat.js](../shared/thirdparty/navcat.js)）本地预测；收到快照比对误差 `>= 0.02m` 时回滚并重放未确认输入，偏差经 `visualErrorOffset` 在 `80~120ms` 内平滑衰减。
  - **远端实体**：在 `serverTime - 80ms` 处对快照缓冲做位置 Lerp + Yaw 最短角插值（丢包时允许 ≤100ms 短外推）。
- **动画状态机同步**：
  - **移动类（Locomotion）**：根据插值后的局部速度 `(forwardSpeed, strafeSpeed)` 与 `isGrounded` 隐式驱动 `Idle / Run / Jump / Fall` 混合。
  - **战斗类（Combat）**：监听快照 `actionSeq` 变化切换 `GPUAnimInstance` Clip 并本地 CrossFade，按 `actionElapsedTicks * FIXED_DT` 精准卡点对齐。

---

## 4. `.scene.json` 扩展字段与编辑器集成

### 4.1 场景数据中的纯数据声明
`.scene.json` **不记录任何运行框架模式**（是否单机/联机完全由用户或启动宿主选择），仅在需要同步的地图物件上预留纯数据 `netSync` 标签：
```json
{
  "version": 1,
  "name": "NetArena_30x20",
  "nodes": [
    {
      "id": "tower_blue_1",
      "pos": [-10.5, 0.5, 0],
      "components": {
        "mesh": { "primitive": "box" },
        "netSync": { "kind": "tower", "team": 1 }
      }
    }
  ]
}
```

### 4.2 编辑器 Play Mode 集成
- 编辑器顶栏**不为具体地图硬编码按钮**，地图通过常规 `Open Scene` 加载。
- 在 `▶ Play` 旁提供显式的 **Framework 模式选择器**，由用户自行选择：
  - `Standalone`：使用 `StandaloneFramework` 本地试跑（零网络模块加载）。
  - `Net Client`：使用 `NetClientFramework` 连接 `Battle Server` 联机测试。

---

## 5. 规划目录布局

```text
LastDance/src/
├── framework/
│   ├── StandaloneFramework.js   # 单机运行框架（零网络导入）
│   └── NetClientFramework.js    # 权威联机运行框架（预测纠偏 + 插值 + 动画同步）
├── net/
│   └── NetClient.js             # 二进制 WebSocket 客户端、RTT 测算与 NetEm 弱网模拟
└── scene/
    └── SceneSerializer.js       # 唯一场景解析器（透传 netSyncNodes，零 Framework 耦合）
```
