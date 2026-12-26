import { app, BrowserWindow, ipcMain, Menu, MenuItem, dialog, nativeImage, net, protocol, shell} from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { EditorLogFile } from './LastDance/Editor/Core/EditorLogFile.js';
import { fileURLToPath, pathToFileURL } from 'url';
import { createBattleServer } from './server/src/index.js';

const VFS_PROTOCOL_SCHEME = 'owge-vfs';
const VFS_PROTOCOL_BASE = `${VFS_PROTOCOL_SCHEME}://local`;

protocol.registerSchemesAsPrivileged([
  {
    scheme: VFS_PROTOCOL_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
      corsEnabled: true,
    },
  },
]);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isLastDance = process.argv.includes('--lastdance');
const isLastDanceEditor = process.argv.includes('--lastdance-editor');
const isNetArena = process.argv.includes('--net-arena');
const startupSceneArg = (() => {
  for (let i = 0; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a.startsWith('--scene=')) return a.slice('--scene='.length);
    if (a === '--scene' && process.argv[i + 1]) return process.argv[i + 1];
  }
  return null;
})();

function findSceneFiles(dirPath, relPrefix = '', results = []) {
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === '.DS_Store') continue;
    const full = path.join(dirPath, entry.name);
    const logical = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      findSceneFiles(full, logical, results);
    } else if (entry.isFile() && entry.name.endsWith('.scene.json')) {
      results.push(logical);
    }
  }
  return results.sort();
}

