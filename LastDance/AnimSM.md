# LastDance Animation State Machine（`*.animSM.js`）设计规范（Draft v1）

> **定位**：为 `LastDance`（WebGPU GPU-Driven 引擎）设计一套 **AI 友好、人类易读、零可视化连线门槛** 的动画状态机系统（Animation State Machine）。以 **纯 JS 扁平类资产（无 `import`、无 `extends`）+ 构造期依赖注入（`Cond / Blend / Sync / sm`）+ VFS/Pak 原生零改码动态加载 + CPU Blend Stack 多路混合 + GPU 4 路按需采样** 为核心，与 [AnimationSystem.md](./AnimationSystem.md)、[ResourceManager.md](./ResourceManager.md) 和 [ScenePrefabFormat.md](./ScenePrefabFormat.md) 保持完全一致。

---

## 1. 设计原则

1. **框架固化、AI 填充、人类审校**：
   - 放弃传统“自由连线 DAG 可视化节点编辑器”（蜘蛛网连线对普通用户门槛高，带坐标的图数据也不适合 AI 生成）。
   - 引擎提供固定分层的状态机框架，AI 按本文档契约直接编写 `*.animSM.js`，人类通过扁平代码审阅结构并在编辑器中直接预览/调试。
2. **组合优于继承（无 `import`、无 `extends`）**：
   - `*.animSM.js` 是一个完全独立的纯 JS 类文件，不继承任何引擎基类，不包含任何 `import` 语句。
   - 引擎运行时 `AnimSM` 在实例化蓝图类时，将 `{ Cond, Blend, Sync, sm }` 传入 `constructor`，按文档约定的字段名和方法名（Duck Typing）自动装配。
3. **VFS / Pak 零源码改写动态加载**：
   - `*.animSM.js` 作为标准引擎资产由 `ResourceManager` + `VFS` 统一管理（兼容 Electron 本地文件系统、Web HTTP 与 `.pak` 打包）。
   - 加载期**不修改任何一行源码**，直接通过 `Blob URL`（Node 测试环境走 `data:` URL）动态 `import()`，保留 100% 原始行号与断点堆栈，且天然支持 `revokeObjectURL` 热重载。
4. **扁平低嵌套（人类易分析）**：
   - 上半部分平铺声明表（`static meta` / `params` / `entry` / `states` / `transitions` / `layers` / `notifies`），最多 2 层缩进，一眼看清状态机拓扑；
   - 下半部分平铺命名方法（`pullInputs` 与所有自定义条件/曲线/回调方法），通过方法名字符串引用，彻底消除深层匿名函数嵌套。
5. **函数一等公民 + 热路径零 GC**：
   - 过渡条件（`when`）、过渡曲线（`curve`）、相位同步（`sync`）、播速（`speed`）、分层权重（`weight`）全部函数化，既可调用引擎内置库（`Cond / Blend / Sync`），也可自由编写自定义函数；
   - 运行时上下文对象 `ctx` 与混合槽位在 `AnimSM` 实例内预分配复用，每帧零 GC 分配。

---

## 2. 目录结构规划

```text
LastDance/src/anim/
├── AnimSM.js              # 核心运行时驱动器（状态机、Blend Stack、Montage、Notify、Root Motion 驱动）
├── AnimHelpers.js         # 引擎内置函数库（Cond / Blend / Sync）
├── AnimSMLoader.js        # VFS/Pak 零改码动态加载器（Blob URL / Node data URL + 热重载缓存管理）
├── AnimSMValidator.js     # 静态契约校验器（检查 clip、骨骼、状态可达性、方法名、参数类型）
└── ClipCatalog.js         # 从 .glb 导出极简语义清单（供 AI 编写 *.animSM.js 时作为上下文）
```

---

## 3. `*.animSM.js` 资产契约与完整示例

### 3.1 完整示例（`/Player_Child/PlayerChild.animSM.js`）

