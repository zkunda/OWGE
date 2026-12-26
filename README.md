# OWGE（Open WebGPU Game Engine）项目架构总览

> **定位**：基于 **原生 ESM（纯 JS、零构建）+ WebGPU + Node.js** 的一体化 3D 联机游戏引擎解决方案，覆盖客户端渲染、资源虚拟文件系统、前后端同构共享逻辑、权威联机服务器、Web 跨设备托管与离线资产管线。

---

## 1. 仓库顶层目录分工

```text
OWGE/
├── LastDance/       # WebGPU 3D 客户端引擎与 Electron 编辑器
├── server/          # Node.js 权威游戏服务器框架（BattleServer）
├── WebServer/       # 本地/局域网 HTTP/HTTPS 静态托管、打包与同源 WSS 反向代理
├── shared/          # 前后端同构纯 JS ESM 共享层（协议、物理、导航）
├── utils/           # 离线资产加工工具集（KTX-Software win/osx、FBX2glTF 等）
└── projects/        # 独立游戏/应用项目目录（与引擎彻底解耦）
```

### 1.1 `LastDance/` — WebGPU 客户端引擎
- **职责**：提供完整的 3D 渲染与运行时基础设施，**不包含任何具体游戏业务逻辑**。
- **核心模块**：
  - **渲染管线**：GPU-Driven `Scene`（`LevelPageAllocator` + `DrawBucket`）、`DeferredRenderer`（Reversed-Z Thin G-Buffer、多相机、方向光阴影）、`ForwardTransparentPass`（`Lines3D`、`Primitives3D`、`GPUParticleSystem` 含 `burst()` 瞬时爆发）、`ShaderAssembler`（自定义 WGSL Hook 拼装与安全校验）。
  - **资源与 VFS**：`VirtualFileSystem`、`HttpFileSystem`、`PakFileSystem`、`ManifestManager`、`ResourceManager`（`.ktx2` 流式 Mipmap、`.glb`、`.material.json`、`createTextureFromSource`、内置 `createBoxMesh / createSphereMesh / createCylinderMesh`）。
  - **网络与框架**：`NetClient`（二进制 WebSocket 隧道、RTT 测算、HTTPS 同源 `wss://<host>/ws` 自动解析）、`StandaloneFramework` / `NetClientFramework`。
- **详细文档**：[LastDance/ARCHITECTURE.md](./LastDance/ARCHITECTURE.md) · [LastDance/ResourceManager.md](./LastDance/ResourceManager.md) · [LastDance/NetClientArchitecture.md](./LastDance/NetClientArchitecture.md)

### 1.2 `server/` — Node.js 权威游戏服务器
- **职责**：提供零第三方依赖的 RFC 6455 二进制 WebSocket 接入层（`WsServer`）与权威会话底座（`createBattleServer`），处理 `HELLO / WELCOME / PING / PONG / PLAYER_EVENT` 握手、心跳与在线状态管理。
- **扩展方式**：通过 `onPlayerJoin / onPlayerLeave / onMessage` 可插拔业务钩子将 `MsgType >= 100` 的自定义二进制消息与房间生命周期开放给外部项目复用，**不向 `server/` 混入具体游戏玩法代码**。
- **详细文档**：[server/ARCHITECTURE.md](./server/ARCHITECTURE.md)

### 1.3 `WebServer/` — Web 托管、打包与跨设备代理
- **职责**：负责 Web 端开发调试、局域网跨设备（PC / iPad / 手机）HTTPS 访问以及引擎静态打包。
- **核心能力**：
  - 自动生成包含局域网 IP 的自签名 SAN HTTPS 证书（`--https` / `--regen-cert`），满足移动端 WebGPU 的 Secure Context 要求；
  - 托管外部项目（`--dir projects/<ProjectName>`）时自动回退挂载 `/LastDance/` 与 `/shared/`，实现外部项目零拷贝直接引用引擎；
  - 内置同源 `/ws` WebSocket 反向代理（`wss://<host>:8080/ws` → `ws://127.0.0.1:9001`，支持 `--ws-host` / `--ws-port`），解决局域网自签名证书跨端口 WSS 被浏览器拒连的问题。
- **详细文档**：[WebServer/README.md](./WebServer/README.md)

### 1.4 `shared/` — 前后端同构共享层
- **职责**：存放无平台依赖（不依赖 DOM、WebGPU 或 Node `fs`）的纯 JS ESM 模块，供 `LastDance/`、`server/` 与 `projects/` 共同 `import`，消除前后端双份维护与状态漂移。
- **核心内容**：
  - `shared/protocol/Codec.js`：核心二进制协议（`MsgType 1..5`）；
  - `shared/navigation/NavMeshBuilder.js`：导航网格构建；
  - `shared/thirdparty/`：`crashcat.js`（3D 物理/碰撞）、`navcat.js`（Recast/Detour 导航寻路）。
- **详细文档**：[shared/README.md](./shared/README.md)

