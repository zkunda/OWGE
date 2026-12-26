# LastDance WebServer（移动端打包与本地测试服务）

零第三方依赖的 Node.js 工具，用于将 `LastDance` 引擎打包为纯静态 Web 目录并启动局域网 HTTP/HTTPS 服务，方便在手机浏览器中测试 WebGPU 渲染。

---

## 分档资产和可选 Batch

按 [AssetPipeline.md](../AssetPipeline.md) 发布分档 KTX2。带哈希的索引留在服务端用于白名单和缓存，客户端直接挂载 HTTP，不在启动时下载索引。纯静态 GET 可在无索引目录运行。以下命令从仓库根目录运行，替换示例项目名。打包会重建 WebServer/dist，使用 LastDance 原有入口和指定项目的 Assets。

```bash
node WebServer/pack.mjs --assets projects/Example/Assets --batch
node WebServer/server.mjs --dir dist --batch --production
```

- 打包时 `--batch` 在 manifest 中开启客户端批量读取，启动服务时同名选项开启 `POST /api/assets/batch`。两端均默认关闭。无 Batch 的静态托管只需省略两个开关。自建 HttpFileSystem 可直接传入 `manifest.httpAssets.batch`。打包器仅在存在服务端清单时生成发布摘要 `revision` 并开启 Batch，基础图和材质用摘要匹配版本，增量用 KVD 中的文件哈希。内容校验需要 Web Crypto，使用 HTTPS 或 localhost。
- 发布时可重复传入 `--boot=/Assets/.../textureA.ktx2` 指定首包文件。指定 `--assets` 时默认不将其他文件打入 Pak。无哈希的旧版内置目录保留原打包流程。
- `--production` 仅对路径和 `?v=<hash>` 均匹配启动时资产清单的静态文件启用长期缓存。更新发布目录后重启服务。开发默认 `no-store`。
- [批量协议](../LastDance/TextureStreaming.md) 请求体为 `{"files":[{"path":"/Assets/a.ktx2","hash":"…"}]}`。单次最多 64 项、每项 64 KiB、合计 512 KiB。每帧为三个小端 uint32（请求下标、状态、长度）及载荷，允许乱序返回。仅未完成项回退 GET。缓存命中和回退计数可查 `resources.httpFS?.batch?.stats`。

## 目录结构

- `pack.mjs`：将 `../LastDance/index.html` 与 `../LastDance/src/` 打包输出到 `WebServer/dist/`（自动剔除测试与开发文件，并为画布补充 `touch-action: none` 触控支持）。
- `server.mjs`：支持 HTTP 与 HTTPS 的静态资源服务器，内置 `/shared/` 与 `/LastDance/` 回退挂载（便于独立外部项目通过 `--dir` 直接引用引擎）以及同源 `/ws` WebSocket 反向代理，并自动打印本机与局域网 IP 访问地址。
- `dist/`：打包产物目录（已在 `.gitignore` 中忽略，可直接整体拷贝到任意静态服务器）。
- `certs/`：开启 `--https` 时自动生成的自签名 SAN 证书（已在 `.gitignore` 中忽略）。

---

## 常用命令

在仓库根目录执行：

```bash
# 1. 仅打包引擎到 WebServer/dist/
npm run web:pack

# 2. 打包并启动 HTTPS 服务（推荐：手机局域网直连访问 WebGPU）
npm run web:https

# 3. 打包并启动 HTTP 服务（适合本机 localhost 或 Android USB adb reverse）
npm run web:serve
```

自定义参数示例：

```bash
# 直接调试 LastDance 源码目录（免打包，改完源码直接手机刷新）
node WebServer/server.mjs --dir live --https --port 8443

# 若电脑切换 Wi-Fi 导致局域网 IP 变化，可重建 HTTPS 证书
node WebServer/server.mjs --pack --https --regen-cert

# 托管独立外部项目（如 projects/ChineseChess），同时自动挂载 /LastDance/ 与 /shared/，并开启 /ws 反向代理
node WebServer/server.mjs --dir projects/ChineseChess --https --ws-host 127.0.0.1 --ws-port 9001
```

---

## 独立项目托管与同源 WSS 反向代理

- **引擎与共享目录回退挂载**：当使用 `--dir <外部项目目录>` 启动时，若请求路径在项目根目录中不存在，且以 `/LastDance/` 或 `/shared/` 开头，`server.mjs` 会自动安全回退映射到仓库对应的 `LastDance/` 与 `shared/` 目录，外部项目无需将代码混入引擎目录即可直接 `import '/LastDance/src/...'`。
- **同源 `/ws` WebSocket 反向代理**：`server.mjs` 原生监听 HTTP/HTTPS `upgrade` 事件，将 `/ws` 透明转发至本地游戏服务器（默认 `127.0.0.1:9001`，可通过 `--ws-host` / `--ws-port` 自定义）。
  - 在局域网跨设备 HTTPS 联机场景下，移动端/iPad 只需在 `8080` 端口信任一次自签名证书，`NetClient` 自动连接同源 `wss://<host>:8080/ws`，避免跨端口自签名 WSS 被浏览器静默拒绝。

---

## 手机端测试 WebGPU 的注意事项

现代手机浏览器（Android Chrome / iOS Safari）要求 **Secure Context** 才会暴露 `navigator.gpu`（WebGPU）：

1. **局域网 Wi-Fi 直连（推荐）**：使用 `npm run web:https`，手机打开控制台输出的 `https://<局域网IP>:8080/`，首次访问确认信任自签名证书即可。
2. **Android USB 线连接**：使用 `npm run web:serve` 后执行：
   ```bash
   adb reverse tcp:8080 tcp:8080
   ```
   然后在手机 Chrome 直接访问 `http://localhost:8080/`（`localhost` 默认视为安全上下文，无需证书）。
3. **部署到外部空间**：直接把打包生成的 `WebServer/dist/` 目录上传到支持 HTTPS 的静态托管平台或测试服务器即可。