```js
// 纯资源脚本：无 import、无 extends，通过文档契约由引擎 AnimSM 驱动

export default class PlayerChildAnimSM {
  // === 1. 静态资产契约（加载期校验 & 骨骼遮罩构建） ===
  static meta = {
    skeleton: '/Player_Child/Player_Child.glb',
    boneMasks: {
      upperBody: { rootBone: 'Spine', includeChildren: true },
    },
  };

  // === 2. 黑板参数（驱动状态机 & 编辑器自动生成调试面板） ===
  params = {
    speed:      { type: 'float',   value: 0, min: 0, max: 8 },
    isGrounded: { type: 'bool',    value: true },
    jump:       { type: 'trigger' },
    attack:     { type: 'trigger' },
    isDrinking: { type: 'bool',    value: false },
  };

  // === 3. 扁平状态表与时间轴事件 ===
  entry = 'locomotion';

  states = {
    locomotion: {
      type: 'blend1d',
      param: 'speed',
      samples: [[0.0, 'Wait_Normal'], [2.0, 'Walk_Fwd'], [5.5, 'Run_Fwd']],
      speed: 'calcMoveSpeed',
      tags: ['ground'],
    },
    jump_start: { clip: 'Jump_Up',   loop: false, tags: ['air'],    onEnter: 'onJumpEnter' },
    fall:       { clip: 'Fall_Loop', loop: true,  tags: ['air'] },
    attack_1:   { clip: 'Slash_01',  loop: false, tags: ['combat'], onExit: 'onAttackExit' },
  };

  notifies = {
    Slash_01: [
      { at: 0.25, call: 'onHitboxOn' },
      { at: 0.48, call: 'onHitboxOff' },
    ],
  };

  // === 4. 构造注入：接收引擎工具集，平铺过渡与分层 ===
  constructor({ Cond, Blend, Sync, sm }) {
    this.sm = sm;
    this.attackBuffer = 0; // 蓝图私有临时状态，不暴露给参数面板

    this.transitions = [
      { fromTag: 'ground', to: 'jump_start', priority: 10, when: Cond.triggered('jump'),    duration: 0.10, curve: Blend.easeOutCubic },
      { from: 'jump_start', to: 'fall',                    when: Cond.exitTime(0.85),       duration: 0.15, curve: Blend.smoothstep },
      { fromTag: 'air',    to: 'locomotion',               when: Cond.isTrue('isGrounded'), duration: 0.12, sync: Sync.normalized },
      { from: 'attack_1',  to: 'locomotion',               when: 'canCancelAttack',         duration: 0.15, curve: 'attackCancelCurve' },
    ];

    this.layers = [
      { name: 'upper_drink', mask: 'upperBody', clip: 'Drink_Potion', weight: Blend.dampBool('isDrinking', 0.15, 0.2) },
    ];
  }

  // === 5. 数据来源钩子（运行时自动调用；编辑器接管模式可跳过） ===
  pullInputs(source, dt, sm) {
    if (!source) return;
    sm.set('speed', source.horizontalSpeed ?? 0);
    sm.set('isGrounded', !!source.isGrounded);
    if (source.consumeJump?.()) sm.trigger('jump');
    if (source.consumeAttack?.()) sm.trigger('attack');
  }

  // === 6. 自定义函数区（平铺命名方法，引擎自动绑定 this 调用） ===
  calcMoveSpeed(ctx) {
    const spd = this.sm.get('speed');
    return spd > 5.5 ? spd / 5.5 : 1.0;
  }

  canCancelAttack(ctx) {
    return ctx.normalizedTime >= 0.95
        || (ctx.normalizedTime >= 0.65 && this.sm.get('speed') > 0.3);
  }

  attackCancelCurve(t) {
    return Math.pow(t, 0.6);
  }

  onJumpEnter(ctx)  { this.sm.emit('vfx_jump_dust'); }
  onAttackExit(ctx) { this.attackBuffer = 0; }
  onHitboxOn(ctx)   { this.sm.emit('hitbox_on'); }
  onHitboxOff(ctx)  { this.sm.emit('hitbox_off'); }
}
```

### 3.2 契约字段一览

