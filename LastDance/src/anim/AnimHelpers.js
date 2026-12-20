/**
 * AnimHelpers：AnimSM 引擎内置函数库（Cond / Blend / Sync）。
 * 所有工厂函数均挂载 `_debugLabel` 以便 Callstack 调试器直接展示可读原因。
 */

function labelFn(fn, label, extra = null) {
  fn._debugLabel = label;
  if (extra) Object.assign(fn, extra);
  return fn;
}

export const Cond = {
  isTrue(name) {
    return labelFn((ctx) => Boolean(ctx.get(name)), `Cond.isTrue('${name}')`);
  },
  isFalse(name) {
    return labelFn((ctx) => !ctx.get(name), `Cond.isFalse('${name}')`);
  },
  gt(name, value) {
    return labelFn((ctx) => Number(ctx.get(name)) > value, `Cond.gt('${name}', ${value})`);
  },
  gte(name, value) {
    return labelFn((ctx) => Number(ctx.get(name)) >= value, `Cond.gte('${name}', ${value})`);
  },
  lt(name, value) {
    return labelFn((ctx) => Number(ctx.get(name)) < value, `Cond.lt('${name}', ${value})`);
  },
  lte(name, value) {
    return labelFn((ctx) => Number(ctx.get(name)) <= value, `Cond.lte('${name}', ${value})`);
  },
  eq(name, value) {
    return labelFn((ctx) => ctx.get(name) === value, `Cond.eq('${name}', ${JSON.stringify(value)})`);
  },
  neq(name, value) {
    return labelFn((ctx) => ctx.get(name) !== value, `Cond.neq('${name}', ${JSON.stringify(value)})`);
  },
  triggered(name) {
    return labelFn(
      (ctx) => Boolean(ctx.get(name)),
      `Cond.triggered('${name}')`,
      { _consumesTriggers: [name] }
    );
  },
  exitTime(norm = 0.9) {
    return labelFn((ctx) => ctx.normalizedTime >= norm, `Cond.exitTime(${norm})`);
  },
  after(seconds) {
    return labelFn((ctx) => ctx.stateTime >= seconds, `Cond.after(${seconds})`);
  },
  marker(markerId) {
    const id = markerId | 0;
    return labelFn((ctx) => ctx.activeMarkerId === id, `Cond.marker(#${id})`);
  },
  and(...fns) {
    const triggers = [];
    const labels = [];
    for (const fn of fns) {
      if (fn?._consumesTriggers) triggers.push(...fn._consumesTriggers);
      labels.push(fn?._debugLabel || fn?.name || 'fn');
    }
    return labelFn(
      (ctx) => {
        for (let i = 0; i < fns.length; i++) {
          if (!fns[i](ctx)) return false;
        }
        return true;
      },
      `Cond.and(${labels.join(', ')})`,
      triggers.length > 0 ? { _consumesTriggers: triggers } : null
    );
  },
  or(...fns) {
    const triggers = [];
    const labels = [];
    for (const fn of fns) {
      if (fn?._consumesTriggers) triggers.push(...fn._consumesTriggers);
      labels.push(fn?._debugLabel || fn?.name || 'fn');
    }
    return labelFn(
      (ctx) => {
        for (let i = 0; i < fns.length; i++) {
          if (fns[i](ctx)) return true;
        }
        return false;
      },
      `Cond.or(${labels.join(', ')})`,
      triggers.length > 0 ? { _consumesTriggers: triggers } : null
    );
  },
  not(fn) {
    const lbl = fn?._debugLabel || fn?.name || 'fn';
    return labelFn((ctx) => !fn(ctx), `Cond.not(${lbl})`);
  },
};