function readProjectJson(projectDir) {
  const cfgPath = path.join(projectDir, 'project.json');
  if (!fs.existsSync(cfgPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  } catch (err) {
    console.warn(`[Projects] Failed to parse ${cfgPath}:`, err.message);
    return null;
  }
}

function buildProjectEntry({ id, name, projectDir, assetsDir, isBuiltin = false }) {
  const hasAssets = fs.existsSync(assetsDir);
  const cfg = readProjectJson(projectDir);
  const scenes = hasAssets ? findSceneFiles(assetsDir) : [];
  let defaultScene = null;
  if (typeof cfg?.defaultScene === 'string' && cfg.defaultScene.trim()) {
    const raw = cfg.defaultScene.replaceAll('\\', '/').trim();
    defaultScene = raw.startsWith('/') ? raw : `/${raw}`;
  } else if (scenes.length > 0) {
    const preferred = scenes.find((s) => /(^|\/)(default|main)\.scene\.json$/i.test(s));
    defaultScene = preferred || scenes[0];
  }
  return {
    id,
    name: (typeof cfg?.name === 'string' && cfg.name.trim()) ? cfg.name.trim() : name,
    projectDir: projectDir.replaceAll('\\', '/'),
    assetsDir: assetsDir.replaceAll('\\', '/'),
    savedDir: getProjectSavedDir(projectDir).replaceAll('\\', '/'),
    hasAssets,
    isBuiltin,
    scenes,
    defaultScene,
  };
}

function discoverProjects() {
  const list = [];
  const builtinDir = path.resolve(__dirname, 'LastDance');
  const builtinAssets = path.resolve(builtinDir, 'assets');
  list.push(buildProjectEntry({
    id: 'LastDance',
    name: 'LastDance (Engine Demo)',
    projectDir: builtinDir,
    assetsDir: builtinAssets,
    isBuiltin: true,
  }));

  const projectsRoot = path.resolve(__dirname, 'projects');
  if (fs.existsSync(projectsRoot)) {
    const entries = fs.readdirSync(projectsRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const projDir = path.join(projectsRoot, entry.name);
      const upperAssets = path.join(projDir, 'Assets');
      const lowerAssets = path.join(projDir, 'assets');
      const assetsDir = fs.existsSync(upperAssets)
        ? upperAssets
        : fs.existsSync(lowerAssets)
        ? lowerAssets
        : upperAssets;
      list.push(buildProjectEntry({
        id: entry.name,
        name: entry.name,
        projectDir: projDir,
        assetsDir,
        isBuiltin: false,
      }));
    }
  }
  return list;
}

function getEditorConfigPath() {
  return path.join(app.getPath('userData'), 'editor-settings.json');
}

function readEditorConfig() {
  try {
    const p = getEditorConfigPath();
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
  } catch (err) {
    console.warn('[EditorConfig] Failed to read editor-settings.json:', err.message);
    return {};
  }
}

function writeEditorConfig(patch) {
  const cfg = { ...readEditorConfig(), ...patch };
  const p = getEditorConfigPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return cfg;
}

function getProjectSavedDir(projectDir) {
  return path.join(path.resolve(projectDir), 'Saved');
}

function getProjectSavedStatePath(projectDir) {
  return path.join(getProjectSavedDir(projectDir), 'editor-state.json');
}

function readProjectSavedState(projectDir) {
  try {
    const p = getProjectSavedStatePath(projectDir);
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
  } catch (err) {
    console.warn('[ProjectSaved] Failed to read editor-state.json:', err.message);
    return {};
  }
}

function writeProjectSavedState(projectDir, patch) {
  const state = { ...readProjectSavedState(projectDir), ...patch };
  const p = getProjectSavedStatePath(projectDir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(state, null, 2) + '\n', 'utf8');
  return state;
}

function resolveInitialProject() {
  // 1. CLI 参数优先级最高
  for (let i = 0; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg.startsWith('--assets-dir=')) {
      const dir = path.resolve(arg.slice('--assets-dir='.length));
      return { id: null, assetsDir: dir };
    }
    if (arg === '--assets-dir' && process.argv[i + 1]) {
      return { id: null, assetsDir: path.resolve(process.argv[i + 1]) };
    }
    if (arg.startsWith('--project=')) {
      const pName = arg.slice('--project='.length);
      const match = discoverProjects().find((p) => p.id === pName);
      if (match) return { id: match.id, assetsDir: path.resolve(match.assetsDir) };
    }
    if (arg === '--project' && process.argv[i + 1]) {
      const pName = process.argv[i + 1];
      const match = discoverProjects().find((p) => p.id === pName);
      if (match) return { id: match.id, assetsDir: path.resolve(match.assetsDir) };
    }
  }
  // 2. 读取本地持久化的默认启动项目配置
  const cfg = readEditorConfig();
  if (typeof cfg.defaultProjectId === 'string' && cfg.defaultProjectId) {
    const match = discoverProjects().find((p) => p.id === cfg.defaultProjectId && p.hasAssets);
    if (match) return { id: match.id, assetsDir: path.resolve(match.assetsDir) };
  }
  if (typeof cfg.defaultAssetsDir === 'string' && cfg.defaultAssetsDir && fs.existsSync(cfg.defaultAssetsDir)) {
    return { id: null, assetsDir: path.resolve(cfg.defaultAssetsDir) };
  }
  // 3. 回退到引擎内置演示项目
  return { id: 'LastDance', assetsDir: path.resolve(__dirname, 'LastDance', 'assets') };
}

let lastDanceAssetsRoot = path.resolve(__dirname, 'LastDance', 'assets');
let activeProjectId = 'LastDance';

function getActiveProjectDescriptor() {
  const projects = discoverProjects();
  const normRoot = lastDanceAssetsRoot.replaceAll('\\', '/');
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot;
  const matched = projects.find((p) => {
    const cmp = process.platform === 'win32' ? p.assetsDir.toLowerCase() : p.assetsDir;
    return cmp === cmpRoot || (activeProjectId && p.id === activeProjectId);
  });
  if (matched) return matched;
  const folderName = path.basename(lastDanceAssetsRoot);
  return buildProjectEntry({
    id: `custom:${normRoot}`,
    name: folderName || 'Custom Project',
    projectDir: path.dirname(lastDanceAssetsRoot),
    assetsDir: lastDanceAssetsRoot,
    isBuiltin: false,
  });
}