| 字段 / 方法 | 必填 | 说明 |
| :--- | :---: | :--- |
| `static meta` | 否 | `{ skeleton: string, syncMarkers?: string[], boneMasks?: Record<string, { rootBone: string, includeChildren?: boolean }> }`。`syncMarkers` 声明本状态机私有的 Marker 编号表（下标即整型 ID，如 `['foot_l', 'foot_r']` → `0 / 1`，编译期将 `*.anim.json` 中的名字一次性映射为整型 `Int8Array` O(1) 直查表，调试面板仍显示名称）；`boneMasks` 中 `includeChildren` 默认 `true`，生成 0/1 骨骼遮罩。 |
| `params` | 否 | 黑板参数声明。支持 `type`: `'float' \| 'int' \| 'bool' \| 'trigger' \| 'string'`，可选 `value`（默认值）、`min`、`max`、`options`。 |
| `entry` | **是** | 初始进入的状态名，必须存在于 `states` 中。 |
| `states` | **是** | 扁平状态字典，键为状态名。支持三种类型：`type: 'clip'`（默认，字段 `clip`, `loop=true`）、`type: 'blend1d'`（字段 `param`, `samples: [val, clipName][]`, `loop=true`）与 **`type: 'selector'`**（字段 `clips: string[]`, `select: Function \| string`，进状态时按 `select(ctx)` 返回的剪辑名或下标动态选定本槽位剪辑，避免变体状态爆炸，同时供静态校验与资源预加载）。公共可选字段：`speed`、`startOffset`、`speedMatch`、`distanceMatch`、`driveVelocity`、`driveYaw`、`ignoreRootMotion`、`tags: string[]`、`onEnter`、`onUpdate`、`onExit`。 |
| `syncMarkers` | 否 | 可选的状态机级相位标记覆写表：`{ [clipName]: [{ at: number, name?: string, id?: number }] }`（`at ∈ [0, 1)`）。**推荐直接写在资产侧车 `*.anim.json` 的 `clips.<name>.syncMarkers` 中**（引擎在编译期按 `meta.syncMarkers` 转为整型 ID 并生成每剪辑 `Int8Array` O(1) 查找表）。用于 `Start / Land / Brake → Move` 对齐左右脚相位（`Sync.marker`）与 `Run → Stop` 选脚（`Cond.marker(markerId)`）。 |
| `transitions` | 否 | 过渡规则数组。来源支持 `from: string`、`fromTag: string` 或 `any: true`（任意状态，默认不自切除非 `allowSelf: true`）；目标 **`to`** 支持静态状态名或动态函数/方法名 `(ctx) => stateName`（可选 `toTargets: string[]` 辅助静态可达性检查）；可选 `priority`（默认 `0`，大者优先）、`when`、`duration`（秒，默认 `0.15`）、`curve`（默认 `Blend.linear`）、`sync`（默认 `Sync.reset`）。 |
| `layers` | 否 | 分层叠加数组。每项 `{ name, mask, clip, loop=true, speed=1, weight }`，`mask` 对应 `static meta.boneMasks` 中的遮罩名，`weight` 为数字/函数/方法名（结果钳制在 `[0, 1]`）。 |
| `notifies` | 否 | 按 Clip 名称挂载的时间轴事件表：`{ [clipName]: [{ at: number, call: string \| Function }] }`。`at` 为归一化进度 `[0, 1]`（或当 `unit: 'sec'` 时为秒数）；跨帧越过 `at` 时触发（含循环回绕检测）。 |
| `constructor({ Cond, Blend, Sync, sm })` | 否 | 构造注入引擎工具集与驱动器引用；可用于初始化 `this.transitions`、`this.layers` 及私有字段。 |
| `pullInputs(source, dt, sm)` | 否 | 每帧评估前由 `AnimSM.update(dt)` 调用，将外部玩法对象（KCC/角色控制器/输入系统）的数据映射到黑板参数。 |

> **方法名解析规则**：凡是接受函数的字段（`when` / `curve` / `sync` / `speed` / `weight` / `onEnter` / `onUpdate` / `onExit` / `call`），若传入字符串，引擎在装配阶段自动在蓝图实例上查找同名方法，并以 `script` 为 `this` 调用；找不到时立即抛出明确校验错误。

---

## 4. 引擎内置函数库（`AnimHelpers.js`）与执行上下文 `ctx`

### 4.1 复用上下文对象 `ctx`（热路径零 GC）

