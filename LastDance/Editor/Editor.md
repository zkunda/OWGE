# LastDance Editor 架构说明

> **定位**：基于 `LastDance` 原生 WebGPU 渲染管线构建的**一体化原地（In-Place）场景与资源编辑器**。采用单 `GPUContext` + 单 `ResourceManager` + 单 `DeferredRenderer` 宿主模型，支持场景搭建、原地资源编辑（临时预览体隔离，零场景污染）以及同进程共享显存的 Play-In-Editor（PIE）。

---

### 贴图流式加载日志

Electron 中选择 **View → 显示日志**，Web 编辑器点击顶栏 **Log**。面板默认只记录贴图加载错误和升级、降级失败警告。勾选 **贴图流式加载详情** 后，面板还会显示本次会话后续的 LOAD、UPGRADE、DOWNGRADE 和 EVICT，尺寸为实际驻留分辨率，KiB 为纹理数据估算值，卸载时为释放量。面板保留最近 8 条，鼠标悬停可查看完整路径。隐藏面板不改变详情开关，重新打开编辑器默认关闭面板详情。已取消或已失效的请求不记为失败。

### 编辑器日志文件

Electron 主进程把每条 `EditorApp.log()` 消息以及全部贴图流式详情事件（LOAD、UPGRADE、DOWNGRADE、EVICT，不受面板详情开关影响）按时间顺序追加到仓库根目录的 `Saved/Logs/Editor.log`。面板的可见性、详情开关和 8 条上限只影响显示。选择 **View → 打开日志目录** 可直接定位文件。打包版使用 Electron 用户数据目录下的 `Saved/Logs/`。

同日重启继续追加。跨本地日期后的第一条消息会触发归档，例如 `Editor-2026-12-24.log`。已有同名归档时追加编号，保留原文件。正常关闭窗口时等待写入完成。浏览器版只保留面板日志。开发者工具中的独立 console 输出不自动写入文件。

### 项目本地数据目录（`<Project>/Saved/`）

每个项目目录下均维护 `Saved/` 目录（`projects/<ProjectName>/Saved/`，内置演示项目为 `LastDance/Saved/`，均列入 `.gitignore` 不入库），用于按项目隔离存放本地编辑器持久化数据，按需自动创建：

- **`Saved/editor-state.json`**：记录当前项目的本地编辑器状态（通过 `electronAPI.getProjectSavedState()` / `updateProjectSavedState(patch)` 读写）。
  - `lastOpenedScene`：记录上次通过 `Open Scene` 打开的场景信息（`{ diskPath, vfsPath, dir, name, updatedAt }`）。
  - `camera`：关闭编辑器前保存主视口相机的位置与朝向（`{ position, yaw, pitch, target, updatedAt }`），下次打开编辑器时自动恢复。
  - **启动自动恢复**：打开编辑器或切换项目后，若未显式指定启动场景参数（如 `--scene=net_arena`），优先加载当前项目 `Saved/editor-state.json` 中记录的 `lastOpenedScene`；若文件不存在或加载失败，再回退到项目 `defaultScene` 或内置默认场景。
  - 再次打开 `File → Open Scene...` 时，先检查上次打开的目录是否位于当前激活项目的 `projectDir` 内且存在；若不在当前项目内，则以当前项目的 `projectDir` 作为文件选择器的初始目录。

## 1. 目录结构（按编辑类型独立目录）

