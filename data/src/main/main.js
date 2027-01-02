// Electron main process: owns the ServerManager and shows the window.
const path = require('path');
const electron = require('electron');

const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Notification, safeStorage, nativeImage } = electron;
const { ServerManager } = require('../engine/manager');
const { createApi } = require('../api/handlers');
const { RemoteHosts } = require('./remote');

// Keep data in %APPDATA%\self-host-mc whether running from source or installed.
// The app was called EZ Host before it became EZ Host; the folder name
// stays so existing servers and settings carry over.
// SELF_HOST_MC_DATA points a test run at a separate folder so it never touches real servers.
app.setPath('userData', process.env.SELF_HOST_MC_DATA || path.join(app.getPath('appData'), 'self-host-mc'));

// One window only: opening the app again focuses the running one, so two
// copies never fight over the same servers.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // Closed earlier, while a window on another computer stayed open.
    if (!mainWindow && manager && !quitting) createWindow();
    else if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

let mainWindow = null;
let manager = null;
let quitting = false;
let api = null;
let activeCohost = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#14161a',
    title: 'EZ Host',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.removeMenu();
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Open external links in the user's browser, never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault());
  // A window on another computer may stay open, but never keep servers of this PC running unseen behind it.
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (manager && manager.list().some((s) => s.status !== 'stopped')) app.quit();
  });
}

function send(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
}

// The parts of the app that need Windows itself: pickers, notifications, the clipboard.
const desktop = {
  userData: app.getPath('userData'),
  async pickFiles({ title, filters, multiple = false }) {
    const result = await dialog.showOpenDialog(mainWindow, { title, filters, properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'] });
    return result.canceled || !result.filePaths[0] ? null : result.filePaths;
  },
  /** Ask where to save, let `write(path)` make the file, then show it in its folder. Returns the path, or null. */
  async saveFile({ title, name, filters, folder = 'downloads' }, write) {
    const result = await dialog.showSaveDialog(mainWindow, { title, filters, defaultPath: path.join(app.getPath(folder), name) });
    if (result.canceled || !result.filePath) return null;
    await write(result.filePath);
    shell.showItemInFolder(result.filePath);
    return result.filePath;
  },
  /** Minecraft only shows a 64x64 PNG: crop to a centred square, then resize. */
  iconPng(file) {
    const image = nativeImage.createFromPath(file);
    if (image.isEmpty()) throw new Error('That file is not an image EZ Host can read');
    const { width, height } = image.getSize();
    const side = Math.min(width, height);
    const square = image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
    return square.resize({ width: 64, height: 64, quality: 'best' }).toPNG();
  },
  openFolder: (dir) => shell.openPath(dir),
  openUrl: (url) => shell.openExternal(url),
  copy: (text) => clipboard.writeText(text),
  notify(title, body) {
    if (Notification.isSupported()) new Notification({ title, body, silent: true }).show();
  },
  canEncrypt: () => safeStorage.isEncryptionAvailable(),
  encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
  decrypt: (text) => safeStorage.decryptString(Buffer.from(text, 'base64')),
  startWithWindows(on) {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: on });
  },
};

const session = {
  cohost: () => activeCohost,
  signIn: (cohost) => { activeCohost = cohost; },
  signOut: () => { activeCohost = null; },
  send,
};

app.whenReady().then(() => {
  manager = new ServerManager(path.join(app.getPath('userData'), 'data'));
  api = createApi({ manager, send, session, desktop });
  for (const channel of api.channels.keys()) ipcMain.handle(channel, (_event, ...args) => api.call(channel, args));
  const remote = new RemoteHosts({ dir: app.getPath('userData'), electron, icon: path.join(__dirname, '..', '..', 'build', 'icon.png') });
  // These use the owner's own login on the other computer, so they are not for a co-host at this PC.
  const ownerOnly = (fn) => (_event, ...args) => {
    if (activeCohost) throw new Error('Only the owner of this PC can connect to another computer.');
    return fn(...args);
  };
  ipcMain.handle('remote:list', () => (activeCohost ? [] : remote.list()));
  ipcMain.handle('remote:connect', ownerOnly((address) => remote.connect(address)));
  ipcMain.handle('remote:forget', ownerOnly((address) => remote.forget(address)));
  ipcMain.handle('remote:atStart', ownerOnly((address, on) => remote.setAtStart(address, Boolean(on))));
  createWindow();
  remote.openAtStart().catch((err) => { if (Notification.isSupported()) new Notification({ title: 'Could not connect', body: err.message }).show(); });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Never leave a server running headless after the window closes: save and stop first.
app.on('before-quit', (event) => {
  if (quitting || !api) return;
  event.preventDefault();
  quitting = true;
  api.close().finally(() => app.quit());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
