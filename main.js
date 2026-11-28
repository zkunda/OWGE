import { app, BrowserWindow, ipcMain, Menu, MenuItem, dialog, nativeImage} from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isLastDance = process.argv.includes('--lastdance');
var mainWin = undefined;
var reloading = true;
const createWindow = () => {
    const win = new BrowserWindow({
        width: 1400,
        height: 800,
        icon: path.join(__dirname, 'owge.png'),
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          preload: path.join(__dirname + '/preload.js'),
          sandbox: false
        }
    })

    if (process.platform === 'darwin') {
        const image = nativeImage.createFromPath(path.join(__dirname, 'owge.png'));
        app.dock.setIcon(image);
    }

    win.loadFile(isLastDance ? './LastDance/index.html' : './three.js/editor/index.html');
    //win.webContents.openDevTools();
    win.on('close', (e) => {
      e.preventDefault();
      
      win.webContents.send('window-close');

      ipcMain.once('close-window-ready', ()=>{
        win.removeAllListeners();
        win.webContents.closeDevTools();
        win.webContents.removeAllListeners();
        win.destroy();
      });
    })
    mainWin = win;
    reloading = false;
}

app.whenReady().then(() => {
    //console.log(process.versions.electron);
    Menu.setApplicationMenu(null);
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

    ipcMain.handle('dialog:saveFile', async(event, path, content) => {
      fs.writeFileSync(path, Buffer.from(content), 'utf8');
    });

    //Menu.setApplicationMenu(menu);
    createWindow()

    app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (!reloading/* && process.platform !== 'darwin'*/) {
    app.quit()
  }
})