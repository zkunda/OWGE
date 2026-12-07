# LastDance WebServer（移动端打包与本地测试服务）

零第三方依赖的 Node.js 工具，用于将 `LastDance` 引擎打包为纯静态 Web 目录并启动局域网 HTTP/HTTPS 服务，方便在手机浏览器中测试 WebGPU 渲染。

---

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
