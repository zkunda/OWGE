/**
 * AnimSMValidator：对 `*.animSM.js` 蓝图实例执行静态契约校验。
 * 在构造期捕获 clip 名拼写错误、骨骼遮罩缺失、未定义方法名、非法跳转目标及不可达状态，
 * 返回结构化 `{ valid, errors, warnings }`，既可用于运行期强报错，也可直接反馈给 AI 自修复。
 */

const VALID_PARAM_TYPES = new Set(['float', 'int', 'bool', 'trigger', 'string']);

function checkCallableOrMethod(script, value, fieldPath, errors) {
  if (value === undefined || value === null) return;
  if (typeof value === 'function') return;
  if (typeof value === 'string') {
    if (typeof script[value] !== 'function') {
      errors.push(`${fieldPath}: method "${value}" is not defined on AnimSM blueprint instance.`);
    }
    return;
  }
  errors.push(`${fieldPath}: expected function or method name string, got ${typeof value}.`);
}

function checkNumberOrCallable(script, value, fieldPath, errors) {
  if (value === undefined || value === null) return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  checkCallableOrMethod(script, value, fieldPath, errors);
}

/**
 * @param {object} script 蓝图类实例
 * @param {{ skeleton?: object | null, clipNames?: Set<string> | string[] | null }} [context]
 * @returns {{ valid: boolean, errors: string[], warnings: string[] }}
 */
