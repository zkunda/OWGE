# LastDance 实体组件与黑板通信架构（`EntityBlackboard` v1）

> **定位**：定义 `LastDance`（WebGPU GPU-Driven 引擎）的**实体装配、跨模块通信与逻辑驱动渲染**标准。核心哲学是 **“配置像 Component，运行走 System + Sliced Blackboard”**——放弃传统商业引擎中基于 `GetComponent()` 搜寻兄弟节点的隐式耦合模式，将高频能力内置成零合批打断的标准高速公路，同时为个性化玩法与 Shader 留出干净的扩展口。与 [ARCHITECTURE.md](./ARCHITECTURE.md)、[ScenePrefabFormat.md](./ScenePrefabFormat.md)、[AnimSM.md](./AnimSM.md) 和 [MaterialFormat.md](./MaterialFormat.md) 保持一致。

---

## 1. 核心设计哲学

1. **配置层用 `components`，运行层用 `System + Blackboard`**：
   - `*.prefab.json` / `*.scene.json` 继续使用扁平的 `components: { mesh, animation, kcc, ... }` 声明资产与初始配置，对人类、编辑器和 AI 都极度直观。
   - **但运行时严禁引入 `getComponent()` / 搜寻 sibling 节点**：不存在一坨互相引用、执行顺序随机的 OOP 兄弟组件对象。
2. **高频能力内置成标准骨架，10% 特殊需求留扩展口**：
   - 与其像商业通用引擎那样把一切散装成积木（让开发者自己写组件改材质、顺手打碎 GPU Instancing 合批），`LastDance` 直接内置高频标准通道：GPU 4 路动画混合 + Root Motion、标准视觉切片 `bb.visual`（映射 `SceneNode.custom0/1` 与 Overlay Multi-Pass）、确定性帧序管线。
   - 个性化需求则通过 `*.animSM.js` 自定义函数、`ShaderAssembler` 的 WGSL Hook、材质 `extraPasses` 以及自定义 Blackboard 切片自由扩展。
3. **单写多读（SWMR）防“上帝对象”**：
   - 每个实体持有按领域划分的**切片化黑板（Sliced Blackboard）**；每个切片仅允许一个合法写入者（Single Writer），其余系统只读（Multiple Readers），彻底杜绝多模块互相覆盖字段的玄学 Bug。

---

## 2. 实体切片化黑板模型（`entity.bb`）

### 2.1 三类数据的严格边界

| 数据类型 | 归属位置 | 规则与示例 |
| :--- | :--- | :--- |
| **私有内部状态** | 各模块/类自己的 `this` | 仅自身使用的中间状态，**绝不进 Blackboard**（如 `AnimSM` 里的 `this.attackBuffer`、局部计时器）。 |
| **持久共享状态** | `entity.bb.<slice>` | 连续多帧被多个系统消费的公开状态（如 `bb.locomotion.speed`、`bb.combat.hp`、`bb.visual.hitFlash`）。 |
| **瞬态事件 / 请求** | `entity.bb.events` | 一次性发生的动作或命令，**绝不写成需要手动清零的持久标志位**（如 `'hitbox_on'`、`'footstep'`、`'consume_stamina'`、`'damaged'`）。 |

### 2.2 标准切片结构

```js
entity.bb = {
  // 1. 移动与物理切片 —— 单写者：KCC / 移动控制器
  locomotion: {
    speed: 0,                  // 水平速率 (m/s)
    velocity: [0, 0, 0],       // 世界速度向量
    isGrounded: true,          // 是否着地
    moveDir: [0, 0],           // 期望移动方向 (XZ)
  },

  // 2. 动画切片 —— 单写者：AnimSM
  anim: {
    activeState: 'locomotion', // 当前主状态名
    rootMotionVel: [0, 0, 0],  // 本帧合成的世界空间 Root Motion 瞬时速度
    useGravity: true,          // 是否沿用 KCC 重力
  },

  // 3. 视觉表现切片 —— 玩法按需写字段，RenderSyncSystem 统一消费同步到 GPU
  visual: {
    hitFlash: 0.0,             // [0..1] 受击闪白
    dissolve: 0.0,             // [0..1] 溶解消散
    emissiveBoost: 0.0,        // [0..1] 蓄力/高亮自发光倍率
    rimIntensity: 0.0,         // [0..1] 菲涅尔边缘光强度
    tint: [1, 1, 1, 1],        // RGBA 染色（中毒/冰冻偏色）
    overlays: {},              // 动态 Multi-Pass 覆层字典：{ shield: '/materials/shield.material.json' | null }
    materialOverrides: {},     // 低频局部换材质：{ Sword: '/materials/fire_sword.material.json' }
    hiddenParts: [],           // 低频局部隐藏部位名列表
  },

  // 4. 业务自定义切片（按需挂载，互不污染引擎核心）
  // combat:  { hp: 100, maxHp: 100, isStaggered: false },
  // stamina: { current: 100, max: 100, exhausted: false },
  // climb:   { onWall: false, wallNormal: [0, 0, 1] },

  // 5. 实体级轻量事件总线（同帧同步派发）
  events: EventBus,
};
```