function isPathInsideDir(targetPath, baseDir) {
  if (!targetPath || !baseDir) return false;
  const resolvedTarget = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  const a = process.platform === 'win32' ? resolvedBase.toLowerCase() : resolvedBase;
  const b = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;
  const rel = path.relative(a, b);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveSafeVfsPath(logicalPath) {
  if (typeof logicalPath !== 'string' || logicalPath.includes('\0')) {
    throw new Error(`[VFS] Invalid logical path: ${String(logicalPath)}`);
  }
  const normalized = logicalPath.replaceAll('\\', '/').replace(/^\/+/, '');
  const segments = normalized.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      throw new Error(`[VFS] Path traversal rejected: ${logicalPath}`);
    }
  }
  const fullPath = path.resolve(lastDanceAssetsRoot, ...segments);
  const rootPrefix = lastDanceAssetsRoot.endsWith(path.sep)
    ? lastDanceAssetsRoot
    : lastDanceAssetsRoot + path.sep;
  const cmpFull = process.platform === 'win32' ? fullPath.toLowerCase() : fullPath;
  const cmpRoot = process.platform === 'win32' ? lastDanceAssetsRoot.toLowerCase() : lastDanceAssetsRoot;
  const cmpPrefix = process.platform === 'win32' ? rootPrefix.toLowerCase() : rootPrefix;
  if (cmpFull !== cmpRoot && !cmpFull.startsWith(cmpPrefix)) {
    throw new Error(`[VFS] Path escapes asset root: ${logicalPath}`);
  }
  return fullPath;
}

async function scanVfsDirectory(dirPath, relPrefix = '', results = []) {
  let entries;
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return results;
    throw err;
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === '.DS_Store') continue;
    const full = path.join(dirPath, entry.name);
    const logical = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await scanVfsDirectory(full, logical, results);
    } else if (entry.isFile()) {
      const st = await fs.promises.stat(full);
      results.push({ path: logical, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  return results;
}
let editorLog;
var mainWin = undefined;
var reloading = true;
let managedBattleServer = null;
let managedBattleServerPort = 9001;

async function startManagedBattleServer(options = {}) {
  const port = Number(options.port || process.env.PORT || 9001);
  if (managedBattleServer) {
    return { started: false, reused: true, port: managedBattleServerPort, url: `ws://localhost:${managedBattleServerPort}` };
  }
  const server = createBattleServer({ ...options, port });
  try {
    const addr = await server.start();
    managedBattleServer = server;
    managedBattleServerPort = addr.port;
    return { started: true, reused: false, port: addr.port, url: `ws://localhost:${addr.port}` };
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      console.log(`[BattleServer] Port ${port} already in use; reusing existing server.`);
      return { started: false, reused: true, port, url: `ws://localhost:${port}` };
    }
    throw err;
  }
}

async function stopManagedBattleServer() {
  if (!managedBattleServer) return { stopped: false };
  const server = managedBattleServer;
  managedBattleServer = null;
  try {
    await server.stop();
  } catch (err) {
    console.warn('[BattleServer] Error while stopping:', err);
  }
  return { stopped: true };
}
const createWindow = () => {
    const iconPath = path.join(__dirname, 'owge.png');
    const hasIcon = fs.existsSync(iconPath);
    const win = new BrowserWindow({
        width: 1400,
        height: 800,
        ...(hasIcon ? { icon: iconPath } : {}),
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          preload: path.join(__dirname + '/preload.js'),
          sandbox: false
        }
    })

    if (process.platform === 'darwin' && hasIcon) {
        const image = nativeImage.createFromPath(iconPath);
        app.dock.setIcon(image);
    }

    const entryHtml = isNetArena
      ? './LastDance/net_arena.html'
      : isLastDance && !isLastDanceEditor
      ? './LastDance/index.html'
      : './LastDance/Editor/index.html';
    if (startupSceneArg) {
      win.loadFile(entryHtml, { query: { scene: startupSceneArg } });
    } else {
      win.loadFile(entryHtml);
    }
    //win.webContents.openDevTools();
    let closing = false;
    win.on('close', (e) => {
      e.preventDefault();
      if (closing) return;
      closing = true;
      
      win.webContents.send('window-close');

      ipcMain.once('close-window-ready', async ()=>{
        await editorLog.flush();
        if (win.isDestroyed()) return;
        win.removeAllListeners();
        win.webContents.closeDevTools();
        win.webContents.removeAllListeners();
        win.destroy();
      });
    })
    mainWin = win;
    reloading = false;
}

