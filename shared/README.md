# OWGE Shared Modules (Client ↔ Server)

> **定位**：存放 `LastDance`（Electron / WebGPU 浏览器客户端）与 `server`（Node.js 权威战斗服）共同引用的**纯 JavaScript 原生 ESM** 模块。

## 约束
1. **零平台依赖**：本目录下所有代码严禁依赖 DOM、WebGPU、`window`、`document` 或 Node.js 专属内置模块（`node:fs`、`node:net` 等），确保在浏览器与 Node.js 中行为完全一致。
2. **零构建直连**：保持原生 ESM 相对路径导入，无需打包器即可同时兼容：
   - **Electron (`file://`)**：`LastDance/src/*/*.js` 通过 `../../../shared/...` 直接访问。
   - **WebServer (`dist` / `live`)**：`WebServer/pack.mjs` 自动将 `shared/` 复制到 `WebServer/dist/shared/`；`WebServer/server.mjs` 在 `live` 模式下自动将 `/shared/*` 映射至本目录。
   - **Node.js (`server/` 与 `LastDance/tests/`)**：直接通过相对路径 `import`。
3. **零二次封装**：`thirdparty/` 下的底层库（`crashcat.js`、`navcat.js`）由客户端和服务端业务代码直接导入原生 API 使用。

## 目录结构
```text
shared/
├── thirdparty/
│   ├── crashcat.js    # Crashcat 0.0.5 + mathcat 0.0.13 3D 碰撞/物理库（已就位）
│   └── navcat.js      # Navcat 0.4.1 + blocks + mathcat 0.0.12 导航寻路库（已就位）
├── protocol/          # 二进制网络协议编解码（规划）
└── combat/            # 共享单位配置与基础判定（规划）
```
