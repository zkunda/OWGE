# LastDance GPU Profiler

`GPUProfiler` 是引擎底层无 DOM 依赖的 WebGPU 性能采集模块（[GPUProfiler.js](src/rhi/GPUProfiler.js)），默认关闭，按需开启。在编辑器（Editor）中已自动启用，并将核心模块的 CPU 与 GPU 耗时直接汇总显示在 Scene View 顶部状态栏（`#ed-status`），方便快速判断性能瓶颈所在。

## Scene View 顶部性能信息

- 第一行：`状态 | FPS | CPU 总耗时 (Upd 逻辑更新 · Enc 渲染编码) | GPU 总跨度`
  - **CPU Upd**：单帧场景更新 / PIE 逻辑更新与相机更新耗时（500ms 窗口均值）。
  - **CPU Enc**：单帧 `renderer.beginFrame` + `renderer.render` 编码与提交耗时（500ms 窗口均值）。
  - **GPU**：`GPU span` 滑动窗口均值；设备不支持 `timestamp-query` 时显示 `GPU N/A`。
  - 当总 CPU 或 GPU 耗时 ≥ 10 ms 时高亮预警（琥珀色），≥ 16.6 ms 时高亮告警（红色）。
- 第二行（GPU 时间戳可用时显示）：按管线阶段聚合的核心模块平均耗时（`Scene` / `Anim` / `Particle` / `Cull` / `Shadow` / `GBuf` / `Light` / `Fwd` / `Post`），仅显示当前场景中实际执行的模块。

## 指标口径

- **GPU span**：从首个记录的 Pass 开始到最后一个结束，包含中间间隔，不含首尾以外的上传、查询解析、回读和屏幕呈现。Pass 可能重叠，不能用分项相加代替跨度。
- **CPU encode**：从进入 `DeferredRenderer.render` 到 `queue.submit` 返回，包含提交前的场景准备，不含游戏更新、等待 GPU 或呈现。
- 最近 120 个有效样本按提交顺序保存。重复的 Transform 层、同类粒子 Pass 在同帧求和，按相机编号分列绘制阶段。某帧缺少的阶段不计入该项分位数。
- 相机和阴影视图的统计从裁剪后的 indexed indirect 参数计算。实例按 SubMesh 累加，三角形按 triangle-list 的 `indexCount / 3` 向下取整后乘 `instanceCount`。每帧最多回读 4096 条参数，超出时省略计数区，不影响计时。
- **skipped** 表示回读槽满或 Pass 超限而跳过的帧；**invalid** 表示映射失败或时间戳异常。切换场景、相机数或重新开启会清空历史。

## 接口与实现

```js
const profiler = engine.renderer.profiler;
profiler.setEnabled(true);
// 在后续帧读取，不要等待 GPU
console.log(profiler.snapshot());
profiler.setEnabled(false);
```

`snapshot()` 返回 `latest`、`history`、`stats`、`skipped`、`invalid` 和 `supported`。`stats` 中每项包含 `current`、`avg`、`min`、`max`、`p95`、`p99`、`count`。`latest.passes` 保留逐次记录，`latest.views` 为各视图计数。

`GPUContext` 在适配器支持时请求 `timestamp-query`。`GPUProfiler` 开启后按需创建 `QuerySet`、解析缓冲和三个异步回读槽（每 Pass 占两个索引，最多 512 个 Pass）。每帧末尾先 resolve 和 copy，再提交，最后异步 `mapAsync`，禁止在帧循环中等待回读。关闭时立即停止新采样并保留固定资源池，待渲染器释放或设备丢失后统一销毁。

新增 Pass 时在描述符上设置 `timestampWrites: profiler?.timestamp('名称')`，保证调用位于 `beginFrame` 与 `resolve` 之间。

## 验证和限制

运行 `node --test LastDance/tests/gpu_profiler.test.mjs`。

[WebGPU 时间戳规范](https://www.w3.org/TR/webgpu/#timestamp)规定时间戳单位为纳秒，实际精度受设备和运行环境影响。[Chrome 文档](https://developer.chrome.com/docs/web-platform/webgpu/developer-features)说明默认量化步长为 0.1 ms。对短 Pass 建议放大工作量后比较多帧分布。该接口不能提供硬件占用率、缓存命中率或单次 Draw 的精确耗时。
