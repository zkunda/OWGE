/**
 * FileIO：编辑器统一文件读写层（自动适配 Electron `fsAPI`/`lastdanceFS` 与标准浏览器 File/Blob）。
 */

function acceptToDialogFilters(accept) {
  if (!accept || typeof accept !== 'string') return undefined;
  const exts = new Set();
  for (const raw of accept.split(',')) {
    const token = raw.trim().toLowerCase();
    if (!token || token === '*' || token === '*/*') continue;
    const dotIdx = token.lastIndexOf('.');
    if (dotIdx >= 0 && dotIdx < token.length - 1) {
      const ext = token.slice(dotIdx + 1);
      if (/^[a-z0-9]+$/.test(ext)) exts.add(ext);
    }
  }
  if (exts.size === 0) return undefined;
  const extList = [...exts];
  return [
    { name: extList.map((e) => `*.${e}`).join(', '), extensions: extList },
    { name: 'All Files', extensions: ['*'] },
  ];
}

export const FileIO = {
  isElectron() {
    return typeof window !== 'undefined' && Boolean(window.fsAPI);
  },

  /**
   * 通过文件选择器打开本地 `.glb`（返回 `{ name, bytes, diskPath }`）
   * @param {{ accept?: string, title?: string, defaultPath?: string, scopeToProject?: boolean, rememberDirKey?: string | null }} [options]
   */
  async pickLocalBinaryFile({
    accept = '.glb',
    title,
    defaultPath,
    scopeToProject = false,
    rememberDirKey = null,
  } = {}) {
    if (typeof window !== 'undefined' && window.fsAPI?.pickFile) {
      const picked = await window.fsAPI.pickFile({
        title,
        defaultPath,
        scopeToProject,
        rememberDirKey,
        filters: acceptToDialogFilters(accept),
      });
      if (!picked) return null;
      const bytes = picked.bytes instanceof Uint8Array
        ? picked.bytes
        : new Uint8Array(picked.bytes);
      return {
        name: picked.name,
        bytes,
        diskPath: picked.diskPath || null,
      };
    }

    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) {
          resolve(null);
          return;
        }
        const buf = await file.arrayBuffer();
        resolve({
          name: file.name,
          bytes: new Uint8Array(buf),
          diskPath: file.path || null,
        });
      };
      input.click();
    });
  },

  /**
   * 通过文件选择器打开本地文本/JSON 文件（返回 `{ name, text, diskPath }`）
   * @param {{ accept?: string, title?: string, defaultPath?: string, scopeToProject?: boolean, rememberDirKey?: string | null }} [options]
   */
  async pickLocalTextFile({
    accept = '.json',
    title,
    defaultPath,
    scopeToProject = false,
    rememberDirKey = null,
  } = {}) {
    if (typeof window !== 'undefined' && window.fsAPI?.pickFile) {
      const picked = await window.fsAPI.pickFile({
        title,
        defaultPath,
        scopeToProject,
        rememberDirKey,
        filters: acceptToDialogFilters(accept),
      });
      if (!picked) return null;
      const bytes = picked.bytes instanceof Uint8Array
        ? picked.bytes
        : new Uint8Array(picked.bytes);
      const text = new TextDecoder('utf-8').decode(bytes);
      return {
        name: picked.name,
        text,
        diskPath: picked.diskPath || null,
      };
    }

    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) {
          resolve(null);
          return;
        }
        const text = await file.text();
        resolve({
          name: file.name,
          text,
          diskPath: file.path || null,
        });
      };
      input.click();
    });
  },

  /**
   * 保存文本/JSON 文件（Electron 原地/另存为，浏览器自动下载）
   * @param {string} text
   * @param {{ defaultName?: string, vfsLogicalPath?: string | null, overwriteVfs?: boolean }} [options]
   */
  async saveTextFile(text, {
    defaultName = 'scene.scene.json',
    vfsLogicalPath = null,
    overwriteVfs = false,
  } = {}) {
    const bytes = new TextEncoder().encode(text);
    if (typeof window !== 'undefined' && window.fsAPI) {
      return this.saveBinaryFile(bytes, { defaultName, vfsLogicalPath, overwriteVfs });
    }
    const blob = new Blob([bytes], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { saved: true, path: defaultName };
  },

  /**
   * 将二进制数据（如重打包后的 `.glb`）保存到磁盘或触发浏览器下载。
   * - 若传入 `vfsLogicalPath` 且在 Electron 环境有 `lastdanceFS.getRoot()`，支持直接原地覆写资产文件；
   * - 否则弹出另存为对话框（Electron）或下载 Blob（浏览器）。
   *
   * @param {Uint8Array} bytes
   * @param {{ defaultName?: string, vfsLogicalPath?: string | null, overwriteVfs?: boolean }} [options]
   */
  async saveBinaryFile(bytes, {
    defaultName = 'asset.glb',
    vfsLogicalPath = null,
    overwriteVfs = false,
  } = {}) {
    if (typeof window !== 'undefined' && window.fsAPI) {
      let targetPath = null;
      if (overwriteVfs && vfsLogicalPath && window.lastdanceFS?.getRoot) {
        const rootInfo = await window.lastdanceFS.getRoot();
        const root = typeof rootInfo === 'string' ? rootInfo : rootInfo?.root;
        if (root) {
          const cleanRoot = String(root).replace(/[\\/]+$/, '');
          const cleanRel = String(vfsLogicalPath).replace(/^\/+/, '');
          targetPath = `${cleanRoot}/${cleanRel}`;
        }
      }
      if (!targetPath) {
        targetPath = await window.fsAPI.getSaveFilePath(defaultName);
      }
      if (!targetPath) return { saved: false, path: null };
      await window.fsAPI.saveFile(targetPath, bytes);
      return { saved: true, path: targetPath };
    }

    // 标准浏览器下载回退
    const blob = new Blob([bytes], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { saved: true, path: defaultName };
  },
};
