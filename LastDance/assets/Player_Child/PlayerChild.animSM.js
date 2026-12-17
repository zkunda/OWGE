// /Player_Child/PlayerChild.animSM.js
// 纯资源脚本：无 import、无 extends，通过文档契约由引擎 AnimSM 驱动

export default class PlayerChildAnimSM {
  static meta = {
    skeleton: '/Player_Child/Player_Child.glb',
    boneMasks: {
      upperBody: { rootBone: 'Waist', includeChildren: true },
    },
  };

  params = {
    speed:       { type: 'float',   value: 0, min: 0, max: 10 },
    hasInput:    { type: 'bool',    value: false },
    groundDecel: { type: 'float',   value: 22.0, min: 1, max: 100 },
    isGrounded:  { type: 'bool',    value: true },
    jump:        { type: 'trigger' },
    attack:      { type: 'trigger' },
  };

  entry = 'locomotion';

  states = {
    // 匀速循环移动：Wait / Walk / Run 走 Speed Matching（按 actualSpeed / ctx.refSpeed 自动缩放播速）
    locomotion: {
      type: 'blend1d',
      param: 'speed',
      samples: [
        [0.0, 'Wait'],
        [2.0, 'Move_Walk'],
        [4.5, 'Move_Run'],
      ],
      speedMatch: { param: 'speed', minRate: 0.55, maxRate: 2.2, minSpeed: 0.05 },
      tags: ['ground'],
    },
    // 起步：Start Distance Matching（按已走距离反查 rootMotionTrack.cumDist，限制 maxRate 保留前摇）
    run_start: {
      clip: 'Move_Run_St_FL020_FromWait',
      loop: false,
      distanceMatch: { mode: 'start', speedParam: 'speed', minRate: 0.6, maxRate: 1.8 },
      tags: ['ground', 'start'],
    },
    // 停步（左/右脚）：入场按 Sync Marker 选脚，帧推进走 Stop Distance Matching（按 v^2 / 2a 剩余距离反查）
    run_stop_l: {
      clip: 'Move_Run_Ed_FootL',
      loop: false,
      distanceMatch: { mode: 'stop', speedParam: 'speed', decelParam: 'groundDecel', maxRate: 2.0, settleRate: 1.0 },
      tags: ['ground', 'stop'],
    },
    run_stop_r: {
      clip: 'Move_Run_Ed_FootR',
      loop: false,
      distanceMatch: { mode: 'stop', speedParam: 'speed', decelParam: 'groundDecel', maxRate: 2.0, settleRate: 1.0 },
      tags: ['ground', 'stop'],
    },
    jump_start: { clip: 'Jump', loop: false, tags: ['air'], onEnter: 'onJumpEnter' },
    fall:       { clip: 'Fall_FootL', loop: true, tags: ['air'] },
    attack_1:   { clip: 'Sword_Attack_Horizontal1_From_L', loop: false, tags: ['combat', 'ground'] },
  };

  // 左右脚相位标记：用于 Start->Run 相位对齐（Sync.marker）与 Run->Stop 选脚（Cond.marker）
  syncMarkers = {
    Move_Walk: [
      { at: 0.0, name: 'foot_l' },
      { at: 0.5, name: 'foot_r' },
    ],
    Move_Run: [
      { at: 0.0, name: 'foot_l' },
      { at: 0.5, name: 'foot_r' },
    ],
    Move_Run_St_FL020_FromWait: [
      { at: 0.0, name: 'foot_l' },
      { at: 0.6, name: 'foot_r' },
    ],
  };

  notifies = {
    Sword_Attack_Horizontal1_From_L: [
      { at: 0.25, call: 'onHitboxOn' },
      { at: 0.55, call: 'onHitboxOff' },
    ],
  };