所有回调（除 `curve(t)` 外）均接收同一个复用的只读视图 `ctx`：
- `ctx.sm`：当前 `AnimSM` 实例（等价于 `this.sm`）
- `ctx.state`：当前活跃状态名
- `ctx.stateTime`：当前状态已播放秒数
- `ctx.duration`：当前状态代表性时长（秒）
- `ctx.normalizedTime`：当前状态归一化进度（非循环状态钳制在 `[0, 1]`，循环状态为 `stateTime / duration`）
- `ctx.refSpeed`：当前状态经 `blend1d` 加权与节点水平 `localScale` 换算后的参考水平步速（m/s）
- `ctx.playRate`：当前状态本帧实际生效的播放倍率
- `ctx.activeMarkerId` / `ctx.markerPhase`：当前状态最近越过的 `syncMarkers` 整型编号（对应 `static meta.syncMarkers` 下标，无则为 `-1`；调试面板自动通过 `meta.syncMarkers` 还原为可读名称）及区段内进度 `[0, 1)`
- `ctx.dt`：当前帧步长（秒）
- 便捷代理：`ctx.get(name)`、`ctx.set(name, val)`、`ctx.trigger(name)`、`ctx.emit(event, payload)`

### 4.2 内置条件库 `Cond`
| 函数 | 说明 |
| :--- | :--- |
| `Cond.isTrue(name)` / `Cond.isFalse(name)` | 布尔参数真/假判断 |
| `Cond.gt(name, v)` / `Cond.gte(name, v)` / `Cond.lt(name, v)` / `Cond.lte(name, v)` / `Cond.eq(name, v)` | 数值或字符串比较 |
| `Cond.triggered(name)` | 检查 `trigger` 参数是否为真（匹配并实际执行过渡后自动复位为 `false`） |
| `Cond.exitTime(norm = 0.9)` | 当前状态 `normalizedTime >= norm` |
| `Cond.after(seconds)` | 当前状态 `stateTime >= seconds` |
| `Cond.marker(markerId)` | 当前状态激活的 `syncMarkers` 整型编号等于 `markerId`（如 `Run → Stop` 选左/右脚停步 Clip） |
| `Cond.and(...fns)` / `Cond.or(...fns)` / `Cond.not(fn)` | 逻辑组合器 |

### 4.3 内置混合曲线与权重库 `Blend`
| 函数 | 签名 / 说明 |
| :--- | :--- |
| `Blend.linear(t)` | `t`（线性混合） |
| `Blend.instant(t)` | 恒返回 `1`（硬切） |
| `Blend.smoothstep(t)` | `t * t * (3 - 2 * t)` |
| `Blend.easeInQuad(t)` / `Blend.easeOutQuad(t)` / `Blend.easeOutCubic(t)` / `Blend.easeInOutCubic(t)` | 常用缓动曲线 |
| `Blend.dampBool(paramName, fadeInSec, fadeOutSec)` | 有状态权重阻尼工厂：布尔为真时按 `fadeInSec` 平滑升至 `1`，为假时按 `fadeOutSec` 平滑降至 `0`（适合 `layers[].weight`） |
| `Blend.dampFloat(paramName, speed)` | 对浮点参数做指数平滑阻尼 |

### 4.4 内置相位同步与起始偏移库 `Sync`
| 函数 | 签名 / 说明 |
| :--- | :--- |
| `Sync.reset(fromEntry, toState, ctx)` | 返回 `0`（目标状态从头播放，默认；若目标状态配置了 `startOffset` 或 `distanceMatch.mode === 'stop'` 则自动生效） |
| `Sync.offset(seconds)` / `Sync.normalizedOffset(norm)` | 指定固定起始播放偏移（秒数或归一化进度 `[0, 1]`） |
| `Sync.normalized(fromEntry, toState, ctx)` | 按来源状态的归一化小数相位 `fract(fromNorm) * toDuration` 切入（走/跑、步态切换防劈叉） |
| `Sync.marker(fromEntry, toState, ctx)` | 按来源状态的 `syncMarkers` 整型编号（`activeMarkerId` + `markerPhase`）经 `Int8Array` O(1) 对齐目标状态起始时间 |
| `Sync.stopDistance(speedParam, decelParam)` | 按剩余刹停距离 $d_{\text{remain}} = v^2 / (2a)$ 反查停步动画的初始切入时间 |
| `Sync.continue(fromEntry, toState, ctx)` | 保持目标状态上次离开时的时间继续播放 |

### 4.5 标准移动闭环：Play Start Offset / Speed Matching / Distance Matching
1. **Play Start Offset（进场起始时间优先级）**：
   - 过渡规则显式配置非默认 `sync`（如 `Sync.marker` / `Sync.offset`）> 目标状态 `startOffset` > `distanceMatch: { mode: 'stop' }` 自动按剩余刹停距离反查 > 默认 `0`。
