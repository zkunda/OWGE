/**
 * AnimSMLoader：通过 VFS/Pak 零源码改写动态加载 `*.animSM.js` 资产模块。
 * - 浏览器 / Electron：Blob URL + native dynamic import() + 立即 revokeObjectURL（天然支持热重载）
 * - Node.js（单元测试）：data:text/javascript;base64,... 原生 ESM 导入
 */

import { normalizeLogicalPath } from '../resource/VirtualFileSystem.js';

function extractBlueprintClass(mod, sourceLabel) {
  if (!mod || typeof mod !== 'object') {
    throw new Error(`[AnimSMLoader] Invalid module exported by "${sourceLabel}".`);
  }
  if (typeof mod.default === 'function') {
    return mod.default;
  }
  for (const key of Object.keys(mod)) {
    if (typeof mod[key] === 'function') {
      return mod[key];
    }
  }
  throw new Error(`[AnimSMLoader] "${sourceLabel}" must export a default class (or named class).`);
}

function isNodeRuntime() {
  return typeof process !== 'undefined' && Boolean(process.versions?.node) && typeof window === 'undefined';
}

/**
 * 从原始 JS 源码字符串零改写加载 AnimSM 蓝图类。
 * @param {string} source
 * @param {string} [sourceLabel]
 * @returns {Promise<Function>}
 */
export async function importAnimSMFromSource(source, sourceLabel = '<inline.animSM.js>') {
  if (typeof source !== 'string' || source.trim().length === 0) {
    throw new Error(`[AnimSMLoader] Empty AnimSM source for "${sourceLabel}".`);
  }

  let mod = null;
  if (!isNodeRuntime() && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blob = new Blob([source], { type: 'text/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    try {
      mod = await import(/* @vite-ignore */ blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  } else {
    const base64 = typeof Buffer !== 'undefined'
      ? Buffer.from(source, 'utf8').toString('base64')
      : btoa(unescape(encodeURIComponent(source)));
    const dataUrl = `data:text/javascript;base64,${base64}`;
    mod = await import(/* @vite-ignore */ dataUrl);
  }

  const BlueprintClass = extractBlueprintClass(mod, sourceLabel);
  BlueprintClass._animSMPath = sourceLabel;
  return BlueprintClass;
}

/**
 * 从 VFS 读取并动态导入 `*.animSM.js`（兼容 Electron 本地盘、HTTP、Pak）。
 * @param {import('../resource/VirtualFileSystem.js').VirtualFileSystem} vfs
 * @param {string} logicalPath
 * @returns {Promise<Function>}
 */
export async function loadAnimSMFromVFS(vfs, logicalPath) {
  if (!vfs) {
    throw new Error('[AnimSMLoader] Missing VFS instance.');
  }
  const normPath = normalizeLogicalPath(logicalPath);
  const source = await vfs.readText(normPath);
  return importAnimSMFromSource(source, normPath);
}
