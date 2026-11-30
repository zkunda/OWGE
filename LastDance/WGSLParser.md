# LastDance `.wgsl` Shader Hook 解析与加载器设计（`WGSLParser`）

> **定位**：定义 `LastDance` 材质引用的单文件 `.wgsl` Hook 格式规范、静态安全校验规则、运行期 5 段式拼接机制（[ShaderAssembler.js](./src/render/ShaderAssembler.js)）以及 VFS 异步加载缓存（[ResourceManager.loadShader](./src/resource/ResourceManager.js)）。

---

## 1. 核心理念：引擎锁死骨架 + `.wgsl` 仅写 Hook

为避免自定义 Shader 破坏四层 BindGroup 硬件契约、WebGPU 内存对齐或跨浏览器 `GPURenderBundle` 校验，材质指向的 `.wgsl` 文件**不是完整着色器**，而是一个纯 Hook 片段文件：

- **引擎自动拼接**：结构体定义（由 `StructSchema` 生成）、`@group(0..3)` 资源绑定、默认采样与工具函数、骨骼蒙皮（`engine_skinVertex`）、主入口（`vs_main` / `fs_main` / `fs_shadow`）及 Thin G-Buffer 编码输出；
- **`.wgsl` 文件只写**：可选的 `user_vertex`、可选的 `user_fragment` 以及私有辅助函数/常量。

---

## 2. `.wgsl` 文件契约

### 2.1 可选 Hook 签名
两个 Hook 均为可选，缺失任意一侧时 `ShaderAssembler` 自动补齐默认转发：

```wgsl
// 1. 顶点 Hook（在骨骼蒙皮之后、worldMatrix 变换之前执行，主相机与 Shadow Pass 自动同步）
fn user_vertex(in : VertexInput, node : SceneNode, instanceIdx : u32) -> VertexSurface {
    var surf = default_vertex(in);
    // 修改 surf.localPos / surf.localNormal / surf.localTangent / surf.uv / surf.worldOffset
    return surf;
}

// 2. 片元 Hook（仅输出线性空间物理属性，禁止直接做光照或操作 G-Buffer）
fn user_fragment(in : VertexOut, mat : MaterialData) -> SurfaceOutput {
    var surf = default_fragment(in, mat);
    // 修改 surf.albedo / surf.alpha / surf.normalWS / surf.metallic / surf.roughness / surf.ao / surf.emissive
    return surf;
}
```

### 2.2 内置可直接使用的上下文（无需声明）
- **Uniforms**：`uEngine`（`time` / `deltaTime` / `frameId`）、`uScene`（`sceneTime` / `gravity` / `windDirAndSpeed` / `ambient`）、`uView`（相机矩阵与世界位置）、`uMaterial`（同传入参数 `mat`）。
- **贴图采样封装**：
  - 片元：`sampleAlbedo(uv)`、`sampleNormal(uv)`、`sampleMR(uv)`、`sampleEmissive(uv)`、`sampleCustomTex0(uv)`、`sampleCustomTex1(uv)`
  - 顶点/显式 Mip：`sampleAlbedoLod(uv, lod)`、`sampleCustomTex0Lod(uv, lod)`、`sampleCustomTex1Lod(uv, lod)`
- **工具函数**：
  - `engine_transformUV(uv, mat)`：按 glTF `KHR_texture_transform` 顺序执行 `scale → rotation → offset`；
  - `engine_applyNormalMapScaled(in, tangentNormal, normalScale)` / `engine_applyNormalMap(in, tangentNormal)`；
  - `default_vertex(in)` / `default_fragment(in, mat)`。

### 2.3 静态禁用检查（`ShaderAssembler.validateHookCode`）
在 `loadShader` 加载期与 `buildSurfaceShader` 拼接期均会执行正则拦截，以下声明直接抛错：
- `@vertex`、`@fragment`、`@compute`
- `@group(...)`、`@binding(...)`
- `var<storage...>`、`var<uniform...>`
- 重定义引擎主入口 `fn vs_main` / `fn fs_main` / `fn fs_shadow`
- 使用保留前缀 `fn engine_*`

---

## 3. 单文件 `.wgsl` 解析与多 Pass 拼接流程

1. **去注释检测（`ShaderAssembler.stripComments`）**：先剥离 `/* ... */` 与 `// ...` 注释，再用 `/\bfn\s+user_vertex\b/` 与 `/\bfn\s+user_fragment\b/` 判断文件定义了哪些 Hook，避免注释掉的代码触发误判。
2. **缺失 Hook 补齐**：
   - 未定义 `user_vertex` → 自动追加 `hook_vs_default`（转发至 `default_vertex(in)`）；
   - 需要片元逻辑（`passMode === 'gbuffer'` 或 `alphaMode === 'mask'`）且未定义 `user_fragment` → 自动追加 `hook_fs_default`（转发至 `default_fragment(in, mat)`）。
3. **Pass 派生**：
   - `gbuffer` Pass：调用 `user_fragment`，若 `alphaMode === 'mask'` 则插入 `if (surf.alpha < uMaterial.alphaCutoff) { discard; }`，随后将法线八面体压缩写入 Thin G-Buffer；
   - `shadow` Pass（不透明）：生成空 `@fragment fn fs_shadow() {}`（`targets: []`，兼容 Safari/WebKit `GPURenderBundle` 校验）；
   - `shadow` Pass（`alphaMode === 'mask'`）：调用 `user_fragment` 执行 `alphaCutoff` 丢弃。
4. **分段行号映射**：`assembleSections()` 记录每段（`structs` / `math` / `bindings` / `helpers` / `hook_wgsl` / `entry`）的起止行号，编译报错时可精确反查到用户 `.wgsl` 的原始行号。

---

## 4. VFS 加载、缓存与管线变体联动

- **内置默认 PBR**：`ResourceManager` 初始化时自动将 `"/engine/shaders/pbr.wgsl"` 挂载到内置 `MemoryFileSystem`（`/engine/`，优先级 `-100`）；开发期高优先级 Overlay（如 `ElectronLocalFileSystem`）可直接覆盖。
- **`ResourceManager.loadShader(logicalPath)`**：
  - 按规范化 VFS 路径缓存于 `_shaderCache`，并发请求通过 `_pendingShaderLoads` 合并；
  - 读取文本后立即执行 `validateHookCode()` 快速失败；
  - 返回 `{ id: normPath, path: normPath, code }`。
- **管线变体缓存（[DeferredRenderer._resolveSurfaceVariant](./src/render/DeferredRenderer.js)）**：
  - 同一份 `.wgsl` 文件不绑定写死的剔除、镂空或蒙皮状态；
  - 渲染器按 `(shaderPath, alphaMode, doubleSided, skinned, passMode)` 组合键自动派生并缓存对应的 `GPURenderPipeline`，实现一份 `.wgsl` 同时复用于静态、蒙皮、双面与 Alpha Mask 材质。