2. **Speed Matching（`speedMatch`，适用于匀速循环动作 Walk / Run / Dash）**：
   - 配置 `speedMatch: { param: 'speed', minRate: 0.55, maxRate: 2.2, minSpeed: 0.05 }`；
   - 运行期按 `playRate = clamp(actualSpeed / ctx.refSpeed, minRate, maxRate)` 缩放播速（可与 `speed` 倍率叠乘）。
3. **Distance Matching（`distanceMatch`，适用于非匀速 Start / Stop 动作）**：
   - 依赖 `AnimationResourceStore` 烘焙在 `clip.rootMotionTrack.cumDist` 上的单调累积水平位移曲线，通过 O(log N) 二分查找直接驱动时间轴（无 `cumDist` 时自动安全回退 `1.0x`）：
     - **起步（`mode: 'start'`）**：每帧累加已走距离 `dmDistance += speed * dt`（或读 `distanceParam`）反查 `cumDist`，并以 `[dt * minRate, dt * maxRate]` 限幅保留开头前摇帧；
     - **停步（`mode: 'stop'`）**：入场与每帧按剩余刹停距离 $d_{\text{remain}} = v^2 / (2 \cdot \text{decel})$ 倒查 `totalDist - cumDist`，单调前进（限幅 `maxRate`）；一旦 KCC 刹停（$d_{\text{remain}} \le 10^{-3}$），自动切入 `settleRate`（默认 `1.0x`）播完收脚余韵帧，彻底避免 `0/0` 定格。
   - **与 Sync Marker 职责分离**：进出 Start/Stop 时，`Sync Marker` 负责 `Run → Stop` 选左/右脚 Clip（`Cond.marker`）与 `Start → Run` 落脚对齐（`Sync.marker`），不与 Distance Matching 争抢时间轴。

---

## 5. 运行时核心机制（`AnimSM.js`）

### 5.1 VFS / Pak 零改码加载与热重载（`AnimSMLoader.js`）
1. 通过 `resources.vfs.readText(vfsPath)` 读取原始源码字符串（Electron 本地盘、HTTP、`.pak` 均透明统一）；
2. **零源码修改**：
   - 浏览器 / Electron 环境：构造 `new Blob([source], { type: 'text/javascript' })` → `URL.createObjectURL(blob)` → `await import(blobUrl)` → 立即 `URL.revokeObjectURL(blobUrl)`；
   - Node.js 测试环境：构造 `'data:text/javascript;base64,' + Buffer.from(source).toString('base64')` → `await import(dataUrl)`；
3. 提取 `mod.default`（或首个导出的 class）作为 `BlueprintClass` 缓存于 `ResourceManager._animSMCache`；
4. 热重载接口 `resources.reloadAnimSM(vfsPath)`：清除缓存并重新执行上述流程，编辑器监听文件变化即可无缝替换实例并保留当前黑板参数值。

### 5.2 Blend Stack 多路过渡打断与 Top-4 裁剪
为了彻底消除“过渡未完成即被打断时的姿态跳变（Pop）”，`AnimSM` 在 Base 通道维护一个**固定容量（上限 4 层）的预分配混合栈 `blendStack`**：
1. 栈顶元素为当前主活跃状态（`active`），下方为正在淡出的历史状态（`fadingOut`）；
2. 触发新过渡（`to`, `duration`, `curve`, `sync`）时：
   - 若 `duration <= 1e-4` 或 `curve === Blend.instant`：清空旧栈，直接激活 `to`；
   - 否则将当前所有存量槽位标记为淡出态（冻结其进入淡出瞬间的相对权重快照），把 `to` 压入栈顶，过渡进度 `t` 从 `0 → 1` 按 `curve(t)` 增长；
   - 任意旧槽位有效权重降至 `<= 1e-4` 时立即移出栈并触发其 `onExit`；
3. **帧末扁平化（Flatten to $\le 4$ Clips）**：
   - 遍历 `blendStack` 展开每个槽位的 Clip（`clip` 产 1 路，`blend1d` 按参数落点产 1~2 路），累加各路权重（同 `clipId` 且时间接近可合并，或独立保留）；
   - 若总路数 $> 4$：按权重降序保留 **Top-4** 并重新归一化至 $\sum w_i = 1.0$；
   - 最终产出 `baseClipCount ∈ [1..4]` 与对应的 `(clipIds, clipTimes, clipWeights)`。

