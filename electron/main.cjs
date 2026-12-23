const { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } = require('electron');
const { fork } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

let mainWindow = null;
let serverProcess = null;
let serverPort = null;
let isQuitting = false;
let settingsWindow = null;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}


function geminiKeyPath() {
  return path.join(app.getPath('userData'), 'gemini-api-key.enc');
}

function loadGeminiApiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  try {
    if (!safeStorage.isEncryptionAvailable()) return '';
    const encrypted = fs.readFileSync(geminiKeyPath());
    return safeStorage.decryptString(encrypted).trim();
  } catch {
    return '';
  }
}

function saveGeminiApiKey(apiKey) {
  const value = String(apiKey || '').trim();
  if (value.length < 20 || /\s/.test(value)) {
    throw new Error('Gemini API key chưa đúng định dạng.');
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Hệ điều hành chưa cho phép lưu khóa an toàn trên máy này.');
  }
  fs.mkdirSync(path.dirname(geminiKeyPath()), { recursive: true });
  fs.writeFileSync(geminiKeyPath(), safeStorage.encryptString(value), { mode: 0o600 });
}

function openGeminiKeySettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 560,
    height: 380,
    parent: mainWindow || undefined,
    modal: Boolean(mainWindow),
    resizable: false,
    title: 'Cài đặt Gemini API key',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  const html = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
