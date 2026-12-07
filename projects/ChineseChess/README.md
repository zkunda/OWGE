# ChineseChess（OWGE 联网 3D 中国象棋）

> **定位**：完全独立于 `LastDance/` 与 `server/` 核心代码之外的 3D 联网中国象棋 Web 游戏项目，用于端到端检验 OWGE 引擎渲染管线、VFS 资产系统、GPU 粒子系统、跨设备 WebServer 与 BattleServer 整套解决方案。

---

## 1. 目录结构

```text
projects/ChineseChess/
├── index.html                    # Web 客户端宿主页面（含 iPad 防整页缩放与重开确认弹窗）
├── README.md                     # 本文档
├── common/
│   ├── ChineseChessRules.js      # 前后端同构中国象棋规则引擎（纯 JS ESM，零平台依赖）
│   └── ChineseChessProtocol.js   # 扩展二进制协议编解码（MsgType 101..114）
├── server/
│   └── index.js                  # 权威联机服务器（直接复用 OWGE createBattleServer）
├── client/
│   ├── ChineseChessApp.js        # 客户端主控（Engine、Scene、VFS、增量节点同步、GPU 粒子、网络状态）
│   ├── BoardRenderer.js          # Lines3D 棋盘、Primitives3D 绿/红虚影、河界“楚河汉界”
│   ├── PieceFactory.js           # 圆柱棋子网格 + 4×4 字符图集 + 自定义 WGSL Hook（PieceFaceShader）
│   └── OrbitController.js        # 绕棋盘中心轨道相机（鼠标 + iPad 多点触控双指缩放）
├── RawAssets/                    # 原始未压缩源资产（PNG 贴图、说明文档）
│   └── textures/
│       ├── README.md             # 4×4 字符图集网格分布说明
│       └── chinese_chess_chars_512.png
├── Assets/                       # 运行期压缩资产（路径与 RawAssets 严格对应）
│   ├── index.json                # HttpFileSystem 资产索引清单
│   └── textures/
│       └── chinese_chess_chars_512.ktx2 # ASTC 8×8 SRGB + 10 级 Mipmap KTX2 纹理（~86 KB）
└── tests/
    ├── chinese_chess_rules.test.mjs    # 规则、协议与 Camera.screenPointToRay 单元测试
    └── chinese_chess_server.test.mjs   # 双端真实 WebSocket 联机集成测试（含选子同步与重开确认）
```

---

## 2. 核心功能与技术实现

### 2.1 3D 渲染与资产管线
- **棋盘绘制（`Lines3D`）**：使用引擎 `Lines3D` 在 ForwardTransparentPass 绘制 9×10 格线、楚河汉界断线与装饰中线、双方九宫斜线、炮位/兵位十字星和双层外框；下方辅以木质底板 `SceneNode` 承接阴影。
- **圆柱形棋子与单图集渲染**：
  - 使用引擎 `createCylinderMesh(..., { splitTopCap: true })` 生成双 SubMesh 圆柱网格（SubMesh 0 为侧面/底面木质漆面，SubMesh 1 为平面圆盘 UV 顶面）。
  - 通过引擎 **VFS + `HttpFileSystem` + `ResourceManager.loadTexture()`** 流式读取 `Assets/textures/chinese_chess_chars_512.ktx2`（由 `utils/KTX/osx/ktx` 从 `RawAssets/textures/chinese_chess_chars_512.png` 压缩为 `ASTC_8x8_SRGB_BLOCK` + 10 级预烘焙 Mipmap，仅 85.8 KB），所有 14 种棋子与河界「楚河汉界」共享同一张 GPU 压缩纹理。
  - 棋子顶面采用自定义 WGSL Hook（`PieceFaceShader`）接入延迟渲染 G-Buffer，结合 `uvTransform` 切分 4×4 字符格并利用 `custom0` 动态染成红方朱红 / 黑方墨黑，同时渲染象牙木径向底色与双圆环刻线。
  - 河界「楚河汉界」复用同一图集第 4 行，以 4 个 `SceneNode`（`DefaultPBRShader` + `alphaMode: 'mask'` + `uvTransform`）贴附在河界中央。
- **增量 `SceneNode` 同步**：正常走子直接复用原 `SceneNode` 并通过 `scene.setLocalTransform` 播放平滑弧线动画（0 创建/0 销毁）；吃子时被吃棋子保留原 `SceneNode`，以高抛物线飞往吃子方棋盘后方战利品区按顺序排列（每行 9 颗，满行自动排第二行）。
- **吃子 GPU 粒子特效**：使用引擎 `GPUParticleSystem` 与新增的 `ParticleEmitter.burst()`，通过 `user_particle_spawn` / `user_particle_update` / `user_particle_fragment` Compute + Render Hook 在吃子目标格点爆发 120 颗鲜红色球形粒子，寿命 `1.55 ~ 1.95s`，飞行半径严格钳位在 2 倍棋子半径（`0.84`）以内。

