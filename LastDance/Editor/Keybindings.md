# LastDance Editor 快捷键配置规范（Keybindings v1）

> **定位**：定义 `LastDance/Editor` 的可配置快捷键体系、冲突检测规则、持久化格式与 Web 设置界面规范。

---

## 1. 键位表示规范（Canonical Chord）

- 修饰键按固定顺序拼接：`CmdOrCtrl` > `Alt` > `Shift`，后接物理键码 `KeyboardEvent.code`（例如 `KeyF`、`KeyW`、`Space`、`Escape`、`Comma`、`Delete`）。
- 示例：
  - `CmdOrCtrl+S`（macOS 为 `⌘S`，Windows/Linux 为 `Ctrl+S`）
  - `CmdOrCtrl+Shift+S`
  - `CmdOrCtrl+Comma`（对应 `CmdOrCtrl+,`）
  - `KeyF`（单键聚焦）
  - `KeyW`（相机前移）
- 仅按修饰键（`Meta` / `Control` / `Alt` / `Shift`）本身不构成有效快捷键。

---

## 2. 作用域与重复键冲突检测

每个快捷键绑定归属一个作用域（`scope`）：
- **`global`**：全局菜单与编辑模式控制（打开/保存场景、打开设置、Play/Stop、退出编辑），与所有作用域冲突。
- **`viewport`**：主视口选中与聚焦操作（聚焦 `F`、删除 `Delete`），在非 PIE 模式下生效。
- **`camera`**：3D 相机漫游移动（`W/S/A/D/Q/E`），按物理键码持续采样。

### 冲突检测规则
1. 当用户为动作 `A` 录制新按键组合 `chord` 时，遍历所有已绑定动作 `B`（`B !== A`）：
   - 若 `B.chord === chord` 且 `A.scope` 与 `B.scope` 存在交集（`global` 与任意作用域相交；同作用域相交；`viewport` 与 `camera` 同处 3D 视口亦视为相交），则判定为**重复键冲突**。
2. 发生冲突时，设置界面禁止静默覆盖，必须明确提示冲突动作名称，并提供三种处理方式：
   - **取消（Cancel）**：保持原绑定不变。
   - **替换并清空冲突项（Replace）**：将 `chord` 赋给 `A`，同时将 `B` 置为未绑定（`""`）。
   - **互换（Swap）**：将 `A` 与 `B` 的按键组合互换。

---

## 3. 默认快捷键清单

| Action ID | 名称 | 默认快捷键 | 作用域 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `editor.openScene` | Open Scene | `CmdOrCtrl+O` | `global` | 打开 `*.scene.json` |
| `editor.saveScene` | Save Scene | `CmdOrCtrl+S` | `global` | 保存场景或当前原地编辑资源 |
| `editor.saveSceneAs` | Save Scene As | `CmdOrCtrl+Shift+S` | `global` | 场景另存为 |
| `editor.settings` | Settings | `CmdOrCtrl+Comma` | `global` | 打开快捷键设置面板 |
| `editor.playToggle` | Play / Stop (PIE) | `CmdOrCtrl+P` | `global` | 切换同进程 PIE 试跑 |
| `editor.exitMode` | Exit Edit / Stop PIE | `Escape` | `global` | 退出原地资源编辑或停止 PIE |
| `viewport.focus` | Focus Selected | `KeyF` | `viewport` | 相机聚焦选中对象 |
| `viewport.delete` | Delete Selected | `Delete` | `viewport` | 删除当前选中场景对象 |
| `camera.moveForward` | Camera Forward | `KeyW` | `camera` | 相机向前移动 |
| `camera.moveBackward` | Camera Backward | `KeyS` | `camera` | 相机向后移动 |
| `camera.moveLeft` | Camera Left | `KeyA` | `camera` | 相机向左平移 |
| `camera.moveRight` | Camera Right | `KeyD` | `camera` | 相机向右平移 |
| `camera.moveUp` | Camera Up | `KeyE` | `camera` | 相机垂直上升 |
| `camera.moveDown` | Camera Down | `KeyQ` | `camera` | 相机垂直下降 |

---

## 4. 持久化与菜单入口

- **菜单入口**：Electron 主菜单 `Edit` → `Settings...`（快捷键 `Cmd/Ctrl+,`），在窗口内弹出 Web 快捷键配置面板。
- **存储格式**：仅将偏离默认值的差量保存至 `localStorage`（键名：`lastdance.editor.keybindings.v1`），格式为 `{ "version": 1, "overrides": { "<actionId>": "<chord>" } }`，支持一键恢复默认（Reset All）。