### 1.5 `utils/` — 离线资产处理工具
- **职责**：存放跨平台的离线资产加工 CLI 工具（不参与运行期打包），供开发者与 AI Agent 在本地将 `RawAssets/` 加工为 `Assets/`。
- **目录结构**：
  ```text
  utils/
  ├── KTX/
  │   ├── win/         # Windows x64 二进制（ktx.exe、toktx.exe、ktxinfo.exe、ktx.dll 等）
  │   ├── osx/         # macOS 二进制（ktx、toktx、ktxinfo、libktx*.dylib，自带 @executable_path RPATH）
  │   └── linux/       # （按需）Linux 二进制（ktx、toktx、libktx.so*）
  └── FBX2glTF/        # FBX 模型转 glTF/GLB 工具
  ```
- **KTX-Software 获取与自动安装约定（供开发者与 AI Agent 遵循）**：
  - **官方发布页**：`https://github.com/KhronosGroup/KTX-Software/releases`
  - **最新版本 API**：`https://api.github.com/repos/KhronosGroup/KTX-Software/releases/latest`
  - 若当前操作系统对应的 `utils/KTX/<platform>/` 目录缺失或为空，**AI Agent 应自动根据当前平台与架构下载官方 Release 并解压放入对应目录**：
    - **macOS (`arm64` / `x86_64`) → `utils/KTX/osx/`**：下载 `KTX-Software-<ver>-Darwin-<arm64|x86_64>.pkg`，通过 `pkgutil --expand-full` 解包，将 `tools.pkg/Payload/usr/local/bin/{ktx,ktx2check,ktx2ktx2,ktxinfo,ktxsc,toktx}` 与 `library.pkg/Payload/usr/local/lib/libktx*.dylib`（保留软链接）复制到 `utils/KTX/osx/`，验证 `./utils/KTX/osx/ktx --version`。
    - **Windows (`x64`) → `utils/KTX/win/`**：下载 `KTX-Software-<ver>-Windows-x64.exe`（或对应压缩包），提取 `ktx.exe`、`toktx.exe`、`ktx2check.exe`、`ktx2ktx2.exe`、`ktxinfo.exe`、`ktxsc.exe` 与 `ktx.dll` 放入 `utils/KTX/win/`，验证 `.\utils\KTX\win\ktx.exe --version`。
    - **Linux (`x86_64` / `arm64`) → `utils/KTX/linux/`**：下载 `KTX-Software-<ver>-Linux-<arch>.tar.bz2`，提取 `bin/*` 与 `lib/libktx.so*` 放入 `utils/KTX/linux/`。

---

## 2. `projects/` — 独立业务项目与资产配置规范

### 2.1 隔离原则
- 所有具体游戏或演示项目必须放在 `projects/<ProjectName>/` 下（例如 [projects/ChineseChess/](./projects/ChineseChess/README.md)），**禁止将业务代码混入 `LastDance/`、`server/` 或 `shared/`**。
- 在开发具体项目过程中若发现引擎、服务端或 WebServer 缺失**通用基础能力**（如基础几何体、射线拾取、粒子 `burst()`、服务端业务钩子、WSS 代理），应将其抽象为通用能力沉淀回对应基础设施目录，并同步更新该模块文档。

### 2.2 推荐项目目录结构

```text
projects/<ProjectName>/
├── index.html          # Web 客户端宿主入口
├── README.md           # 项目架构、协议、启动与测试说明
├── common/             # 项目私有前后端同构代码（规则引擎、MsgType >= 100 扩展协议）
├── server/             # 项目权威服务端入口（组合复用 server/src/index.js 的 createBattleServer）
├── client/             # 项目 WebGPU 客户端逻辑（调用 /LastDance/src/... 与 /shared/...）
├── RawAssets/          # 原始未压缩源资产（美术源文件、PNG/TGA/FBX 等，不参与运行时加载）
├── Assets/             # 离线处理后的运行期资产（KTX2/GLB/材质/场景/索引清单，供客户端 VFS 加载）
├── Saved/              # 项目级本地持久化数据（编辑器状态、缓存等，列入 .gitignore 不入库）
└── tests/              # 项目规则与联机集成测试
```

> **命名注意**：项目自身的前后端共享目录建议命名为 `common/`（而非 `shared/`），避免通过 `WebServer` 托管时与 OWGE 顶层 `/shared/` 路径冲突。
>
> **本地数据目录（`Saved/`）**：每个项目（含 `projects/<ProjectName>/Saved/` 与内置项目 `LastDance/Saved/`）均保留 `Saved/` 目录用于存放仅属于本机开发/编辑器的持久化数据，已列入 `.gitignore`、不参与运行时打包。当前用于保存 `Saved/editor-state.json`（如上次打开的场景 `lastOpenedScene`），后续可扩展相机书签、面板布局与本地缓存等。

### 2.3 项目资产配置规范（`RawAssets/` vs `Assets/`）

