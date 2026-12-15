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
    speed:      { type: 'float',   value: 0, min: 0, max: 10 },
    isGrounded: { type: 'bool',    value: true },
    jump:       { type: 'trigger' },
    attack:     { type: 'trigger' },
  };

  entry = 'locomotion';

  states = {
    locomotion: {
      type: 'blend1d',
      param: 'speed',
      samples: [
        [0.0, 'Wait'],
        [2.0, 'Move_Walk'],
        [4.5, 'Move_Run'],
      ],
      speed: 'calcMoveSpeed',
      tags: ['ground'],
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
      { fromTag: 'ground', to: 'jump_start', priority: 10, when: Cond.triggered('jump'),    duration: 0.10, curve: Blend.easeOutCubic },
      { fromTag: 'ground', to: 'attack_1',   priority: 5,  when: Cond.triggered('attack'),  duration: 0.08, curve: Blend.linear },
      { from: 'jump_start', to: 'fall',                    when: Cond.exitTime(0.85),       duration: 0.15, curve: Blend.smoothstep },
      { fromTag: 'air',    to: 'locomotion',               when: Cond.isTrue('isGrounded'), duration: 0.12, sync: Sync.normalized },
      { from: 'attack_1',  to: 'locomotion',               when: 'canCancelAttack',         duration: 0.15, curve: 'attackCancelCurve' },
    ];
  }

  // 从 EntityBlackboard 的 locomotion 切片读取输入（零 GetComponent 耦合）
  pullInputs(bb, _dt, sm) {
    if (!bb) return;
    const loco = bb.locomotion || bb;
    sm.set('speed', loco.speed ?? loco.horizontalSpeed ?? 0);
    sm.set('isGrounded', loco.isGrounded !== undefined ? !!loco.isGrounded : true);
    if (bb.consumeJump?.()) sm.trigger('jump');
    if (bb.consumeAttack?.()) sm.trigger('attack');
  }

  calcMoveSpeed(ctx) {
    const spd = this.sm.get('speed');
    const ref = ctx?.refSpeed || 0;
    if (ref > 1e-3 && spd > 0.05) {
      return Math.min(2.2, Math.max(0.55, spd / ref));
    }
    return spd > 4.5 ? spd / 4.5 : 1.0;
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
