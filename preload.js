import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('fsAPI', {
    saveFile: (path, content) => ipcRenderer.invoke('dialog:saveFile', path, content),
    openFile: () => ipcRenderer.invoke('dialog:openFile'),
    pickFile: (options) => ipcRenderer.invoke('dialog:pickFile', options),
    getOpenFilePaths: () => ipcRenderer.invoke('dialog:getOpenFilePaths'),
    readFiles: (paths) => ipcRenderer.invoke('dialog:readFiles', paths),
    readFile: (path) => ipcRenderer.invoke('dialog:readFile', path),
    getSaveFilePath: (filename)=> ipcRenderer.invoke('dialog:getSaveFilePath', filename),
    getDirectory: () => ipcRenderer.invoke('dialog:getDirectory')
});

// Coalesce bursts of texture events and drain before the window-close acknowledgement.
let logBatch = [];
function sendEditorLogs() {
  if (!logBatch.length) return;
  ipcRenderer.send('editor:log', logBatch);
  logBatch = [];
}

contextBridge.exposeInMainWorld("electronAPI", {
  appendEditorLog: (time, level, message) => {
    if (!logBatch.length) queueMicrotask(sendEditorLogs);
    logBatch.push({time, level, message});
    if (logBatch.length >= 256) sendEditorLogs();
  },
  onWindowWillClose: (callback) => {
    ipcRenderer.on('window-close', callback);
  },
  windowCloseReady: () => {
    sendEditorLogs();
    ipcRenderer.send('close-window-ready');
  },
  onMenuAction: (callback) => {
    const handler = (_event, action) => callback(action);
    ipcRenderer.on('menu:action', handler);
    return () => ipcRenderer.removeListener('menu:action', handler);
  },
  startBattleServer: (options) => ipcRenderer.invoke('battleServer:start', options),
  stopBattleServer: () => ipcRenderer.invoke('battleServer:stop'),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  getActiveProject: () => ipcRenderer.invoke('projects:getActive'),
  getProjectSavedState: () => ipcRenderer.invoke('projects:getSavedState'),
  updateProjectSavedState: (patch) => ipcRenderer.invoke('projects:updateSavedState', patch),
  readLastOpenedScene: () => ipcRenderer.invoke('projects:readLastOpenedScene'),
  getDefaultProject: () => ipcRenderer.invoke('projects:getDefault'),
  setDefaultProject: (target) => ipcRenderer.invoke('projects:setDefault', target),
  setActiveProject: (target) => ipcRenderer.invoke('projects:setActive', target),
});

contextBridge.exposeInMainWorld('lastdanceFS', {
  getRoot: () => ipcRenderer.invoke('vfs:getRoot'),
  listIndex: () => ipcRenderer.invoke('vfs:listIndex'),
  stat: (logicalPath) => ipcRenderer.invoke('vfs:stat', logicalPath),
  readAll: (logicalPath) => ipcRenderer.invoke('vfs:readAll', logicalPath),
  readRange: (logicalPath, offset, length) => ipcRenderer.invoke('vfs:readRange', logicalPath, offset, length),
});