### 2.2 交互与多设备适配
- **屏幕点选**：通过引擎 `Camera.screenPointToRay()`（适配 Reversed-Z）与 `Camera.rayIntersectPlaneY()` 求交并吸附到最近格点 `(col, row)`。
- **虚影提示**：选中己方棋子时，通过常驻 `Primitives3D`（单 DrawCall 合批）在全部合法落点渲染**绿色半透明虚影圆柱**；对方选中棋子时通过网络同步过来，驱动对应棋子高频震动并在其合法落点渲染**红色半透明虚影圆柱**。
- **镜头控制与 iPad 适配**：
  - 未选中己方棋子时，单指/左键拖拽可自由绕棋盘中心旋转镜头，滚轮或双指捏合缩放；选中己方棋子时锁定旋转（右键或再次点击取消选中）。
  - 针对 iPadOS Safari 拦截 `gesturestart / gesturechange / gestureend` 与 `touchmove` 并结合 `touch-action: none`，防止双指缩放触发整页缩放。

### 2.3 联网架构与二进制协议
- **权威服务器**：[server/index.js](file:///Users/zkunda/Documents/OWGE/projects/ChineseChess/server/index.js) 直接复用 OWGE `createBattleServer`，通过 `onPlayerJoin / onPlayerLeave / onMessage` 钩子挂载房间逻辑：自动分配红方/黑方/观战席位，所有走法经共享 `ChineseChessRules.js` 权威校验。
- **二进制协议（`MsgType >= 100`，与 OWGE 核心 1..5 正交）**：

| MsgType | 方向 | 名称 | 字节数 | 说明 |
| :---: | :---: | :--- | :---: | :--- |
| `101` | C→S | `C2S_MOVE` | 5 B | 请求落子 `(fromCol, fromRow, toCol, toRow)` |
| `102` | C→S | `C2S_RESTART` | 1 B | 发起重新开局请求（双方在场时需对方同意） |
| `103` | C→S | `C2S_RESIGN` | 1 B | 认输 |
| `104` | C→S | `C2S_SELECT` | 4 B | 同步当前选子 `(hasSelection, col, row)` |
| `105` | C→S | `C2S_RESTART_RESPONSE` | 2 B | 响应重开请求 `(accept: 0/1)` |
| `110` | S→C | `S2C_SEAT` | 8 B | 分配席位、双方 playerId 与观战人数 |
| `111` | S→C | `S2C_STATE` | 104 B | 权威棋盘快照（90 格 + 回合/状态/胜者/将军/上一步/步数） |
| `112` | S→C | `S2C_MOVE_RESULT` | 3 B | 落子校验回执 `(ok, reasonCode)` |
| `113` | S→C | `S2C_SELECT` | 5 B | 广播当前操作方的选子位置 |
| `114` | S→C | `S2C_RESTART_EVENT` | 3 B | 重开协商状态（`REQUESTED / ACCEPTED / REJECTED / NONE`） |

---

## 3. 启动与测试

### 本地启动（单机双标签页）
```bash
# 终端 1：启动象棋联机服务器（默认监听 9001）
node projects/ChineseChess/server/index.js

# 终端 2：启动 WebServer（默认监听 8080）
node WebServer/server.mjs --dir projects/ChineseChess
```
打开两个 `http://localhost:8080/` 标签页即可分别作为红方、黑方联机对战（也可点击右上角「本地试玩」单窗口热座体验）。

### 局域网跨设备（PC + iPad / 手机 HTTPS + WSS）
```bash
# 终端 1：启动象棋联机服务器
node projects/ChineseChess/server/index.js

# 终端 2：启动 HTTPS WebServer（内置 /ws 同源 WSS 反向代理 -> 127.0.0.1:9001）
node WebServer/server.mjs --dir projects/ChineseChess --https
```
在两台设备打开终端打印的 `https://<局域网IP>:8080/`（首次访问信任自签名证书即可同时启用 WebGPU 与 WSS）。若局域网 IP 变化，附加 `--regen-cert` 重建证书。

### 自动化测试
```bash
node projects/ChineseChess/tests/chinese_chess_rules.test.mjs
node projects/ChineseChess/tests/chinese_chess_server.test.mjs
```
