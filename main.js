// Lumen — Electron main process.
// Serves the UI and the user's media files over a private `lumen://` scheme
// (same origin, so the canvas can be exported), stores projects as JSON in the
// user's app-data folder, and writes exported videos to disk.
const {
  app, BrowserWindow, ipcMain, dialog, protocol, shell, session, desktopCapturer, globalShortcut,
} = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { Readable } = require('stream');
const { createMcpServer, DEFAULT_PORT } = require('./mcp');

protocol.registerSchemesAsPrivileged([
  { scheme: 'lumen', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const SRC = path.join(__dirname, 'src');

const UI_TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
};

const MEDIA_TYPES = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
};

const projectsDir = () => path.join(app.getPath('userData'), 'projects');
const validId = (id) => typeof id === 'string' && /^[a-z0-9]{6,40}$/.test(id);

// ---------- lumen:// protocol ----------

async function serveMedia(file, request) {
  const type = MEDIA_TYPES[path.extname(file).toLowerCase()];
  if (!type) return new Response('Unsupported file type', { status: 403 });

  let size;
  try { size = (await fsp.stat(file)).size; } catch { return new Response('Not found', { status: 404 }); }

  const range = request.headers.get('range');
  if (!range) {
    return new Response(Readable.toWeb(fs.createReadStream(file)), {
      status: 200,
      headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' },
    });
  }

  // Range requests are what make video seeking work.
  const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
  let start = m[1] ? parseInt(m[1], 10) : 0;
  let end = m[2] ? parseInt(m[2], 10) : size - 1;
  if (!m[1] && m[2]) { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
  end = Math.min(end, size - 1);
  if (start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
    status: 206,
    headers: {
      'Content-Type': type,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
    },
  });
}

async function handleLumen(request) {
  const url = new URL(request.url);
  if (url.host !== 'app') return new Response('Not found', { status: 404 });

  if (url.pathname.startsWith('/media/')) {
    const file = path.normalize(decodeURIComponent(url.pathname.slice('/media/'.length)));
    return serveMedia(file, request);
  }

  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.normalize(path.join(SRC, rel));
  if (!file.startsWith(SRC + path.sep)) return new Response('Forbidden', { status: 403 });
  try {
    const data = await fsp.readFile(file);
    return new Response(data, {
      headers: { 'Content-Type': UI_TYPES[path.extname(file)] || 'application/octet-stream' },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

// ---------- IPC ----------

function registerIpc() {
  ipcMain.handle('media:pick', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showOpenDialog(win, {
      title: 'Import media',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Media', extensions: Object.keys(MEDIA_TYPES).map((x) => x.slice(1)) },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (res.canceled) return [];
    return res.filePaths.map((p) => ({ path: p, name: path.basename(p) }));
  });

  ipcMain.handle('projects:list', async () => {
    await fsp.mkdir(projectsDir(), { recursive: true });
    const files = (await fsp.readdir(projectsDir())).filter((f) => f.endsWith('.json'));
    const out = [];
    for (const f of files) {
      try {
        const p = JSON.parse(await fsp.readFile(path.join(projectsDir(), f), 'utf8'));
        out.push({ id: p.id, name: p.name, ratio: p.ratio, updatedAt: p.updatedAt, duration: p.duration, thumb: p.thumb });
      } catch { /* skip unreadable files */ }
    }
    return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  });

  ipcMain.handle('projects:load', async (_e, id) => {
    if (!validId(id)) throw new Error('Bad project id');
    return JSON.parse(await fsp.readFile(path.join(projectsDir(), `${id}.json`), 'utf8'));
  });

  ipcMain.handle('projects:save', async (_e, project) => {
    if (!project || !validId(project.id)) throw new Error('Bad project');
    await fsp.mkdir(projectsDir(), { recursive: true });
    const file = path.join(projectsDir(), `${project.id}.json`);
    const tmp = `${file}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(project));
    await fsp.rename(tmp, file); // atomic replace so a crash never corrupts a project
    return true;
  });

  ipcMain.handle('projects:delete', async (_e, id) => {
    if (!validId(id)) throw new Error('Bad project id');
    await fsp.rm(path.join(projectsDir(), `${id}.json`), { force: true });
    return true;
  });

  // Export: the renderer streams recorded chunks here so long videos never sit in memory.
  const exports = new Map();
  let nextExport = 1;

  ipcMain.handle('export:choose', async (e, defaultName, ext) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showSaveDialog(win, {
      title: 'Export video',
      defaultPath: path.join(app.getPath('videos'), defaultName),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    return res.canceled ? null : res.filePath;
  });

  ipcMain.handle('export:begin', async (_e, filePath) => {
    const id = nextExport++;
    exports.set(id, { path: filePath, handle: await fsp.open(filePath, 'w') });
    return id;
  });

  // position: byte offset for formats that go back and patch (fast MP4 export); omitted = append.
  ipcMain.handle('export:chunk', async (_e, id, data, position) => {
    const ex = exports.get(id);
    if (!ex) throw new Error('Unknown export');
    const buf = Buffer.from(data);
    if (Number.isInteger(position) && position >= 0) await ex.handle.write(buf, 0, buf.length, position);
    else await ex.handle.write(buf);
    return true;
  });

  ipcMain.handle('export:end', async (_e, id, cancelled) => {
    const ex = exports.get(id);
    if (!ex) return false;
    exports.delete(id);
    await ex.handle.close();
    if (cancelled) await fsp.rm(ex.path, { force: true });
    return true;
  });

  ipcMain.handle('shell:showItem', (_e, p) => shell.showItemInFolder(p));

  // Subtitle files (.srt / .vtt) for captions.
  ipcMain.handle('file:openText', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const res = await dialog.showOpenDialog(win, {
      title: 'Import subtitles',
      properties: ['openFile'],
      filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'txt'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const file = res.filePaths[0];
    if ((await fsp.stat(file)).size > 5e6) throw new Error('That file is too big for a subtitle file');
    return { name: path.basename(file), text: await fsp.readFile(file, 'utf8') };
  });

  // ---------- Recording ----------
  ipcMain.handle('rec:path', async (_e, name) => {
    const dir = path.join(app.getPath('videos'), 'Lumen Recordings');
    await fsp.mkdir(dir, { recursive: true });
    const safe = String(name).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120);
    if (!safe.toLowerCase().endsWith('.webm')) throw new Error('Bad recording name');
    return path.join(dir, safe);
  });

  ipcMain.handle('rec:sources', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
    return sources
      .filter((s) => !(mainWindow && s.id === mainWindow.getMediaSourceId?.()))
      .map((s) => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen'), thumb: s.thumbnail.toDataURL() }));
  });

  ipcMain.handle('rec:select', (_e, id, audio) => { chosenSource = { id: String(id), audio: !!audio }; return true; });

  ipcMain.handle('rec:arm', (e, hide) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    globalShortcut.unregister('CommandOrControl+Shift+R');
    globalShortcut.register('CommandOrControl+Shift+R', () => {
      if (win.isMinimized()) win.restore();
      win.focus();
      win.webContents.send('rec:stop');
    });
    if (hide) win.minimize();
    return true;
  });

  ipcMain.handle('rec:disarm', (e) => {
    globalShortcut.unregister('CommandOrControl+Shift+R');
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win?.isMinimized()) win.restore();
    win?.focus();
    return true;
  });
}

// Which screen/window getDisplayMedia() should capture (picked in Lumen's own dialog).
let chosenSource = null;
function registerScreenCapture() {
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      const src = sources.find((s) => s.id === chosenSource?.id) || sources.find((s) => s.id.startsWith('screen')) || sources[0];
      if (!src) return callback({});
      const out = { video: src };
      if (chosenSource?.audio && process.platform === 'win32') out.audio = 'loopback';
      callback(out);
    } catch {
      callback({});
    }
  });
}

// ---------- Settings ----------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { aiEnabled: true };
async function loadSettings() {
  try { settings = { ...settings, ...JSON.parse(await fsp.readFile(settingsFile(), 'utf8')) }; } catch { /* first run */ }
}
async function saveSettings() {
  await fsp.mkdir(app.getPath('userData'), { recursive: true });
  await fsp.writeFile(settingsFile(), JSON.stringify(settings, null, 2));
}

// ---------- Built-in MCP server (AI control) ----------
// Tool calls are handed to the editor window, which replies with the result.
let mainWindow = null;
const pendingAi = new Map();
let nextAiId = 1;

function callEditor(name, args) {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.reject(new Error('Lumen has no open window'));
  if (name === 'export_video') {
    const fmt = ['webm', 'audio'].includes(args.format) ? args.format : 'mp4';
    if (args.path && !path.isAbsolute(args.path)) throw new Error('path must be an absolute file path');
    args = { ...args, format: fmt, defaultDir: app.getPath('videos') };
  }
  if (name === 'import_media') {
    for (const p of args.paths || []) {
      if (!path.isAbsolute(p)) throw new Error(`Not an absolute path: ${p}`);
      if (!fs.existsSync(p)) throw new Error(`File not found: ${p}`);
    }
  }
  const id = nextAiId++;
  const timeoutMs = name === 'export_video' ? 4 * 60 * 60 * 1000 : 60 * 1000;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pendingAi.delete(id); reject(new Error('Lumen took too long to respond')); }, timeoutMs);
    pendingAi.set(id, { resolve, reject, timer });
    mainWindow.webContents.send('ai:command', id, name, args);
  });
}

const mcp = createMcpServer({
  call: callEditor,
  port: Number(process.env.LUMEN_MCP_PORT) || DEFAULT_PORT,
  version: app.getVersion(),
});

function aiStatus() {
  return {
    enabled: settings.aiEnabled,
    running: mcp.running,
    url: `http://127.0.0.1:${mcp.port}/mcp`,
    // Installed builds pack the app into app.asar; the bridge is unpacked beside it
    // so a plain `node` can run it.
    bridge: path.join(__dirname, 'mcp-stdio.js').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`),
    node: process.execPath,
  };
}

function registerAiIpc() {
  ipcMain.on('ai:reply', (_e, id, ok, payload) => {
    const p = pendingAi.get(id);
    if (!p) return;
    pendingAi.delete(id);
    clearTimeout(p.timer);
    ok ? p.resolve(payload) : p.reject(new Error(payload || 'Failed'));
  });
  ipcMain.handle('ai:status', () => aiStatus());
  ipcMain.handle('ai:setEnabled', async (_e, on) => {
    settings.aiEnabled = !!on;
    await saveSettings();
    if (on) await mcp.start(); else await mcp.stop();
    return aiStatus();
  });
}

// ---------- Window ----------

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0E0E10',
    title: 'Lumen',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#141416', symbolColor: '#8E8E96', height: 48 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // keep exporting smoothly even if the window is covered
    },
  });

  // Never navigate away from the app or open new windows.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.loadURL('lumen://app/index.html');
  mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
}

// ---------- Auto-updates (installed app only) ----------
// New versions come from the GitHub releases (see "publish" in package.json). They download
// in the background; Lumen offers a restart, and otherwise installs them when it next closes.
let updateState = { status: 'idle' };
function sendUpdate(state) {
  updateState = state;
  mainWindow?.webContents.send('update:state', state);
}
function setupUpdates() {
  ipcMain.handle('update:get', () => ({ ...updateState, version: app.getVersion(), packaged: app.isPackaged }));
  ipcMain.handle('update:install', () => {
    if (updateState.status !== 'ready') return false;
    setImmediate(() => require('electron-updater').autoUpdater.quitAndInstall(true, true));
    return true;
  });
  ipcMain.handle('update:check', async () => {
    if (!app.isPackaged) return { status: 'dev' };
    try { await require('electron-updater').autoUpdater.checkForUpdates(); } catch (err) { sendUpdate({ status: 'error', message: String(err.message || err) }); }
    return updateState;
  });
  if (!app.isPackaged) return;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (i) => sendUpdate({ status: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ ...updateState, status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => sendUpdate({ status: 'ready', version: i.version }));
  autoUpdater.on('update-not-available', () => sendUpdate({ status: 'latest' }));
  autoUpdater.on('error', (err) => { console.warn('Update check failed:', err?.message); sendUpdate({ status: 'error', message: String(err?.message || err) }); });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 5000);
  setInterval(check, 4 * 60 * 60 * 1000);
}

app.whenReady().then(async () => {
  protocol.handle('lumen', handleLumen);
  registerIpc();
  registerAiIpc();
  registerScreenCapture();
  await loadSettings();
  if (settings.aiEnabled) mcp.start();
  createWindow();
  setupUpdates();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => globalShortcut.unregisterAll());

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
