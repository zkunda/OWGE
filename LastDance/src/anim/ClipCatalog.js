/**
 * ClipCatalog：从已加载的 `.glb` 资产导出极简语义清单，
 * 供 AI 编写 `*.animSM.js` 时作为准确上下文（骨架路径、骨骼名、所有动作名/时长/Root Motion 模式）。
 */

/**
 * @param {object} glbAsset ResourceManager.loadGLB() 返回的资产对象
 * @returns {{
 *   skeletonPath: string,
 *   boneCount: number,
 *   bones: string[],
 *   clips: Array<{ name: string, duration: number | null, rootMotion: string, external: boolean }>
 * }}
 */
export function exportClipCatalog(glbAsset) {
  const skeleton = glbAsset?.skeletons?.[0] || null;
  const bones = Array.isArray(skeleton?.jointNames) ? [...skeleton.jointNames] : [];
  const clips = [];
  const seen = new Set();

  for (const anim of glbAsset?.animations || []) {
    if (!anim?.name || seen.has(anim.name)) continue;
    seen.add(anim.name);
    const rm = anim.extras?.rootMotion || anim.userData?.rootMotion || null;
    const rmMode = rm && rm.enabled !== false
      ? (rm.mode || 'FULL_3D')
      : 'NONE';
    clips.push({
      name: anim.name,
      duration: typeof anim.duration === 'number' ? Number(anim.duration.toFixed(3)) : null,
      rootMotion: rmMode,
      external: false,
    });
  }

  // 合并尚未加载的 externalAnimations 目录项（{ files, clips: Map }）与 allAnimationNames
  const extClips = glbAsset?.externalAnimations?.clips;
  if (extClips instanceof Map) {
    for (const [name, info] of extClips.entries()) {
      if (!name || seen.has(name)) continue;
      seen.add(name);
      clips.push({
        name,
        duration: typeof info?.duration === 'number' ? Number(info.duration.toFixed(3)) : null,
        rootMotion: 'UNKNOWN',
        external: true,
      });
    }
  } else if (Array.isArray(glbAsset?.externalAnimations)) {
    for (const entry of glbAsset.externalAnimations) {
      const name = typeof entry === 'string' ? entry : entry?.name;
      if (!name || seen.has(name)) continue;
      seen.add(name);
      clips.push({
        name,
        duration: typeof entry?.duration === 'number' ? Number(entry.duration.toFixed(3)) : null,
        rootMotion: entry?.rootMotion || 'UNKNOWN',
        external: true,
      });
    }
  }

  for (const name of glbAsset?.allAnimationNames || []) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    clips.push({
      name,
      duration: null,
      rootMotion: 'UNKNOWN',
      external: true,
    });
  }

  return {
    skeletonPath: glbAsset?.path || '',
    boneCount: skeleton?.boneCount || bones.length,
    bones,
    clips,
  };
}