function buildEditorApplicationMenu() {
  const sendAction = (action) => {
    const targetWin = BrowserWindow.getFocusedWindow() || mainWin;
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.webContents.send('menu:action', action);
    }
  };

  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Switch Project...', accelerator: 'CmdOrCtrl+Shift+O', click: () => sendAction('switch-project') },
        { type: 'separator' },
        { label: 'Open Scene...', accelerator: 'CmdOrCtrl+O', click: () => sendAction('open-scene') },
        { label: 'Save Scene', accelerator: 'CmdOrCtrl+S', click: () => sendAction('save-scene') },
        { label: 'Save Scene As...', accelerator: 'CmdOrCtrl+Shift+S', click: () => sendAction('save-scene-as') },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Settings...', accelerator: 'CmdOrCtrl+,', click: () => sendAction('open-settings') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        {
          id: 'toggle-log-view',
          label: '显示日志',
          type: 'checkbox',
          checked: false,
          click: () => sendAction('toggle-log-view'),
        },
        {
          label: '打开日志目录',
          click: async () => {
            try {
              await fs.promises.mkdir(editorLog.directory, {recursive:true});
              const error = await shell.openPath(editorLog.directory);
              if (error) throw new Error(error);
            } catch (err) {
              dialog.showErrorBox('无法打开日志目录', err.message);
            }
          },
        },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

