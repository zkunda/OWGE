// /Player_Child/PlayerChild.animSM.js
// 纯资源脚本：无 import、无 extends，通过文档契约由引擎 AnimSM 驱动

const MARKERS = ['foot_l', 'foot_r'];
const M_FOOT_L = 0;
const M_FOOT_R = 1;

export default class PlayerChildAnimSM {
  static meta = {
    skeleton: '/Player_Child/Player_Child.glb',
    syncMarkers: MARKERS,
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

  entry = 'idle';

  // 左右脚 syncMarkers 与 rootMotion 均从同目录侧车 Move.anim.json 自动加载
  states = {
    // 1. 待机
    idle: {
      clip: 'Wait',
      loop: true,
      tags: ['ground', 'idle'],
    },
    // 2. 起步占位（Move_Walk_St_FL020 等为带转向角起步，后续接入按夹角选择/混合的方向起步）
    walk_start: {
      clip: 'Move_Walk',
      loop: false,
      driveVelocity: true,
      tags: ['ground', 'start'],
    },
    // 3. 步行循环（按 actualSpeed / ctx.refSpeed 执行 Speed Matching）
    walk: {
      clip: 'Move_Walk',
      loop: true,
      speedMatch: { param: 'speed', minRate: 0.55, maxRate: 2.2, minSpeed: 0.05 },
      tags: ['ground', 'move'],
    },
    // 4. 停步（按离开 walk 时的左右脚 Sync Marker 选脚，帧推进走 Stop Distance Matching）
    walk_stop_l: {
      clip: 'Move_Walk_Ed_FootL',
      loop: false,
      distanceMatch: { mode: 'stop', speedParam: 'speed', decelParam: 'groundDecel', maxRate: 2.0, settleRate: 1.0 },
      tags: ['ground', 'stop'],
    },
    walk_stop_r: {
      clip: 'Move_Walk_Ed_FootR',
      loop: false,
      distanceMatch: { mode: 'stop', speedParam: 'speed', decelParam: 'groundDecel', maxRate: 2.0, settleRate: 1.0 },
      tags: ['ground', 'stop'],
    },
    jump_start: { clip: 'Jump', loop: false, tags: ['air'], onEnter: 'onJumpEnter' },
    fall:       { clip: 'Fall_FootL', loop: true, tags: ['air'] },
    attack_1:   { clip: 'Sword_Attack_Horizontal1_From_L', loop: false, tags: ['combat', 'ground'] },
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

      // 停步被新输入立刻打断（保持跟手）
      { fromTag: 'stop', to: 'walk', priority: 8, when: Cond.isTrue('hasInput'), duration: 0.10, curve: Blend.easeOutCubic },
      { fromTag: 'stop', to: 'idle', priority: 2, when: Cond.exitTime(0.95),     duration: 0.12, curve: Blend.smoothstep },

      // Idle -> Walk Loop（暂跳过 walk_start 占位，后续接入方向起步时恢复 idle -> walk_start -> walk）
      { from: 'idle',       to: 'walk',       priority: 4, when: Cond.isTrue('hasInput'),  duration: 0.12, curve: Blend.easeOutQuad },
      { from: 'walk_start', to: 'walk',       priority: 4, when: Cond.exitTime(0.85),      duration: 0.12, sync: Sync.marker },
      { from: 'walk_start', to: 'idle',       priority: 3, when: Cond.and(Cond.isFalse('hasInput'), Cond.lt('speed', 0.25)), duration: 0.12, curve: Blend.smoothstep },

      // Walk Loop -> Walk Stop（按左右脚 Sync Marker 选 FootL / FootR）
      { from: 'walk', to: 'walk_stop_l', priority: 4, when: Cond.and(Cond.isFalse('hasInput'), Cond.gt('speed', 0.25), Cond.marker(M_FOOT_L)), duration: 0.10, curve: Blend.easeOutQuad },
      { from: 'walk', to: 'walk_stop_r', priority: 4, when: Cond.and(Cond.isFalse('hasInput'), Cond.gt('speed', 0.25), Cond.marker(M_FOOT_R)), duration: 0.10, curve: Blend.easeOutQuad },
      { from: 'walk', to: 'idle',        priority: 3, when: Cond.isFalse('hasInput'), duration: 0.12, curve: Blend.smoothstep },

      // 空中与攻击返回
      { from: 'jump_start', to: 'fall', when: Cond.exitTime(0.85), duration: 0.15, curve: Blend.smoothstep },
      { fromTag: 'air',     to: 'walk', priority: 3, when: Cond.and(Cond.isTrue('isGrounded'), Cond.isTrue('hasInput')),  duration: 0.12, sync: Sync.normalized },
      { fromTag: 'air',     to: 'idle', priority: 2, when: Cond.and(Cond.isTrue('isGrounded'), Cond.isFalse('hasInput')), duration: 0.12, curve: Blend.smoothstep },
      { from: 'attack_1',   to: 'walk', priority: 3, when: 'canCancelAttackToWalk', duration: 0.15, curve: 'attackCancelCurve' },
      { from: 'attack_1',   to: 'idle', priority: 2, when: 'canCancelAttack',       duration: 0.15, curve: 'attackCancelCurve' },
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

  canCancelAttackToWalk(ctx) {
    return this.canCancelAttack(ctx) && Boolean(this.sm.get('hasInput'));
  }

  attackCancelCurve(t) {
    return Math.pow(t, 0.6);
  }

  onJumpEnter() { this.sm.emit('vfx_jump_dust'); }
  onHitboxOn()  { this.sm.emit('hitbox_on'); }
  onHitboxOff() { this.sm.emit('hitbox_off'); }
}