### 5.3 Montage 机制（`playMontage` / `stopMontage`）
提供行业标准的一次性动作插播能力，无需为每个受击/技能/表情在 `states` 里增加冗余节点：
```js
animSM.playMontage(clipName, {
  slot: 'fullBody',       // 'fullBody'（压过 Base 状态机并驱动 Root Motion）| 'upperBody'（走 Layer 通道）
  mask: null,             // slot 为分层时对应的 boneMasks 名称
  fadeIn: 0.08,           // 淡入秒数
  fadeOut: 0.15,          // 结束前淡出秒数（自动在 duration - fadeOut 处开始淡出）
  speed: 1.0,             // 播放速率
  loop: false,            // 是否循环（循环 Montage 需手动 stopMontage 结束）
  onEnd: null,            // 播放结束或被打断回调 (interrupted: boolean) => void
});

animSM.stopMontage(slot = 'fullBody', fadeOut = 0.12);
```
- **FullBody Montage**：作为高优先级临时槽位直接接入 `blendStack`（淡入时平滑压过当前状态机，播至 `duration - fadeOut` 自动平滑淡出回底层状态机，并无缝参与 CPU Root Motion 混合）。
- **Layered Montage**：临时接管 Layer 通道，优先级高于常规 `layers[]`，淡出后自动交还控制权。

### 5.4 单帧执行时序与 CPU/GPU Root Motion 闭环
每帧在 Crashcat KCC 更新**之前**调用 `animSM.update(dt)`：
1. 若未开启编辑器参数覆写模式，调用 `script.pullInputs?.(this.source, dt, this)`；
2. 按 `priority` 降序评估适用当前 `active` 状态的 `transitions`（匹配 `from` / `fromTag` / `any`），首个 `when(ctx) === true` 触发过渡并消费对应 `trigger`；
3. 推进 `blendStack`、活跃 `Montage` 与 `layers` 的时间轴，收集跨帧触发的 `notifies`（在状态推进完成后统一派发，防止回调内再次切状态导致遍历错乱）；
4. 扁平化产出 Base 通道 `1..4` 路 `(clipId, prevTime, currTime, weight)` 与 Layer 通道 `(layerClipId, layerTime, layerWeight, layerMaskOffset)`；
5. **CPU Root Motion 同步**：调用 `gpuAnimInstance.applyBlendPlan(...)`，在 CPU 端按完全一致的 Base 权重对各路 `clip.rootMotionTrack` 执行 O(1) 增量采样并加权合成 `deltaPos / deltaRot`（供 KCC `computeRootMotionVelocity` 使用）；
6. 置位 `_advancedThisFrame = true`，同帧后续 `GPUAnimationSystem.encodeCompute` 直接上传该帧的 4 路 Base + 1 路 Layer 参数给 GPU。

### 5.5 静态校验器（`AnimSMValidator.js`）与 AI 上下文导出（`ClipCatalog.js`）
- **`ClipCatalog.export(glbAsset)`**：从 `.glb` 提取极简 JSON（骨架路径、关键骨骼名列表、每个 Clip 的 `{ name, duration, fps, rootMotionMode }`），供 AI 编写 `*.animSM.js` 时直接参考，杜绝编造不存在的 Clip 名或骨骼名。
- **`AnimSMValidator.validate(script, skeleton, clips)`**：构造期自动校验并返回结构化错误列表：
  - `entry` 是否存在、`states` 是否非空；
  - 所有 `states / layers / notifies` 引用的 `clip` 是否存在于骨架资产；
  - `boneMasks` 中的 `rootBone` 是否存在于 `skeleton.bones`；
  - `transitions` 中的 `from / to` 状态名与 `fromTag` 是否合法；
  - 字符串引用的方法名是否均存在于蓝图实例且为 `function`；
  - 不可达状态告警（从 `entry` 出发 BFS 不可达的状态给出 Warning）。

---

## 6. GPU 管线升级方案（对齐 [AnimationSystem.md](./AnimationSystem.md)）

### 6.1 `AnimInstanceSchema`（64 B → 96 B，0 padding）
在 [StructSchema.js](./src/rhi/StructSchema.js) 中升级 `AnimInstanceSchema`：

