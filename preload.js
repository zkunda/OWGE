import { contextBridge, ipcRenderer } from 'electron';
import { read } from 'original-fs';

contextBridge.exposeInMainWorld('fsAPI', {
    saveFile: (path, content) => ipcRenderer.invoke('dialog:saveFile', path, content),
    openFile: () => ipcRenderer.invoke('dialog:openFile'),
    getOpenFilePaths: () => ipcRenderer.invoke('dialog:getOpenFilePaths'),
    readFiles: (paths) => ipcRenderer.invoke('dialog:readFiles', paths),
    readFile: (path) => ipcRenderer.invoke('dialog:readFile', path),
    getSaveFilePath: (filename)=> ipcRenderer.invoke('dialog:getSaveFilePath', filename),
    getDirectory: () => ipcRenderer.invoke('dialog:getDirectory')
});

contextBridge.exposeInMainWorld("electronAPI", {
  onWindowWillClose: (callback) => {
    ipcRenderer.on('window-close', callback);
  },
  windowCloseReady: () => {
    ipcRenderer.send('close-window-ready');
  }
});

contextBridge.exposeInMainWorld('lastdanceFS', {
  getRoot: () => ipcRenderer.invoke('vfs:getRoot'),
  listIndex: () => ipcRenderer.invoke('vfs:listIndex'),
  stat: (logicalPath) => ipcRenderer.invoke('vfs:stat', logicalPath),
  readAll: (logicalPath) => ipcRenderer.invoke('vfs:readAll', logicalPath),
  readRange: (logicalPath, offset, length) => ipcRenderer.invoke('vfs:readRange', logicalPath, offset, length),
});