### 2.3 新增功能的扩展规范（开闭原则）
以新增“翻滚 + 耐力条”功能为例，全程零 `GetComponent`：
1. **新增切片**：`StaminaSystem` 为拥有耐力的实体挂载 `entity.bb.stamina = { current: 100, max: 100 }`，负责自然恢复，并监听 `bb.events.on('consume_stamina', cost => ...)`；
2. **消费端可选链兜底**：`PlayerChild.animSM.js` 的 `pullInputs(bb, dt, sm)` 通过 `bb.stamina?.current ?? 100` 读取（即便某个 NPC 没挂 `stamina` 切片也能正常运行不报错），并在翻滚 `onEnter` 里 `bb.events.emit('consume_stamina', 25)`；
3. **UI 消费**：直接读取 `bb.stamina.current / bb.stamina.max`。

### 2.4 分配边界与性能约束（严禁对纯静态物体滥用 Blackboard）
1. **按需分配，纯静态物体不建 `EntityBlackboard`**：
   - 场景中大量静态建筑、墙体、地形、植被与装饰物只需保留轻量 `SceneNode`（及可选静态碰撞体），**严禁为纯静态对象分配 `EntityBlackboard`**，避免无意义的堆内存占用、GC 扫描与 System 注册开销。
   - 仅当实体具备跨模块动态交互（如 `AnimSM`、KCC、AI、战斗数值、动态受击/溶解表现）时，才按需创建并绑定 `EntityBlackboard`。
2. **静态配置参数与运行期动态状态分流**：
   - Spawn 期读取的一次性只读配置（如 KCC 加速度上限、阵营、警戒半径、巡逻路径 ID）应直接写入对应 System 内部或紧凑数组，**无需每帧回读 Blackboard**；
   - `EntityBlackboard` 仅用于跨系统共享的**高频动态状态**（如 `bb.locomotion.speed`、`bb.visual.hitFlash`）与**瞬态事件**（`bb.events`）。
3. **固定切片形状，零热路径查表**：
   - 切片字段保持固定对象结构，运行期直接偏移读取（如 `bb.locomotion.speed`），避免在每帧热路径用动态字符串 key 查表或分配临时对象。

---

## 3. 逻辑控制渲染与 Multi-Pass 架构（`bb.visual` + `RenderSyncSystem`）

为解决真实开发中“业务频繁控制渲染效果，却不想打碎 GPU Instancing 合批”的矛盾，渲染控制按**固有风格**与**运行期动态状态**分流：

### 3.1 固有风格化 Multi-Pass → `*.material.json` 的 `extraPasses`
适用于卡通反面扩边描边（Inverted Hull Outline）、穿墙 X-Ray 剪影、毛发 Shell 等**材质固有表现**：
- 直接声明在 [MaterialFormat.md](./MaterialFormat.md) 的材质中（精确到 SubMesh 粒度），逻辑层无需感知；
- 在 [RenderPasses.js](./src/render/RenderPasses.js) 录制 `GPURenderBundle` 时，带 `extraPasses` 的 `DrawBucket` **直接复用主桶已经算好的 `visibleInstanceIds` 与 `indirectArgs`** 切 Pipeline 重发 `drawIndexedIndirect`，实现**零额外 `SceneNode`、零额外 Culling、零额外骨骼计算**。