app.whenReady().then(() => {
    const logRoot = app.isPackaged ? app.getPath('userData') : __dirname;
    editorLog = new EditorLogFile(path.join(logRoot, 'Saved', 'Logs'));
    const editorPage = path.join(__dirname, 'LastDance', 'Editor', 'index.html');
    ipcMain.on('editor:log', (event, records) => {
      if (event.sender !== mainWin?.webContents || event.senderFrame !== event.sender.mainFrame) return;
      const url = new URL(event.senderFrame.url);
      if (url.protocol !== 'file:' || fileURLToPath(url) !== editorPage || !Array.isArray(records)) return;
      editorLog.append(records).catch(err => console.error('[EditorLog]',err));
    });
    const initialProject = resolveInitialProject();
    lastDanceAssetsRoot = initialProject.assetsDir;
    activeProjectId = initialProject.id;

    if (isLastDance && !isLastDanceEditor) {
      Menu.setApplicationMenu(null);
    } else {
      Menu.setApplicationMenu(buildEditorApplicationMenu());
    }
    // var menu = Menu.getApplicationMenu();
    // var fileMenu = menu.items[0];
    // fileMenu.submenu.insert(0, 
    //   new MenuItem({
    //     label: "重新加载窗口",
    //     click: () => {
    //       reloading = true;
    //       if (mainWin != undefined)
    //       {
    //         mainWin.close();
    //         mainWin = undefined;
    //       }else
    //       {
    //         createWindow();
    //       }
    //     }})
    // )

    ipcMain.handle('dialog:openFile', async (event) => {
      const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openFile'] });
      if (canceled) return null;
      
      const content = fs.readFileSync(filePaths[0]);
      return content; // 返回文件内容给渲染进程
    });

    let activePickFilePromise = null;
    ipcMain.handle('dialog:pickFile', async (event, options = {}) => {
      if (activePickFilePromise) return null;
      const run = async () => {
        const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || mainWin;
        const dialogOptions = { properties: ['openFile'] };
        const rememberKey = (options && typeof options.rememberDirKey === 'string' && /^[a-zA-Z0-9_-]+$/.test(options.rememberDirKey))
          ? options.rememberDirKey
          : null;
        if (options && typeof options.title === 'string' && options.title) {
          dialogOptions.title = options.title;
        }
        if (options && typeof options.defaultPath === 'string' && options.defaultPath) {
          dialogOptions.defaultPath = options.defaultPath;
        } else if (options && options.scopeToProject) {
          const activeProject = getActiveProjectDescriptor();
          const projectDir = path.resolve(activeProject.projectDir);
          const savedState = readProjectSavedState(projectDir);
          const projectLastDir = rememberKey === 'lastOpenSceneDir'
            ? (savedState?.lastOpenedScene?.dir
              || (typeof savedState?.lastOpenedScene?.diskPath === 'string'
                ? path.dirname(savedState.lastOpenedScene.diskPath)
                : null))
            : null;
          const cfg = readEditorConfig();
          const lastDir = projectLastDir
            || (rememberKey && typeof cfg[rememberKey] === 'string' ? cfg[rememberKey] : null);
          let resolvedDefault = null;
          if (lastDir && isPathInsideDir(lastDir, projectDir)) {
            try {
              if (fs.statSync(lastDir).isDirectory()) resolvedDefault = path.resolve(lastDir);
            } catch {}
          }
          if (!resolvedDefault) {
            if (fs.existsSync(projectDir)) {
              resolvedDefault = projectDir;
            } else if (fs.existsSync(lastDanceAssetsRoot)) {
              resolvedDefault = lastDanceAssetsRoot;
            }
          }
          if (resolvedDefault) {
            dialogOptions.defaultPath = resolvedDefault;
          }
        }
        if (options && Array.isArray(options.filters) && options.filters.length > 0) {
          dialogOptions.filters = options.filters;
        }
        const { canceled, filePaths } = win && !win.isDestroyed()
          ? await dialog.showOpenDialog(win, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions);
        if (canceled || !filePaths.length) return null;
        const filePath = filePaths[0];
        if (rememberKey) {
          try {
            writeEditorConfig({ [rememberKey]: path.dirname(filePath) });
          } catch (err) {
            console.warn('[EditorConfig] Failed to save last opened directory:', err.message);
          }
        }
        const buf = await fs.promises.readFile(filePath);
        return {
          name: path.basename(filePath),
          bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
          diskPath: filePath.replaceAll('\\', '/'),
        };
      };
      activePickFilePromise = run();
      try {
        return await activePickFilePromise;
      } finally {
        activePickFilePromise = null;
      }
    });

    ipcMain.handle('dialog:readFiles', async (event, paths) => {
      const contents = new Array(paths.length);
      paths.forEach((path, idx) => {
        contents[idx] = fs.readFileSync(path);
      });
      return contents;
    });

    ipcMain.handle('dialog:readFile', async (event, path) => {
      const content = fs.readFileSync(path);
      return new Blob([content]);
    });

    ipcMain.handle('dialog:getOpenFilePaths', async (event) => {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile', 'multiSelections']
      });

      if (canceled) {
          return [];
      } else {
          let paths = new Array(filePaths.length);
          filePaths.forEach((path, idx) => {
            paths[idx] = path.replaceAll('\\', '/');
          });
          return paths;
      }
    });

    ipcMain.handle('dialog:getDirectory', async () => {
      const result = await dialog.showOpenDialog({
        title: '请选择文件夹',
        properties: ['openDirectory'], // 关键：指定为选择文件夹
        buttonLabel: '确定',
      });

      if (result.canceled) {
        return null; // 用户取消了选择
      } else {
        return result.filePaths[0]; // 返回选中的第一个文件夹路径
      }
    });

    ipcMain.handle('dialog:getSaveFilePath', async (event, filename) => {
      const { canceled, filePath } = await dialog.showSaveDialog({ properties: ['saveFile'], defaultPath: filename });
      if (canceled) return '';
      return filePath.replaceAll('\\', '/');
    });

    ipcMain.handle('dialog:saveFile', async (event, filePath, content) => {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, Buffer.from(content));
    });

    // 原生协议直接通过 Electron net.fetch(file://) 零拷贝流式读取本地 VFS 资产，彻底绕开 IPC 与 Node Buffer 封装
    protocol.handle(VFS_PROTOCOL_SCHEME, async (request) => {
      try {
        const url = new URL(request.url);
        const logicalPath = decodeURIComponent(url.pathname);
        const fullPath = resolveSafeVfsPath(logicalPath);
        const st = await fs.promises.stat(fullPath).catch(() => null);
        if (!st || !st.isFile()) {
          return new Response('Not Found', { status: 404 });
        }

        const rangeHeader = request.headers.get('range');
        if (rangeHeader) {
          const m = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
          if (m) {
            const start = Number(m[1]);
            const end = m[2] ? Math.min(st.size - 1, Number(m[2])) : st.size - 1;
            if (start >= st.size || end < start) {
              return new Response(null, {
                status: 416,
                headers: { 'Content-Range': `bytes */${st.size}` },
              });
            }
            const len = end - start + 1;
            const fh = await fs.promises.open(fullPath, 'r');
            try {
              const buf = Buffer.allocUnsafe(len);
              const { bytesRead } = await fh.read(buf, 0, len, start);
              const out = new Uint8Array(bytesRead);
              out.set(buf.subarray(0, bytesRead));
              return new Response(out, {
                status: 206,
                headers: {
                  'Content-Type': 'application/octet-stream',
                  'Content-Length': String(bytesRead),
                  'Content-Range': `bytes ${start}-${start + bytesRead - 1}/${st.size}`,
                  'Accept-Ranges': 'bytes',
                },
              });
            } finally {
              await fh.close();
            }
          }
        }

        return await net.fetch(pathToFileURL(fullPath).toString());
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          return new Response('Not Found', { status: 404 });
        }
        return new Response(String(err?.message || err), { status: 500 });
      }
    });

    // LastDance VFS 只读白名单资产目录 IPC（仅限 lastDanceAssetsRoot 下）
    ipcMain.handle('vfs:getRoot', async () => {
      return {
        root: lastDanceAssetsRoot.replaceAll('\\', '/'),
        exists: fs.existsSync(lastDanceAssetsRoot),
        protocolBase: VFS_PROTOCOL_BASE,
      };
    });

    ipcMain.handle('vfs:listIndex', async () => {
      return scanVfsDirectory(lastDanceAssetsRoot);
    });

    ipcMain.handle('vfs:stat', async (event, logicalPath) => {
      const fullPath = resolveSafeVfsPath(logicalPath);
      try {
        const st = await fs.promises.stat(fullPath);
        if (!st.isFile()) return null;
        return { size: st.size, mtimeMs: st.mtimeMs };
      } catch (err) {
        if (err && err.code === 'ENOENT') return null;
        throw err;
      }
    });

    ipcMain.handle('vfs:readAll', async (event, logicalPath) => {
      const fullPath = resolveSafeVfsPath(logicalPath);
      const buf = await fs.promises.readFile(fullPath);
      const out = new Uint8Array(buf.byteLength);
      out.set(buf);
      return out;
    });

    ipcMain.handle('vfs:readRange', async (event, logicalPath, offset, length) => {
      const fullPath = resolveSafeVfsPath(logicalPath);
      const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
      const safeLength = Math.max(0, Math.floor(Number(length) || 0));
      if (safeLength === 0) return new Uint8Array(0);

      const fh = await fs.promises.open(fullPath, 'r');
      try {
        const buf = Buffer.allocUnsafe(safeLength);
        const { bytesRead } = await fh.read(buf, 0, safeLength, safeOffset);
        const out = new Uint8Array(bytesRead);
        out.set(buf.subarray(0, bytesRead));
        return out;
      } finally {
        await fh.close();
      }
    });

    // 项目发现与切换 IPC
    ipcMain.handle('projects:list', async () => {
      return discoverProjects();
    });

    ipcMain.handle('projects:getActive', async () => {
      return getActiveProjectDescriptor();
    });

    ipcMain.handle('projects:getSavedState', async () => {
      const active = getActiveProjectDescriptor();
      return readProjectSavedState(active.projectDir);
    });

    ipcMain.handle('projects:updateSavedState', async (_event, patch) => {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('Invalid saved state patch');
      }
      const active = getActiveProjectDescriptor();
      return writeProjectSavedState(active.projectDir, patch);
    });

    ipcMain.handle('projects:readLastOpenedScene', async () => {
      const active = getActiveProjectDescriptor();
      const saved = readProjectSavedState(active.projectDir);
      const last = saved?.lastOpenedScene;
      if (!last || typeof last !== 'object') return null;

      let resolvedDiskPath = null;
      if (typeof last.diskPath === 'string' && last.diskPath.trim()) {
        resolvedDiskPath = path.resolve(last.diskPath.trim());
      } else if (typeof last.vfsPath === 'string' && last.vfsPath.trim()) {
        try {
          resolvedDiskPath = resolveSafeVfsPath(last.vfsPath.trim());
        } catch {
          resolvedDiskPath = null;
        }
      }
      if (!resolvedDiskPath) return null;

      try {
        const st = await fs.promises.stat(resolvedDiskPath);
        if (!st.isFile()) return null;
        const text = await fs.promises.readFile(resolvedDiskPath, 'utf8');
        return {
          name: last.name || path.basename(resolvedDiskPath),
          diskPath: resolvedDiskPath.replaceAll('\\', '/'),
          vfsPath: typeof last.vfsPath === 'string' ? last.vfsPath : null,
          text,
        };
      } catch {
        return null;
      }
    });

    ipcMain.handle('projects:getDefault', async () => {
      const cfg = readEditorConfig();
      return {
        defaultProjectId: cfg.defaultProjectId || null,
        defaultAssetsDir: cfg.defaultAssetsDir || null,
      };
    });

    ipcMain.handle('projects:setDefault', async (_event, target) => {
      if (!target) {
        writeEditorConfig({ defaultProjectId: null, defaultAssetsDir: null });
        return { defaultProjectId: null, defaultAssetsDir: null };
      }
      if (typeof target === 'object' && typeof target.id === 'string' && target.id && !target.id.startsWith('custom:')) {
        writeEditorConfig({ defaultProjectId: target.id, defaultAssetsDir: null });
        return { defaultProjectId: target.id, defaultAssetsDir: null };
      }
      if (typeof target === 'object' && typeof target.assetsDir === 'string' && target.assetsDir.trim()) {
        const dir = path.resolve(target.assetsDir.trim());
        writeEditorConfig({ defaultProjectId: null, defaultAssetsDir: dir });
        return { defaultProjectId: null, defaultAssetsDir: dir.replaceAll('\\', '/') };
      }
      if (typeof target === 'string' && target.trim()) {
        writeEditorConfig({ defaultProjectId: target.trim(), defaultAssetsDir: null });
        return { defaultProjectId: target.trim(), defaultAssetsDir: null };
      }
      return readEditorConfig();
    });

    ipcMain.handle('projects:setActive', async (_event, target) => {
      let nextRoot = null;
      let nextId = null;
      if (target && typeof target === 'object') {
        if (typeof target.id === 'string' && target.id) {
          const match = discoverProjects().find((p) => p.id === target.id);
          if (match) {
            nextId = match.id;
            nextRoot = path.resolve(match.assetsDir);
          }
        }
        if (!nextRoot && typeof target.assetsDir === 'string' && target.assetsDir.trim()) {
          nextRoot = path.resolve(target.assetsDir.trim());
          nextId = null;
        }
      } else if (typeof target === 'string' && target.trim()) {
        const match = discoverProjects().find((p) => p.id === target.trim());
        if (match) {
          nextId = match.id;
          nextRoot = path.resolve(match.assetsDir);
        } else {
          nextRoot = path.resolve(target.trim());
          nextId = null;
        }
      }

      if (!nextRoot || !fs.existsSync(nextRoot)) {
        throw new Error(`Project assets directory does not exist: ${nextRoot || String(target)}`);
      }

      lastDanceAssetsRoot = nextRoot;
      activeProjectId = nextId;
      const shouldPersist = !(target && typeof target === 'object' && target.setAsDefault === false);
      if (shouldPersist) {
        if (nextId) {
          writeEditorConfig({ defaultProjectId: nextId, defaultAssetsDir: null });
        } else {
          writeEditorConfig({ defaultProjectId: null, defaultAssetsDir: nextRoot });
        }
      }
      const active = getActiveProjectDescriptor();

      const targetWin = BrowserWindow.getFocusedWindow() || mainWin;
      if (targetWin && !targetWin.isDestroyed()) {
        const query = active.isBuiltin ? {} : { project: active.id };
        await targetWin.loadFile('./LastDance/Editor/index.html', { query });
      }
      return active;
    });

    // 按需启停本地 Battle Server（供 Editor PIE Net Client 模式使用）
    ipcMain.handle('battleServer:start', async (_event, options) => {
      return startManagedBattleServer(options);
    });

    ipcMain.handle('battleServer:stop', async () => {
      return stopManagedBattleServer();
    });

    //Menu.setApplicationMenu(menu);
    createWindow()

    app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', () => {
  void stopManagedBattleServer();
});

app.on('window-all-closed', () => {
  if (!reloading/* && process.platform !== 'darwin'*/) {
    app.quit()
  }
})