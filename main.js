const { app, BrowserWindow, ipcMain, dialog, desktopCapturer, session } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow;
const appIconPath = path.join(__dirname, 'build', 'icon.ico');

// 일부 Windows 환경에서 DXGI 캡처가 불안정해 앱이 종료되는 문제를 완화한다.
app.disableHardwareAcceleration();
app.setAppUserModelId('com.sangmin.sound-rec');

function logError(prefix, err) {
  const message = err && err.stack ? err.stack : String(err);
  console.error(`[SangminSound-REC] ${prefix}: ${message}`);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 320,
    height: 420,
    resizable: false,
    frame: true,
    title: 'SangminSound-REC',
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  // 모든 앱 위에 항상 표시 (가장 높은 레벨)
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true);

  mainWindow.loadFile('index.html');
  mainWindow.setMenu(null);

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logError('Renderer process gone', JSON.stringify(details));
    if (!mainWindow.isDestroyed()) {
      mainWindow.reload();
    }
  });

  mainWindow.webContents.on('unresponsive', () => {
    logError('Renderer unresponsive', 'window became unresponsive');
  });
}

app.whenReady().then(() => {
  // Electron 29+ 권장 방식: getDisplayMedia 요청 시 자동으로 첫 번째 화면 + 시스템 오디오 선택
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen'] });
        callback({
          video: sources[0],
          audio: 'loopback'
        });
      } catch (_err) {
        callback({ video: null, audio: null });
      }
    },
    { useSystemPicker: false }
  );

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

process.on('uncaughtException', (err) => {
  logError('Main uncaughtException', err);
});

process.on('unhandledRejection', (reason) => {
  logError('Main unhandledRejection', reason);
});

// 시스템 오디오 소스 가져오기
ipcMain.handle('get-sources', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen'] });
  return sources.map(s => ({ id: s.id, name: s.name }));
});

// 저장 다이얼로그
ipcMain.handle('show-save-dialog', async (_event, format = 'mp3') => {
  const now = new Date();
  const dateStr = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const ext = format === 'webm' ? 'webm' : 'mp3';
  const filterName = ext === 'mp3' ? 'MP3 Audio' : 'WebM Audio';
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '녹음 파일 저장',
    defaultPath: `recording_${dateStr}.${ext}`,
    filters: [
      { name: filterName, extensions: [ext] }
    ]
  });
  return result.canceled ? null : result.filePath;
});

// 파일 저장
ipcMain.handle('save-file', async (event, filePath, buffer) => {
  try {
    const payload = buffer instanceof ArrayBuffer ? Buffer.from(new Uint8Array(buffer)) : Buffer.from(buffer);
    fs.writeFileSync(filePath, payload);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});