### 3.2 动态逐实例效果 → `bb.visual` + `RenderSyncSystem`（零材质克隆、零合批打断）
适用于受击闪白、溶解、中毒染色、蓄力发光、护盾外壳等**玩法实时驱动的效果**：
- **高频标量/颜色参数（`hitFlash / dissolve / emissiveBoost / rimIntensity / tint`）**：
  - 严禁克隆 `Material` 实例；
  - `RenderSyncSystem` 在帧末仅对 `dirty` 实体用 `pack4x8unorm` 将 4 路 `[0..1]` 效果压入 [SceneNodeSchema](./src/rhi/StructSchema.js) 预留位 `custom0: u32`，将 `tintRGBA` 压入 `custom1: u32`，走既有 `NodePatchCS` 上传；
  - `ShaderAssembler` 的 Hook 在片段着色器直接 `unpack4x8unorm(node.custom0)`——**同屏数百角色各自闪白/溶解/蓄力，仍归属同一个 `DrawBucket`，1 次间接绘制全部画完**。
  - *未来平滑扩容*：若单实体未来需要超过 8 字节的高精度自定义参数或 BlendShape 权重，可将 `custom0` 升级为指向独立 `VisualDataBuffer` 的下标，上层 `bb.visual` 写入代码零修改。
- **动态 Multi-Pass 覆层（`bb.visual.overlays`）**：
  - 适用于护盾能量罩、冰冻冰壳、选中高亮等临时全角色叠加层；
  - 按命名槽位管理（如 `overlays.shield`、`overlays.freeze`），多 Buff 并存互不踩踏；
  - `RenderSyncSystem` 将激活的覆层同步为 `ForwardTransparentPass` 的轻量 Overlay 绘制项，**共享同一 `nodeId` 的 `mesh` 与 `skinOffset`**，一套护盾材质通用于全游戏所有角色，杜绝材质组合爆炸。

---

## 4. 确定性帧内 System 执行管线

彻底告别 Unity/UE 组件 `Update()` 顺序不确定的问题，所有实体在同一帧内严格按以下单向流水线推进：

```text
1. Input / NetReceiveSystem  ──► 写入控制意图 / 网络快照至 entity.bb
2. Gameplay / BuffSystems    ──► 更新业务切片 (combat / stamina) 与 bb.visual
3. AnimSMSystem              ──► pullInputs(entity.bb) -> 推进状态机/Montage -> 写入 bb.anim.rootMotionVel & 派发 Notifies
4. PhysicsKCCSystem          ──► 读取 bb.anim.rootMotionVel 解算 Crashcat KCC -> 写回 SceneNode 变换与 bb.locomotion
5. RenderSyncSystem          ──► 消费 dirty 的 bb.visual -> 打包 custom0/1、更新 Overlay 列表与局部显隐
6. GPU Frame (Compute+Render)──► PatchNodesCS -> AnimSampleCS -> AnimHierarchyCS -> TransformUpdate -> Culling -> Shadow/GBuffer/Forward
```

---

## 5. 与现有系统的天然协同

- **与 `AnimSM` 协同**：`AnimSM` 已原生具备 `bindSource(source)` 与 `onEvent`，直接执行 `animSM.bindSource(entity.bb)` 并将 `onEvent` 转发给 `entity.bb.events` 即可零改动对接；
- **与网络同步（`NetClientArchitecture.md`）协同**：`entity.bb` 切片天然就是可序列化的精简实体快照，远端客户端收到状态后由本地 `AnimSMSystem` 与 `RenderSyncSystem` 自动还原一致的动作与视觉特效；
- **与编辑器调试协同**：原地编辑某个子系统（如 `AnimSM`）时，无需构造整套真实兄弟组件，只需提供一份模拟的 `entity.bb` 即可独立运行。

---

## 6. 演进路线 TODO

- [ ] **Phase 1（`EntityBlackboard` 轻量核心）**：实现 `LastDance/src/scene/EntityBlackboard.js`（`createBlackboard`、极简 `EventBus`、`markVisualDirty`）与单测。
- [ ] **Phase 2（`RenderSyncSystem` 与 `custom0/1` 解包）**：实现 `pack4x8unorm` 写 `NodePatch.custom0/1`，在默认 PBR Shader Hook 中提供 `engine_unpackVisualParams(node)` 辅助函数。
- [ ] **Phase 3（Multi-Pass 管线落地）**：在 `MaterialStore` / `RenderPasses.js` 中补齐材质 `extraPasses`（复用主桶 Indirect）与 `scene.setOverlayMaterial(nodeId, slot, mat)`。