为保证开发溯源清晰、运行期显存与带宽可控，每个项目严格区分**源资产目录**与**运行期资产目录**，并**保持两侧子目录与路径结构一一对应**：

| 目录 | 定位 | 存放内容 | 运行时是否加载 |
| :--- | :--- | :--- | :---: |
| **`RawAssets/`** | 原始未加工源资产 | 原始 PNG/JPG/TGA 贴图、高模/FBX 源文件、图集制作说明等 | **否** |
| **`Assets/`** | 处理后的运行期资产 | `.ktx2` 压缩纹理（含预烘焙 Mipmap）、`.glb` 模型、`.material.json`、`.wgsl`、`.scene.json`、`.pak` 与 `index.json` | **是（经 VFS）** |

#### 路径匹配示例
```text
projects/ChineseChess/
├── RawAssets/
│   └── textures/
│       └── chinese_chess_chars_512.png     # 原始 PNG 贴图
└── Assets/
    ├── index.json                          # 发布和服务端清单
    └── textures/
        └── chinese_chess_chars_512.ktx2    # 对应路径的 ASTC KTX2 运行期贴图
```

#### 贴图离线压缩命令示例（使用 `utils/KTX`）
- **macOS (`arm64`)**：
  ```bash
  ./utils/KTX/osx/ktx create \
    --format ASTC_4x4_SRGB_BLOCK \
    --generate-mipmap \
    projects/<ProjectName>/RawAssets/textures/example.png \
    projects/<ProjectName>/Assets/textures/example.ktx2
  ```
- **Windows**：
  ```powershell
  .\utils\KTX\win\ktx.exe create `
    --format ASTC_4x4_SRGB_BLOCK `
    --generate-mipmap `
    projects\<ProjectName>\RawAssets\textures\example.png `
    projects\<ProjectName>\Assets\textures\example.ktx2
  ```
  *(注：当前引擎 `KTX2Parser` 支持无超压缩 `KTX_SS_NONE` 的原生 ASTC 4×4/6×6/8×8/10×10（UNORM/SRGB）与未压缩 RGBA8/RGBA16F，详情见 [LastDance/KTX2Parser.md](./LastDance/KTX2Parser.md)。)*

#### 客户端运行期资产加载约定
1. Web 客户端无需预加载全局目录。贴图分档关系只读基础 KTX2 的 [OWGE.streaming](./LastDance/TextureStreaming.md)。
2. 对于直接托管的项目，按路径挂载 HTTP。可选文件用异步存在性查询，必需文件直接经 VFS 读取。
   ```js
   const httpFS = new HttpFileSystem({ baseUrl: '.', label: 'ProjectHttpFS' });
   resources.vfs.mount('/Assets/', httpFS, 10);
   ```
3. 业务代码统一使用 VFS 逻辑路径调用 `ResourceManager` 加载，不手写裸 `fetch`：
   ```js
   const tex = await resources.loadTexture('/Assets/textures/example.ktx2', {
     persistent: true,
   });
   ```

### 2.4 资产管线演进 TODO（Cook 脚本与导入配置）
- [ ] **通用增量 `cook` 脚本**：扫描 `projects/<ProjectName>/RawAssets/`，按文件时间戳/哈希增量调用 `utils/KTX/{win,osx,linux}` 与 `utils/FBX2glTF` 输出到镜像路径 `Assets/`，并**自动生成 `Assets/index.json`**（消除手工维护文件清单与 `size` 的出错风险）。
- [ ] **资产导入配方（`cook.json` / `*.import.json`）**：支持按目录或单文件声明压缩策略（例如 Albedo 用 `ASTC_6x6_SRGB_BLOCK`、Normal Map 强制 `ASTC_4x4_UNORM_BLOCK`、字形/UI 图集用 `ASTC_8x8_SRGB_BLOCK`、是否生成 Mipmap 等），避免人工记忆命令行参数。
- [ ] **多平台纹理格式变体**：针对不支持 ASTC 的 Windows/Linux 桌面显卡，规划 `BC7` 双变体输出或 KTX2 UASTC/BasisU 转码方案，由客户端按 `GPUContext` 能力自动择优加载。
- [ ] **大项目 Git 边界**：小型参考用例（如 `ChineseChess`）可将 `RawAssets/` 与 `Assets/` 一并入库以便开箱运行；中大型项目应仅将 `RawAssets/` 与 `cook` 配方纳入 Git/LFS，`Assets/` 列入 `.gitignore` 由 `cook` 脚本或 CI 统一生成。

---

## 3. 快速运行参考项目（ChineseChess）

```bash
# 终端 1：启动项目权威联机服务器（默认端口 9001）
node projects/ChineseChess/server/index.js

# 终端 2：启动 HTTPS WebServer（局域网跨设备访问 WebGPU + 同源 WSS 代理）
node WebServer/server.mjs --dir projects/ChineseChess --https
```