export function validateAnimSM(script, { skeleton = null, clipNames = null } = {}) {
  const errors = [];
  const warnings = [];

  if (!script || typeof script !== 'object') {
    return { valid: false, errors: ['Blueprint instance must be a non-null object.'], warnings };
  }

  const clipSet = clipNames instanceof Set
    ? clipNames
    : (Array.isArray(clipNames) ? new Set(clipNames) : null);

  const meta = script.constructor?.meta || script.meta || null;
  const boneMaskNames = new Set();

  // 1. 校验 static meta.boneMasks
  if (meta?.boneMasks && typeof meta.boneMasks === 'object') {
    for (const [maskName, def] of Object.entries(meta.boneMasks)) {
      boneMaskNames.add(maskName);
      if (!def || (typeof def.rootBone !== 'string' && typeof def.rootBone !== 'number')) {
        errors.push(`meta.boneMasks.${maskName}: missing valid "rootBone".`);
        continue;
      }
      if (skeleton) {
        const idx = typeof def.rootBone === 'number'
          ? def.rootBone
          : (skeleton.jointNameMap?.get(def.rootBone) ?? -1);
        if (idx < 0 || idx >= skeleton.boneCount) {
          errors.push(`meta.boneMasks.${maskName}: rootBone "${def.rootBone}" not found in skeleton.`);
        }
      }
    }
  }

  // 2. 校验 params
  const paramNames = new Set();
  if (script.params && typeof script.params === 'object') {
    for (const [pName, def] of Object.entries(script.params)) {
      paramNames.add(pName);
      if (!def || typeof def !== 'object') {
        errors.push(`params.${pName}: parameter definition must be an object.`);
        continue;
      }
      if (!VALID_PARAM_TYPES.has(def.type)) {
        errors.push(`params.${pName}: unsupported type "${def.type}".`);
      }
    }
  }

  // 3. 校验 states 与 entry
  const states = script.states;
  if (!states || typeof states !== 'object' || Object.keys(states).length === 0) {
    errors.push('states: must define at least one state.');
    return { valid: false, errors, warnings };
  }

  const stateNames = new Set(Object.keys(states));
  const tagToStates = new Map();

  if (typeof script.entry !== 'string' || !stateNames.has(script.entry)) {
    errors.push(`entry: "${script.entry}" does not exist in states.`);
  }

  for (const [sName, sDef] of Object.entries(states)) {
    if (!sDef || typeof sDef !== 'object') {
      errors.push(`states.${sName}: state definition must be an object.`);
      continue;
    }
    const type = sDef.type || 'clip';
    if (type === 'clip') {
      if (typeof sDef.clip !== 'string' || sDef.clip.length === 0) {
        errors.push(`states.${sName}: clip state requires a non-empty "clip" name.`);
      } else if (clipSet && !clipSet.has(sDef.clip)) {
        errors.push(`states.${sName}: clip "${sDef.clip}" not found in skeleton/GLB assets.`);
      }
    } else if (type === 'blend1d') {
      if (typeof sDef.param !== 'string' || !sDef.param) {
        errors.push(`states.${sName}: blend1d requires "param" name.`);
      } else if (paramNames.size > 0 && !paramNames.has(sDef.param)) {
        warnings.push(`states.${sName}: blend1d param "${sDef.param}" is not declared in params.`);
      }
      if (!Array.isArray(sDef.samples) || sDef.samples.length === 0) {
        errors.push(`states.${sName}: blend1d requires non-empty "samples" array.`);
      } else {
        for (let i = 0; i < sDef.samples.length; i++) {
          const sample = sDef.samples[i];
          const val = Array.isArray(sample) ? sample[0] : sample?.value;
          const clip = Array.isArray(sample) ? sample[1] : sample?.clip;
          if (typeof val !== 'number' || !Number.isFinite(val)) {
            errors.push(`states.${sName}.samples[${i}]: sample value must be a finite number.`);
          }
          if (typeof clip !== 'string' || !clip) {
            errors.push(`states.${sName}.samples[${i}]: sample clip must be a non-empty string.`);
          } else if (clipSet && !clipSet.has(clip)) {
            errors.push(`states.${sName}.samples[${i}]: clip "${clip}" not found in skeleton/GLB assets.`);
          }
        }
      }
    } else if (type === 'selector') {
      if (!Array.isArray(sDef.clips) || sDef.clips.length === 0) {
        errors.push(`states.${sName}: selector requires non-empty "clips" array.`);
      } else {
        for (let i = 0; i < sDef.clips.length; i++) {
          const c = sDef.clips[i];
          if (typeof c !== 'string' || !c) {
            errors.push(`states.${sName}.clips[${i}]: clip name must be a non-empty string.`);
          } else if (clipSet && !clipSet.has(c)) {
            errors.push(`states.${sName}.clips[${i}]: clip "${c}" not found in skeleton/GLB assets.`);
          }
        }
      }
      if (sDef.select === undefined || sDef.select === null) {
        errors.push(`states.${sName}: selector requires "select" function or method name.`);
      } else {
        checkCallableOrMethod(script, sDef.select, `states.${sName}.select`, errors);
      }
    } else {
      errors.push(`states.${sName}: unsupported state type "${type}".`);
    }

    checkNumberOrCallable(script, sDef.speed, `states.${sName}.speed`, errors);
    checkNumberOrCallable(script, sDef.startOffset, `states.${sName}.startOffset`, errors);
    if (sDef.speedMatch !== undefined && sDef.speedMatch !== null && typeof sDef.speedMatch !== 'object') {
      errors.push(`states.${sName}.speedMatch: expected object.`);
    }
    if (sDef.distanceMatch !== undefined && sDef.distanceMatch !== null) {
      if (typeof sDef.distanceMatch !== 'object') {
        errors.push(`states.${sName}.distanceMatch: expected object.`);
      } else if (sDef.distanceMatch.mode !== 'start' && sDef.distanceMatch.mode !== 'stop') {
        errors.push(`states.${sName}.distanceMatch.mode: expected "start" or "stop", got "${sDef.distanceMatch.mode}".`);
      }
    }
    checkCallableOrMethod(script, sDef.onEnter, `states.${sName}.onEnter`, errors);
    checkCallableOrMethod(script, sDef.onUpdate, `states.${sName}.onUpdate`, errors);
    checkCallableOrMethod(script, sDef.onExit, `states.${sName}.onExit`, errors);

    if (Array.isArray(sDef.tags)) {
      for (const tag of sDef.tags) {
        if (!tagToStates.has(tag)) tagToStates.set(tag, []);
        tagToStates.get(tag).push(sName);
      }
    }
  }

  // 4. 校验 transitions 并构建可达性图
  const adj = new Map();
  for (const sName of stateNames) adj.set(sName, new Set());

  const transitions = Array.isArray(script.transitions) ? script.transitions : [];
  for (let i = 0; i < transitions.length; i++) {
    const tr = transitions[i];
    const prefix = `transitions[${i}]`;
    if (!tr || typeof tr !== 'object') {
      errors.push(`${prefix}: transition must be an object.`);
      continue;
    }
    const isDynamicTo = typeof tr.to === 'function' || (typeof tr.to === 'string' && !stateNames.has(tr.to) && typeof script[tr.to] === 'function');
    if (isDynamicTo) {
      checkCallableOrMethod(script, tr.to, `${prefix}.to`, errors);
    } else if (typeof tr.to !== 'string' || !stateNames.has(tr.to)) {
      errors.push(`${prefix}.to: state "${tr.to}" does not exist.`);
    }

    let sources = [];
    if (tr.any === true) {
      sources = Array.from(stateNames);
    } else if (typeof tr.from === 'string') {
      if (!stateNames.has(tr.from)) {
        errors.push(`${prefix}.from: state "${tr.from}" does not exist.`);
      } else {
        sources = [tr.from];
      }
    } else if (typeof tr.fromTag === 'string') {
      const tagged = tagToStates.get(tr.fromTag);
      if (!tagged || tagged.length === 0) {
        warnings.push(`${prefix}.fromTag: no state has tag "${tr.fromTag}".`);
      } else {
        sources = tagged;
      }
    } else {
      errors.push(`${prefix}: must specify "from", "fromTag", or "any: true".`);
    }

    checkCallableOrMethod(script, tr.when, `${prefix}.when`, errors);
    checkCallableOrMethod(script, tr.curve, `${prefix}.curve`, errors);
    checkCallableOrMethod(script, tr.sync, `${prefix}.sync`, errors);

    if (isDynamicTo) {
      const targets = Array.isArray(tr.toTargets) ? tr.toTargets : Array.from(stateNames);
      for (const src of sources) {
        for (const tgt of targets) {
          if (stateNames.has(tgt) && (src !== tgt || tr.allowSelf)) {
            adj.get(src).add(tgt);
          }
        }
      }
    } else if (stateNames.has(tr.to)) {
      for (const src of sources) {
        if (src !== tr.to || tr.allowSelf) {
          adj.get(src).add(tr.to);
        }
      }
    }
  }

  // 5. 校验 layers
  const layers = Array.isArray(script.layers) ? script.layers : [];
  for (let i = 0; i < layers.length; i++) {
    const ly = layers[i];
    const prefix = `layers[${i}]`;
    if (!ly || typeof ly !== 'object') {
      errors.push(`${prefix}: layer must be an object.`);
      continue;
    }
    if (typeof ly.clip !== 'string' || !ly.clip) {
      errors.push(`${prefix}.clip: layer requires a non-empty clip name.`);
    } else if (clipSet && !clipSet.has(ly.clip)) {
      errors.push(`${prefix}.clip: clip "${ly.clip}" not found in skeleton/GLB assets.`);
    }
    if (ly.mask && !boneMaskNames.has(ly.mask)) {
      errors.push(`${prefix}.mask: boneMask "${ly.mask}" is not declared in meta.boneMasks.`);
    }
    checkNumberOrCallable(script, ly.weight, `${prefix}.weight`, errors);
    checkNumberOrCallable(script, ly.speed, `${prefix}.speed`, errors);
  }

  // 6. 校验 notifies
  if (script.notifies && typeof script.notifies === 'object') {
    for (const [clipName, list] of Object.entries(script.notifies)) {
      if (clipSet && !clipSet.has(clipName)) {
        warnings.push(`notifies.${clipName}: clip "${clipName}" not found in skeleton/GLB assets.`);
      }
      if (!Array.isArray(list)) {
        errors.push(`notifies.${clipName}: must be an array.`);
        continue;
      }
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item || typeof item.at !== 'number' || !Number.isFinite(item.at)) {
          errors.push(`notifies.${clipName}[${i}].at: must be a finite number.`);
        }
        checkCallableOrMethod(script, item?.call, `notifies.${clipName}[${i}].call`, errors);
      }
    }
  }

  // 7. 可达性检查（BFS）
  if (stateNames.has(script.entry)) {
    const visited = new Set([script.entry]);
    const queue = [script.entry];
    while (queue.length > 0) {
      const cur = queue.shift();
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    for (const sName of stateNames) {
      if (!visited.has(sName)) {
        warnings.push(`states.${sName}: unreachable from entry state "${script.entry}".`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