```text
AnimInstance (96 Bytes, 0 padding):
├── [0..15]  nodeId (u32), skeletonOffset (u32), skinOffset (u32), flags (u32)
├── [16..31] boneCount (u32), maxDepth (u32), baseClipCount (u32), pad0 (u32)
├── [32..47] clipIds     : vec4u     // 4 路 Base Clip ID（无效槽填 INVALID_ID）
├── [48..63] clipTimes   : vec4f     // 4 路采样时间（秒）
├── [64..79] clipWeights : vec4f     // 4 路归一化权重（和为 1.0）
└── [80..95] layerClipId (u32), layerTime (f32), layerWeight (f32), layerMaskOffset (u32)
```
*向后兼容*：`GPUAnimInstance` 原有的 `play() / crossFade() / setLayer()` API 保留并直接映射到 `baseClipCount = 1` 或 `2` 的槽位，既有测试与场景零破坏。

### 6.2 `cs_anim_sample` 按需多路优化（零 Warp 分化）
在 [anim_compute.wgsl.js](./src/shaders/compute/anim_compute.wgsl.js) 中，同一个 `instIdx` 下的所有骨骼线程看到的 `inst.baseClipCount` 与 `inst.layerClipId` **完全 Uniform（零分支分化）**：

1. **`baseClipCount == 1`**（稳态常规帧，占绝大多数时间）：
   - 仅采样 `clipIds.x` 1 次，直接跳过一切混合数学。
2. **`baseClipCount == 2`**（普通过渡或 1D BlendSpace）：
   - 采样 `clipIds.x / y`，执行 1 次 `mix + engine_nlerpQuat`。
3. **`baseClipCount >= 3`**（仅在 BlendSpace 过渡或连打断瞬间触发）：
   - 按 `baseClipCount` 循环采 3~4 路，位移/缩放加权求和；四元数以第 0 路为参考半球（`dot(q0, qi) < 0` 取反）加权求和后归一化。
4. **0/1 骨骼遮罩分层（补齐 `layerMaskOffset`）**：
   - `ResourceManager` 新增 `sharedBoneMaskBuffer : array<f32>`（0.0 / 1.0，每套遮罩长度按骨架 `alignedBoneCount` 对齐，初始 64 B dummy buffer 保证 BindGroup 校验通过）；
   - `AnimSampleCS` BindGroup 新增 `@binding(6) var<storage, read> boneMasks : array<f32>;`（Compute 阶段总计 7 个 Buffer，安全低于 WebGPU `8` Storage Buffer 上限）；
   - 当 `inst.layerClipId != ENGINE_INVALID_ID && inst.layerWeight > 1e-4` 时：
     - 若 `inst.layerMaskOffset != ENGINE_INVALID_ID`，取 `lw = inst.layerWeight * boneMasks[inst.layerMaskOffset + boneIdx]`；
     - 仅在 `lw > 1e-4` 时采样 `layerClipId` 并与 `pose` 混合（被遮罩掉的下半身骨骼**连 Layer Clip 都不采样**，进一步节省显存带宽）。

---

## 7. 与 `*.prefab.json` 集成约定

在 [ScenePrefabFormat.md](./ScenePrefabFormat.md) 的 `components.animation` 中新增可选字段 `animSM`（顶层 `assets` 新增 `animSMs` 表，同时兼容直写 `/` 路径）：

```json
{
  "assets": {
    "models": ["/Player_Child/Player_Child.glb"],
    "animSMs": ["/Player_Child/PlayerChild.animSM.js"]
  },
  "nodes": [
    {
      "id": "root",
      "components": {
        "mesh": { "model": 0 },
        "animation": {
          "animSM": 0,
          "sockets": [
            { "bone": "Hand_R", "targetNode": "right_hand_anchor" }
          ]
        }
      }
    }
  ]
}
```
若未指定 `animSM`，保持原有 `clip` 单动作播放路径完全不变。

---

## 8. 编辑器调试台与 Callstack 视图（`Editor/AnimSM/`）

放弃传统连线画布，复用 [Editor/index.html](./Editor/index.html) 现有的四区布局（`#ed-left` / `#ed-viewport-stage` / `#ed-right` / `#ed-bottom`），打造对齐 Chrome DevTools 体验的 **因果 Callstack 调试器**。