body{font-family:system-ui,sans-serif;margin:0;padding:28px;color:#173b3a;background:#f7fbfb}
h1{font-size:22px;margin:0 0 10px}p{line-height:1.5;color:#456}
label{display:block;font-weight:600;margin:22px 0 8px}
input{box-sizing:border-box;width:100%;padding:12px;border:1px solid #9db8b5;border-radius:10px;font-size:15px}
button{margin-top:18px;padding:11px 18px;border:0;border-radius:10px;background:#087f7a;color:white;font-weight:700;cursor:pointer}
#msg{min-height:24px;margin-top:14px;color:#b3261e}
</style></head><body>
<h1>Gemini API key</h1>
<p>Khóa chỉ lưu mã hóa trên máy này bằng cơ chế bảo mật của hệ điều hành, không đóng gói vào bộ cài và không gửi lên GitHub.</p>
<label for="key">Nhập khóa của bạn</label>
<input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="Dán Gemini API key vào đây">
<button id="save">Lưu khóa</button><div id="msg"></div>
<script>
const input=document.getElementById('key');const msg=document.getElementById('msg');
document.getElementById('save').addEventListener('click',async()=>{
  msg.textContent='Đang lưu...';
  try{await window.vetreminderSettings.saveGeminiApiKey(input.value);msg.style.color='#087f7a';msg.textContent='Đã lưu. Phần mềm sẽ hỏi khởi động lại.';}
  catch(e){msg.style.color='#b3261e';msg.textContent=e.message||'Không lưu được khóa.';}
});
input.focus();
</script></body></html>`;
  settingsWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  settingsWindow.on('closed', () => { settingsWindow = null; });
}

ipcMain.handle('settings:save-gemini-api-key', async (_event, apiKey) => {
  saveGeminiApiKey(apiKey);
  const result = await dialog.showMessageBox(settingsWindow || mainWindow, {
    type: 'info',
    title: 'Đã lưu Gemini API key',
    message: 'Khóa đã được lưu mã hóa trên máy này.',
    detail: 'Khởi động lại VETREMINDER để backend dùng khóa mới.',
    buttons: ['Khởi động lại ngay', 'Để sau'],
    defaultId: 0,
    cancelId: 1,
  });
  settingsWindow?.close();
  if (result.response === 0) {
    isQuitting = true;
    app.relaunch();
    app.quit();
  }
  return true;
});

function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : null;
      probe.close((error) => {
        if (error) reject(error);
        else if (!port) reject(new Error('Không tìm được cổng nội bộ trống.'));
        else resolve(port);
      });
    });
  });
}

function waitForServer(port, timeoutMs = 30_000) {
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      const request = http.get(
        {
          host: '127.0.0.1',
          port,
          path: '/api/stats',
          timeout: 2_000,
        },
        (response) => {
          response.resume();
          if (response.statusCode && response.statusCode >= 200 && response.statusCode < 500) {
            resolve();
            return;
          }
          retry(new Error(`Backend trả HTTP ${response.statusCode}.`));
        },
      );

      request.once('timeout', () => {
        request.destroy(new Error('Backend phản hồi quá chậm.'));
      });
      request.once('error', retry);
    };

    const retry = (error) => {
      if (Date.now() - startedAt >= timeoutMs) {
        reject(error);
        return;
      }
      setTimeout(check, 250);
    };

    check();
  });
}

async function startLocalServer() {
  serverPort = await getFreePort();

  const appPath = app.getAppPath();
  const userDataPath = app.getPath('userData');
  const dataDir = path.join(userDataPath, 'server_data');
  fs.mkdirSync(dataDir, { recursive: true });

  const serverEntry = path.join(appPath, 'dist-server', 'server.mjs');
  const staticDir = path.join(appPath, 'dist');
  const packagedSeedDir = path.join(process.resourcesPath, 'server_data', 'seed_docs');
  const devSeedDir = path.join(appPath, 'server_data', 'seed_docs');
  const seedDocsDir = fs.existsSync(packagedSeedDir) ? packagedSeedDir : devSeedDir;

  serverProcess = fork(serverEntry, [], {
    cwd: userDataPath,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(serverPort),
      APP_URL: `http://127.0.0.1:${serverPort}`,
      STATIC_DIR: staticDir,
      APP_DATA_DIR: userDataPath,
      DATABASE_PATH: path.join(dataDir, 'app.db'),
      SEED_DOCS_DIR: seedDocsDir,
      FIREBASE_CONFIG_PATH: path.join(appPath, 'firebase-applet-config.json'),
      GEMINI_API_KEY: loadGeminiApiKey(),
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });

  serverProcess.stdout?.on('data', (chunk) => {
    process.stdout.write(`[VETREMINDER server] ${chunk}`);
  });
  serverProcess.stderr?.on('data', (chunk) => {
    process.stderr.write(`[VETREMINDER server] ${chunk}`);
  });
  serverProcess.once('exit', (code, signal) => {
    serverProcess = null;
    if (!isQuitting && code !== 0) {
      dialog.showErrorBox(
        'VETREMINDER',
        `Backend nội bộ đã dừng bất ngờ (mã ${code ?? signal ?? 'không rõ'}). Vui lòng mở lại ứng dụng.`,
      );
      app.quit();
    }
  });

  await waitForServer(serverPort);
  return serverPort;
}

function createWindow(port) {
  const assetIconPath = path.join(__dirname, '..', 'assets', 'icon.png');
  const buildIconPath = path.join(__dirname, '..', 'build', 'icon.png');
  const iconPath = fs.existsSync(assetIconPath) ? assetIconPath : buildIconPath;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'VETREMINDER — Tra cứu Thuốc & Quy trình',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.loadURL(`http://127.0.0.1:${port}`);

  const localOrigin = `http://127.0.0.1:${port}`;
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(localOrigin)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(localOrigin)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const UPDATE_INTERVALS = {
  startup: 0,
  '4h': 4 * 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
  off: -1,
};
let updateTimer = null;
let checkForUpdatesFn = null;

function updateSettingsPath() {
  return path.join(app.getPath('userData'), 'update-settings.json');
}

function loadUpdateInterval() {
  try {
    const data = JSON.parse(fs.readFileSync(updateSettingsPath(), 'utf8'));
    if (Object.prototype.hasOwnProperty.call(UPDATE_INTERVALS, data.interval)) {
      return data.interval;
    }
  } catch {
    // Dùng mặc định giống PMQuanLy: kiểm tra mỗi 4 giờ.
  }
  return '4h';
}

function saveUpdateInterval(interval) {
  try {
    fs.mkdirSync(path.dirname(updateSettingsPath()), { recursive: true });
    fs.writeFileSync(updateSettingsPath(), JSON.stringify({ interval }), 'utf8');
  } catch (error) {
    console.error('Không lưu được tùy chọn cập nhật:', error);
  }
}

function scheduleUpdateChecks(interval) {
  if (updateTimer) {
    clearInterval(updateTimer);
    updateTimer = null;
  }
  const ms = UPDATE_INTERVALS[interval];
  if (ms > 0 && checkForUpdatesFn) {
    updateTimer = setInterval(() => checkForUpdatesFn(false), ms);
    updateTimer.unref();
  }
}

function buildAppMenu() {
  const current = loadUpdateInterval();
  const choices = [
    ['startup', 'Chỉ khi mở phần mềm'],
    ['4h', 'Mỗi 4 giờ'],
    ['daily', 'Mỗi ngày'],
    ['weekly', 'Mỗi tuần'],
    ['off', 'Tắt kiểm tra tự động'],
  ];

  const template = [
    {
      label: 'Cài đặt',
      submenu: [
        {
          label: loadGeminiApiKey() ? 'Thay Gemini API key…' : 'Nhập Gemini API key…',
          click: () => openGeminiKeySettings(),
        },
        {
          label: 'Xóa Gemini API key đã lưu',
          enabled: fs.existsSync(geminiKeyPath()),
          click: async () => {
            try { fs.rmSync(geminiKeyPath(), { force: true }); } catch {}
            buildAppMenu();
            await dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'Gemini API key',
              message: 'Đã xóa khóa đã lưu trên máy này.',
              detail: 'Khởi động lại phần mềm để thay đổi có hiệu lực hoàn toàn.',
              buttons: ['Đã hiểu'],
            });
          },
        },
      ],
    },
    {
      label: 'Cập nhật',
      submenu: [
        {
          label: 'Kiểm tra bản mới ngay',
          click: () => checkForUpdatesFn?.(true),
        },
        { type: 'separator' },
        { label: 'Tần suất kiểm tra tự động', enabled: false },
        ...choices.map(([value, label]) => ({
          label,
          type: 'radio',
          checked: current === value,
          click: () => {
            saveUpdateInterval(value);
            scheduleUpdateChecks(value);
            buildAppMenu();
            if (value !== 'off') checkForUpdatesFn?.(false);
          },
        })),
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupAutoUpdater() {
  buildAppMenu();
  if (!app.isPackaged) return;

  // Nạp muộn để bản dev không cần cấu hình publish.
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  let notifiedVersion = null;
  autoUpdater.on('update-available', async (info) => {
    const version = info?.version || '';
    if (notifiedVersion === version) return;
    notifiedVersion = version;
    try {
      await dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Có phiên bản mới',
        message: version
          ? `VETREMINDER đã có phiên bản ${version}.`
          : 'VETREMINDER đã có phiên bản mới.',
        detail: 'Bản mới đang được tải tự động ở nền. Tải xong phần mềm sẽ hỏi khởi động lại để cập nhật.',
        buttons: ['Đã hiểu'],
      });
    } catch (error) {
      console.error('Không thể hiển thị thông báo phiên bản mới:', error);
    }
  });

  let updateDialogShownFor = null;
  autoUpdater.on('update-downloaded', async (info) => {
    const version = info?.version || '';
    if (updateDialogShownFor === version) return;
    updateDialogShownFor = version;
    try {
      const result = await dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Có bản cập nhật mới',
        message: version
          ? `Đã tải xong VETREMINDER phiên bản ${version}.`
          : 'Đã tải xong bản cập nhật mới của VETREMINDER.',
        detail: 'Khởi động lại phần mềm để cập nhật ngay, hoặc chọn Để sau — bản mới sẽ tự cài khi đóng phần mềm.',
        buttons: ['Khởi động lại và cập nhật ngay', 'Để sau'],
        defaultId: 0,
        cancelId: 1,
      });
      if (result.response === 0) {
        isQuitting = true;
        autoUpdater.quitAndInstall();
      }
    } catch (error) {
      console.error('Không thể hiển thị thông báo cập nhật:', error);
    }
  });

  autoUpdater.on('error', (error) => {
    console.error('Lỗi tự động cập nhật:', error);
  });

  checkForUpdatesFn = (manual = false) => {
    autoUpdater.checkForUpdates().then((result) => {
      if (manual && (!result?.updateInfo || result.updateInfo.version === app.getVersion())) {
        dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: 'Kiểm tra cập nhật',
          message: 'Phần mềm đang ở phiên bản mới nhất.',
          buttons: ['Đã hiểu'],
        }).catch(() => {});
      }
    }).catch((error) => {
      console.error('Không thể kiểm tra cập nhật:', error);
      if (manual) {
        dialog.showMessageBox(mainWindow, {
          type: 'warning',
          title: 'Kiểm tra cập nhật',
          message: 'Chưa kiểm tra được bản mới. Vui lòng kiểm tra kết nối mạng rồi thử lại.',
          buttons: ['Đã hiểu'],
        }).catch(() => {});
      }
    });
  };

  const interval = loadUpdateInterval();
  if (interval !== 'off') checkForUpdatesFn(false);
  scheduleUpdateChecks(interval);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  try {
    const port = await startLocalServer();
    createWindow(port);
    setupAutoUpdater();
    if (!loadGeminiApiKey()) {
      const result = await dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Cần Gemini API key',
        message: 'VETREMINDER cần Gemini API key riêng để tra cứu.',
        detail: 'Khóa sẽ được lưu mã hóa trên máy này, không nằm trong bộ cài. Bạn có thể nhập ngay hoặc vào menu Cài đặt sau.',
        buttons: ['Nhập key ngay', 'Để sau'],
        defaultId: 0,
        cancelId: 1,
      });
      if (result.response === 0) openGeminiKeySettings();
    }
  } catch (error) {
    console.error('Không khởi động được VETREMINDER:', error);
    dialog.showErrorBox(
      'Không khởi động được VETREMINDER',
      error instanceof Error ? error.message : String(error),
    );
    app.quit();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && serverPort) {
    createWindow(serverPort);
  }
});