```text
LastDance/Editor/
├── index.html                        # 编辑器独立入口（与运行时 LastDance/index.html 完全隔离）
├── editor.css                        # 轻量暗色布局样式（零第三方框架）
├── Editor.md                         # 本文档
├── Core/                             # 编辑器公共底座
│   ├── EditorApp.js                  # WebGPU 宿主、ResourceEditor 生命周期、同进程 PIE 宿主
│   ├── ResourceEditor.js             # 原地资源编辑器基类（隐藏原节点 -> 临时预览 -> 退出恢复）
│   ├── OrbitCameraController.js      # 3D 视口相机（Unreal 风格漫游 + Alt/Option 环绕）
│   ├── ViewportGizmos.js             # 基于 Lines3D 的地面网格与世界坐标轴
│   ├── FileIO.js                     # Electron fsAPI/lastdanceFS 与浏览器 File/Blob 统一适配
│   ├── Icons.js                      # 编辑器轻量内联 SVG 图标集（16x16 currentColor）
│   └── UIKit.js                      # 声明式 DOM 面板控件、拖拽调值（Number Scrubbing）与 VirtualList
├── Scene/                            # 场景工作区与 PIE
│   ├── SceneWorkspace.js             # 主场景管理、节点增删/导入 GLB、选中管理
│   ├── ScenePanels.js                # Hierarchy 树与 Instance Inspector
│   └── PiePreviewSession.js          # 默认同进程 PIE（共享显存资产 + 独立 Crashcat KCC 试跑）
└── Animation/                        # 动画资源编辑器 + 迁入的 GLB 工具库
    ├── AnimationResourceEditor.js    # 原地动画与 Root Motion 编辑器（含 3D 轨迹与无损保存 .glb）
    ├── AnimationPanels.js            # 动作搜索列表 + Root Motion Inspector + 底部时间轴
    ├── glb-codec.js                  # 跨端纯 Uint8Array GLB 编解码、裁剪与 patchAnimationExtrasGLB
    ├── glb-core.mjs                  # Node.js 文件读写薄封装
    ├── glb-editor.mjs                # GLB 拆分/检查 CLI 命令行工具
    └── groups.example.json           # 动画分组配置示例
```

---

## 2. 核心设计机制

### 2.1 原地资源编辑（In-Place Resource Edit，零场景污染）
当在 `Scene` 中选中某个对象并点击 **Edit Animation & Root Motion**（或未来任意新资源编辑类型，如 Particle / Material）时，基类 [ResourceEditor.js](./Core/ResourceEditor.js) 自动执行：
1. **隐藏原节点**：调用 `scene.setNodeVisible(targetNodeId, false, true)` 隐藏真实场景节点，不修改其任何变换与动画状态；
2. **同位置生成临时预览对象**：在原节点相同的世界变换 `(pos, rot, scale)` 处创建独立的临时预览体与辅助线（如 Root Motion 3D 轨迹），保留真实场景地形/台阶/光照作为参照；
3. **无损保存并热更新**：修改参数即时生效于临时预览体；保存时调用 `glb-codec.js` 的 `patchAnimationExtrasGLB` 无损更新 `.glb` 的 `animation.extras.rootMotion`（BIN 块零重排透传）；
4. **退出清理与恢复**：销毁临时预览体与辅助线，恢复原节点可见性。

### 2.2 同进程 Play-In-Editor（PIE）

> **分档贴图**：场景编辑和 Prefab 预览期间也启用[贴图流式加载](../TextureStreaming.md)。进入 PIE 时切换调度依据，复用已驻留的贴图分组。Electron 窗口重新获得焦点时刷新本地目录，依据基础文件变更重新解析 KVD。更改材质路径、启用或关闭分档后需重新打开项目。详见链接中的 §3.1。
- `LastDance/index.html` 与 `LastDance/Editor/index.html` 均作为极简 Host，游戏逻辑通过依赖注入接收共享的 `{ gpu, resources, renderer, canvas }`；
- 点击 **▶ Play (PIE)** 时冻结编辑场景，创建独立的 `pieScene` 与物理世界，100% 复用显存中的 Mesh / Texture / Skeleton / Pipeline，秒级启动并立即吃到刚编辑的 Root Motion 内存配置；
- 点击 **■ Stop** 或按 `Esc` 销毁 `pieScene` 与物理世界，瞬间回到编辑态。

### 2.3 扩展新的编辑类型（如 Prefab / Particle / Material）
1. 在 `LastDance/Editor/<NewType>/` 下新建目录（例如 `Editor/Prefab/PrefabResourceEditor.js`）；
2. 继承 `Core/ResourceEditor.js` 实现 `onEnter` / `onUpdate` / `onExit` / `save`；
   - 其中 `PrefabResourceEditor` 在原地位置创建临时 `previewRootNodeId` 并锁定 Hierarchy 作用域：**编辑期内新增的所有对象强制挂接在 `prefabRoot` 子树下**，保存时写回 `*.prefab.json` 并热刷新场景内同源实例，退出时彻底销毁临时预览子树，零场景污染（详见 [ScenePrefabFormat.md](../ScenePrefabFormat.md) 第 8 节）。
