# OWGE Agent Guide

- **离线资产加工**：处理 `projects/*/RawAssets/` 下模型、动画、贴图与材质时，先阅读 [AssetPipeline.md](./AssetPipeline.md) 并严格按其目录结构、CLI 命令与验收清单执行。
- **架构与规范索引**：
  - 顶层结构与项目约定：[README.md](./README.md)
  - 材质格式 `*.material.json` v1：[LastDance/MaterialFormat.md](./LastDance/MaterialFormat.md)
  - KTX2 贴图支持格式：[LastDance/KTX2Parser.md](./LastDance/KTX2Parser.md)
  - GLB 解析与 `externalAnimations`：[LastDance/GLBParser.md](./LastDance/GLBParser.md)
- **项目隔离**：具体业务与游戏资产放在 `projects/<ProjectName>/`，不要将业务代码混入 `LastDance/`、`server/` 或 `shared/`。
