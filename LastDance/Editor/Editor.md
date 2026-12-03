# LastDance Editor 架构说明

> **定位**：基于 `LastDance` 原生 WebGPU 渲染管线构建的**一体化原地（In-Place）场景与资源编辑器**。采用单 `GPUContext` + 单 `ResourceManager` + 单 `DeferredRenderer` 宿主模型，支持场景搭建、原地资源编辑（临时预览体隔离，零场景污染）以及同进程共享显存的 Play-In-Editor（PIE）。

---

## 1. 目录结构（按编辑类型独立目录）

```text
LastDance/Editor/
├── index.html                        # 编辑器独立入口（与运行时 LastDance/index.html 完全隔离）
├── editor.css                        # 轻量暗色布局样式（零第三方框架）
├── Editor.md                         # 本文档
├── Core/                             # 编辑器公共底座
│   ├── EditorApp.js                  # WebGPU 宿主、ResourceEditor 生命周期、同进程 PIE 宿主
│   ├── ResourceEditor.js             # 原地资源编辑器基类（隐藏原节点 -> 临时预览 -> 退出恢复）
│   ├── OrbitCameraController.js      # 3D 视口轨道相机
│   ├── ViewportGizmos.js             # 基于 Lines3D 的地面网格与世界坐标轴
│   ├── FileIO.js                     # Electron fsAPI/lastdanceFS 与浏览器 File/Blob 统一适配
│   └── UIKit.js                      # 声明式 DOM 面板控件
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
- `LastDance/index.html` 与 `LastDance/Editor/index.html` 均作为极简 Host，游戏逻辑通过依赖注入接收共享的 `{ gpu, resources, renderer, canvas }`；
- 点击 **▶ Play (PIE)** 时冻结编辑场景，创建独立的 `pieScene` 与物理世界，100% 复用显存中的 Mesh / Texture / Skeleton / Pipeline，秒级启动并立即吃到刚编辑的 Root Motion 内存配置；
- 点击 **■ Stop** 或按 `Esc` 销毁 `pieScene` 与物理世界，瞬间回到编辑态。

### 2.3 扩展新的编辑类型（如 Particle / Material）
1. 在 `LastDance/Editor/<NewType>/` 下新建目录；
2. 继承 `Core/ResourceEditor.js` 实现 `onEnter` / `onUpdate` / `onExit` / `save`；
3. 在 `Editor/index.html` 中调用 `app.registerResourceEditor(new MyResourceEditor(app))` 并在 `ScenePanels.js` 增加对应入口即可。