export const Blend = {
  linear: labelFn((t) => Math.max(0, Math.min(1, t)), 'Blend.linear'),
  instant: labelFn(() => 1.0, 'Blend.instant', { _isInstant: true }),
  smoothstep: labelFn((t) => {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
  }, 'Blend.smoothstep'),
  easeInQuad: labelFn((t) => {
    const x = Math.max(0, Math.min(1, t));
    return x * x;
  }, 'Blend.easeInQuad'),
  easeOutQuad: labelFn((t) => {
    const x = Math.max(0, Math.min(1, t));
    return 1 - (1 - x) * (1 - x);
  }, 'Blend.easeOutQuad'),
  easeOutCubic: labelFn((t) => {
    const x = Math.max(0, Math.min(1, t));
    const inv = 1 - x;
    return 1 - inv * inv * inv;
  }, 'Blend.easeOutCubic'),
  easeInOutCubic: labelFn((t) => {
    const x = Math.max(0, Math.min(1, t));
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }, 'Blend.easeInOutCubic'),

  /**
   * 有状态布尔阻尼权重工厂（适合 layers[].weight）。
   * 每次调用返回独立闭包，可在单个 AnimSM 实例上无冲突维护平滑过渡值。
   */
  dampBool(paramName, fadeInSec = 0.15, fadeOutSec = 0.2) {
    let current = 0;
    return labelFn((ctx) => {
      const target = ctx.get(paramName) ? 1.0 : 0.0;
      const dt = Math.max(0, ctx.dt || 0);
      if (target > current) {
        const step = fadeInSec > 1e-5 ? dt / fadeInSec : 1.0;
        current = Math.min(1.0, current + step);
      } else if (target < current) {
        const step = fadeOutSec > 1e-5 ? dt / fadeOutSec : 1.0;
        current = Math.max(0.0, current - step);
      }
      return current;
    }, `Blend.dampBool('${paramName}', ${fadeInSec}, ${fadeOutSec})`);
  },

  /**
   * 对浮点参数做指数平滑阻尼。
   */
  dampFloat(paramName, speed = 10.0) {
    let initialized = false;
    let current = 0;
    return labelFn((ctx) => {
      const target = Number(ctx.get(paramName)) || 0;
      if (!initialized) {
        initialized = true;
        current = target;
        return current;
      }
      const dt = Math.max(0, ctx.dt || 0);
      const alpha = 1.0 - Math.exp(-Math.max(0, speed) * dt);
      current += (target - current) * alpha;
      return current;
    }, `Blend.dampFloat('${paramName}', ${speed})`);
  },
};

export const Sync = {
  reset: labelFn(() => 0, 'Sync.reset', { _isDefaultReset: true }),
  offset(seconds = 0) {
    const sec = Number(seconds) || 0;
    return labelFn(() => Math.max(0, sec), `Sync.offset(${sec})`);
  },
  normalizedOffset(norm = 0) {
    const n = Math.max(0, Math.min(1, Number(norm) || 0));
    return labelFn((_fromEntry, toState) => n * (toState?.duration || 0), `Sync.normalizedOffset(${n})`);
  },
  normalized: labelFn((fromEntry, toState) => {
    const fromDur = fromEntry?.duration || 0;
    const toDur = toState?.duration || 0;
    if (fromDur <= 1e-5 || toDur <= 1e-5) return 0;
    const rawNorm = fromEntry.time / fromDur;
    const frac = rawNorm - Math.floor(rawNorm);
    return frac * toDur;
  }, 'Sync.normalized'),
  marker: labelFn((fromEntry, toState, ctx) => {
    if (ctx?.sm?.computeMarkerSyncTime) {
      return ctx.sm.computeMarkerSyncTime(fromEntry, toState);
    }
    return Sync.normalized(fromEntry, toState, ctx);
  }, 'Sync.marker'),
  stopDistance(speedParam = 'speed', decelParam = 'groundDecel') {
    return labelFn((_fromEntry, toState, ctx) => {
      if (ctx?.sm?.computeStopMatchTime) {
        return ctx.sm.computeStopMatchTime(toState, speedParam, decelParam);
      }
      return 0;
    }, `Sync.stopDistance('${speedParam}', '${decelParam}')`);
  },
  continue: labelFn((_fromEntry, toState) => {
    return toState?.lastExitTime || 0;
  }, 'Sync.continue'),
};