  constructor({ Cond, Blend, Sync, sm }) {
    this.sm = sm;

    this.transitions = [
      // 高优先级：跳跃 / 攻击
      { fromTag: 'ground', to: 'jump_start', priority: 10, when: Cond.triggered('jump'),    duration: 0.10, curve: Blend.easeOutCubic },
      { fromTag: 'ground', to: 'attack_1',   priority: 5,  when: Cond.triggered('attack'),  duration: 0.08, curve: Blend.linear },

      // 停步被新输入立刻打断（保持跟手，不发黏）
      { fromTag: 'stop', to: 'locomotion', priority: 8, when: Cond.isTrue('hasInput'), duration: 0.10, curve: Blend.easeOutCubic },
      { fromTag: 'stop', to: 'locomotion', priority: 2, when: Cond.exitTime(0.95),     duration: 0.12, curve: Blend.smoothstep },

      // 静止起步：进 Start Distance Matching，结束时按 Sync.marker 对齐落脚切入 locomotion
      { from: 'locomotion', to: 'run_start',  priority: 4, when: Cond.and(Cond.isTrue('hasInput'), Cond.lt('speed', 0.4)), duration: 0.08, curve: Blend.easeOutQuad },
      { from: 'run_start',  to: 'locomotion', priority: 4, when: Cond.or(Cond.exitTime(0.85), Cond.gte('speed', 4.2)),     duration: 0.12, sync: Sync.marker },
      { from: 'run_start',  to: 'locomotion', priority: 3, when: Cond.and(Cond.isFalse('hasInput'), Cond.lt('speed', 0.2)), duration: 0.12, curve: Blend.smoothstep },

      // 跑步急停：按当前 Sync Marker 选左/右脚停步 Clip，入场自动走 Stop Distance Matching 计算 startOffset
      { from: 'locomotion', to: 'run_stop_l', priority: 4, when: Cond.and(Cond.isFalse('hasInput'), Cond.gt('speed', 1.2), Cond.marker('foot_l')), duration: 0.10, curve: Blend.easeOutQuad },
      { from: 'locomotion', to: 'run_stop_r', priority: 4, when: Cond.and(Cond.isFalse('hasInput'), Cond.gt('speed', 1.2), Cond.marker('foot_r')), duration: 0.10, curve: Blend.easeOutQuad },

      // 空中与攻击返回
      { from: 'jump_start', to: 'fall',       when: Cond.exitTime(0.85),       duration: 0.15, curve: Blend.smoothstep },
      { fromTag: 'air',     to: 'locomotion', when: Cond.isTrue('isGrounded'), duration: 0.12, sync: Sync.normalized },
      { from: 'attack_1',   to: 'locomotion', when: 'canCancelAttack',         duration: 0.15, curve: 'attackCancelCurve' },
    ];
  }

  // 从 EntityBlackboard 的 locomotion 切片读取输入（零 GetComponent 耦合）
  pullInputs(bb, _dt, sm) {
    if (!bb) return;
    const loco = bb.locomotion || bb;
    const spd = loco.speed ?? loco.horizontalSpeed ?? 0;
    sm.set('speed', spd);
    sm.set('hasInput', loco.hasInput !== null && loco.hasInput !== undefined ? Boolean(loco.hasInput) : spd > 0.1);
    if (loco.groundDecel !== undefined) sm.set('groundDecel', loco.groundDecel);
    sm.set('isGrounded', loco.isGrounded !== undefined ? !!loco.isGrounded : true);
    if (bb.consumeJump?.()) sm.trigger('jump');
    if (bb.consumeAttack?.()) sm.trigger('attack');
  }

  canCancelAttack(ctx) {
    return ctx.normalizedTime >= 0.95
        || (ctx.normalizedTime >= 0.65 && this.sm.get('speed') > 0.3);
  }

  attackCancelCurve(t) {
    return Math.pow(t, 0.6);
  }

  onJumpEnter() { this.sm.emit('vfx_jump_dust'); }
  onHitboxOn()  { this.sm.emit('hitbox_on'); }
  onHitboxOff() { this.sm.emit('hitbox_off'); }
}