3. 在 `Editor/index.html` 中调用 `app.registerResourceEditor(new MyResourceEditor(app))` 并在 `ScenePanels.js` 增加对应入口即可。

---

## 3. 快速修改定位表（改什么去哪找）

| 修改需求 | 核心文件 | 常见联动文件 |
| --- | --- | --- |
| 视口相机操控（漫游 / 环绕 / 缩放 / 平移） | `Core/OrbitCameraController.js` | `Core/EditorApp.js`（注入 `getOrbitTarget` 与全局快捷键） |
| 全局快捷键（`F` 聚焦 / `Esc` 退出）与主循环 | `Core/EditorApp.js` | `Scene/SceneWorkspace.js`、`Core/ResourceEditor.js` |
| 场景对象增删、选中、GLB 导入、世界坐标查询 | `Scene/SceneWorkspace.js` | `Scene/ScenePanels.js` |
| 场景左侧大纲 / 右侧属性面板 | `Scene/ScenePanels.js` | `Core/UIKit.js`、`editor.css` |
| 网格 / 世界坐标轴辅助线 | `Core/ViewportGizmos.js` | `Scene/SceneWorkspace.js` |
| 原地动画 / Root Motion 编辑、轨迹线、无损写回 `.glb` | `Animation/AnimationResourceEditor.js`、`Animation/glb-codec.js` | `Animation/AnimationPanels.js`、`Core/FileIO.js` |
| 同进程 PIE 试跑 | `Scene/PiePreviewSession.js` | `Core/EditorApp.js`（PIE 期间自动禁用编辑器相机） |
| 顶栏按钮 / 布局 / 样式 | `index.html`、`editor.css` | `Core/EditorApp.js` |

---

## 4. 视口交互与开发约定

- **相机操控（统一右键旋转）**：
  - 默认漫游：鼠标右键拖拽原地旋转，`WASD` / `QE` 移动（`Shift` 加速），中键平移，滚轮推拉；
  - 环绕模式：按住 `Alt / Option` + 鼠标右键拖拽围绕选中对象（或最近焦点）环绕，中键平移，滚轮推拉；
  - 聚焦：`F` 键（`e.code === 'KeyF'`）聚焦到当前选中对象或资源编辑器锚点。
- **坐标系约定**：右手坐标系，`+Y` 向上，默认前向 `-Z`（`yaw = 0, pitch = 0` 时朝向 `[0, 0, -1]`）。
- **输入隔离**：所有键盘快捷键需避开 `INPUT / TEXTAREA / SELECT / contentEditable` 以及 `Ctrl/Meta` 系统组合键；PIE 期间通过 `cameraCtrl.enabled = false` 暂停视口控制。
- **资源清理**：任何挂载在 `canvas` 或 `window` 上的事件监听必须在 `dispose()` 中成对移除；原地资源编辑退出时必须彻底销毁临时预览对象并恢复原节点可见性。
- **UI 面板与数字输入框约定**：
  - **数字输入框禁用原生上下箭头 + 支持拖拽调值（Number Scrubbing）**：`input[type="number"].ed-input` 统一隐藏浏览器微调箭头，所有数值字段标题与 `X/Y/Z` 轴名通过 `UIKit.js` 的 `bindNumberScrub()` 支持按住拖动实时修改数值（**向右/向上增加，向左/向下减少；按住 `Shift` 5× 加速，`Alt` 0.2× 微调**）。
  - **紧凑扁平排版与一体化页签**：右侧属性面板采用一体化传统页签（`ObjectProperties` / `SceneSettings`），子页签采用横向无框图标条（内联 SVG 集中维护于 `Core/Icons.js`）；面板内部不套冗余 Group 框，改用 1px `.ed-prop-divider` 分隔，直观基础属性（如 `Position / Rotation / Scale`）不加多余标题。

---

## 5. 启动与测试命令

```bash
# 启动 LastDance Editor（Electron）
npm run editor

# 运行编辑器核心单元测试（glb-codec / ResourceEditor / OrbitCameraController）
node --test LastDance/tests/editor_core.test.mjs
```
