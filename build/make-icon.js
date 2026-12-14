// Renders the Lumen logo (src/icons.js) to build/icon.png for the installer.
// Run with:  npx electron build/make-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SIZE = 512;

app.whenReady().then(async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'icons.js'), 'utf8');
  const logo = /export const LOGO = `([\s\S]*?)`;/.exec(src)[1]
    .replace('<svg class="logo"', `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"`);
  // Offscreen rendering works without showing a window.
  const win = new BrowserWindow({
    show: false, width: SIZE, height: SIZE, transparent: true, frame: false, useContentSize: true,
    webPreferences: { offscreen: true },
  });
  win.webContents.setFrameRate(10);
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${logo}</body></html>`;
  let done = false;
  win.webContents.on('paint', (_e, _dirty, image) => {
    if (done || image.isEmpty()) return;
    done = true;
    fs.writeFileSync(path.join(__dirname, 'icon.png'), image.resize({ width: SIZE, height: SIZE }).toPNG());
    console.log('wrote build/icon.png');
    app.quit();
  });
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`);
  setTimeout(() => { if (!done) { console.error('icon render timed out'); app.exit(1); } }, 15000);
});