### 8.1 四区布局职责
- **左侧 `#ed-left`（状态列表、断点与工具栏）**：
  - 列出全部 `states`（实时高亮当前 `activeState`，点击可 `forceState` 强切预览）；
  - 每个状态右侧提供**断点开关（Break on Enter）**，命中时自动暂停并定格 Callstack；
  - **Montage 快速测试区**：一键试播任意 Clip（可选 `fullBody` 或指定 `boneMask` 分层）；
  - 顶部工具按钮：`Reload`（热重载 `*.animSM.js`）、`Export ClipCatalog`（复制/导出当前模型的 AI 上下文清单）。
- **右侧 `#ed-right`（实时混合栈 + 参数控制台）**：
  - **Live Blend Stack**：显示当前 GPU 槽位占用（如 `GPU Base: 2/4 | Layer: Active`）与各路活跃状态/Montage/Layer 的实时权重条与播放进度；
  - **Parameters 控制台**：依据 `script.params` 自动生成（复用 `UIKit.js` `Number Scrubbing` 滑条、勾选框、Trigger 按钮）；原地预览默认接管，PIE 试跑时默认只读跟随游戏逻辑并支持单项 `Pin` 临时覆写。
- **底部 `#ed-bottom`（Callstack Master-Detail 因果追踪栏）**：
  - **顶部工具条**：`Pause / Resume`、`Step (+16ms)`、`Clear`、事件类型过滤胶囊（`Trans` / `Montage` / `Notify`）、`JS Origin` 调用行号捕获开关、以及断点命中状态徽标；
  - **左半区（因果列表，倒序）**：复用 `VirtualList`，按左侧色条区分状态切换（蓝）、Montage（紫）、Notify（黄），显示 `#seq / Frame / from → to / 条件名 / fade`，支持键盘 `↑ / ↓` 逐条回溯；
  - **右半区（选中帧现场还原）**：显示触发规则、过渡曲线、可选业务代码调用行号，以及**切入那一帧的参数快照表**（相对上一跳发生变化的参数自动高亮并显示 `prev → curr` Diff）。

### 8.2 运行时调试与零发布开销接口
- 默认 `sm.debugEnabled = false`：不分配环形历史缓冲、不做参数快照拷贝、不抓取 JS Stack，正式运行零开销；
- 仅在编辑器原地预览或 PIE 监视面板打开时置 `sm.debugEnabled = true`，仅在稀疏的状态切换/Montage/Notify 帧写入固定容量（默认 64 条）环形缓冲：
  - `sm.setManualOverride(enabled)`：开启后跳过 `pullInputs`，允许编辑器手动驱动参数；
  - `sm.setParamPin(name, pinned, value)`：PIE 下单项钉住覆写；
  - `sm.setBreakpoint(stateName, enabled)`：命中状态切入时触发 `onBreakpointHit(entry)` 回调并暂停；
  - `sm.getDebugSnapshot()` / `sm.getCallstack()`：读取实时 Blend Stack 与因果历史；
  - `sm.forceState(stateName, fadeSec)` / `sm.hotReload(NewBlueprintClass)`：强切预览与保留参数热重载。

### 8.3 CSP 兼容约定
- [Editor/index.html](./Editor/index.html) 的 `Content-Security-Policy` 需在 `script-src` 中包含 `blob:`（即 `script-src 'self' 'unsafe-inline' blob:`），以允许 `AnimSMLoader` 从 VFS/Pak 原生执行零改码 `Blob URL` 模块导入。

---

## 9. 演进路线 TODO

- [ ] **Phase 1（GPU 底层升级）**：`AnimInstanceSchema` 扩至 96 B、`cs_anim_sample` 4 路按需优化 + `sharedBoneMaskBuffer` 0/1 遮罩接线、CPU 多路 Root Motion 合成（保持现有 `animation_player` / `root_motion` 单测全绿）。
- [ ] **Phase 2（`src/anim/` 核心运行时）**：实现 `AnimHelpers.js`、`AnimSMLoader.js`、`AnimSMValidator.js`、`ClipCatalog.js`、`AnimSM.js`（Blend Stack + `playMontage` + Notify）及完整单元测试。
- [ ] **Phase 3（引擎与 Prefab 整合）**：`ResourceManager.loadAnimSM` / `reloadAnimSM`、`SceneSerializer` 支持 `animation.animSM`、`PlayerChild.animSM.js` 示例落地。
- [ ] **Phase 4（编辑器调试台）**：基于 `Editor/Core/ResourceEditor.js` 实现原地预览、参数模拟控制台、实时状态监控与热重载（待专项讨论后实施）。
