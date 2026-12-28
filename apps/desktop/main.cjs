// The window. It holds no patch and touches no sound: both live in livepatch-core,
// which goes on when this ends.
const { app, BrowserWindow, ipcMain, shell, Menu, dialog } = require('electron');
const { execFile } = require('node:child_process');
const { join } = require('node:path');
const { connect } = require('node:net');

const socketPath = process.env.LIVEPATCH_SOCKET || join(process.env.XDG_RUNTIME_DIR || '/nowhere', 'livepatch/core.sock');
const service = (...what) => new Promise((done) => execFile('systemctl', ['--user', ...what], (error, out) => done(error ? undefined : out)));

// The app from before keeps its things in "livepatch".
app.setPath('userData', join(app.getPath('appData'), 'livepatch-window'));

let win;

function open() {
  win = new BrowserWindow({
    title: 'LivePatch',
    width: 1440,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: '#1b1c1f',
    icon: join(__dirname, 'icon.png'),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true },
  });
  win.loadFile(join(__dirname, 'dist/page/index.html'));
  // The page is all there is. Links open in the browser.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// One line to the core for each time that the page dials.
ipcMain.on('dial', (event) => {
  const [port] = event.ports;
  const socket = connect(socketPath);
  socket.on('connect', () => port.postMessage('open'));
  socket.on('data', (data) => port.postMessage(new Uint8Array(data)));
  socket.on('error', () => {});
  socket.on('close', () => {
    port.postMessage('close');
    port.close();
  });
  port.on('message', ({ data }) => socket.write(data));
  port.on('close', () => socket.destroy());
  port.start();
});

async function turnOff() {
  const { response } = await dialog.showMessageBox(win, {
    message: 'Turn LivePatch off?',
    detail: 'Your other sound devices come back, and nothing goes through LivePatch until you open it again.',
    buttons: ['Turn off', 'Cancel'],
    cancelId: 1,
  });
  if (response !== 0) return;
  await service('disable', '--now', 'livepatch-core.service');
  app.quit();
}

Menu.setApplicationMenu(Menu.buildFromTemplate([
  {
    label: 'LivePatch',
    submenu: [
      { label: 'Turn LivePatch off…', click: turnOff },
      { type: 'separator' },
      { label: 'Close the window (sound goes on)', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
    ],
  },
  { label: 'View', submenu: [{ role: 'togglefullscreen' }, { role: 'reload' }, { role: 'toggleDevTools' }] },
]));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    if (!process.env.LIVEPATCH_SOCKET) {
      // An update replaces the file of a core that goes on running.
      const pid = Number((await service('show', '-p', 'MainPID', '--value', 'livepatch-core.service')) ?? 0);
      const outdated = pid > 0 && await require('node:fs/promises').readlink(`/proc/${pid}/exe`).then((exe) => exe.endsWith(' (deleted)'), () => false);
      // On from now on, and at every login.
      await service('daemon-reload');
      await service('enable', 'livepatch-core.service');
      await service(outdated ? 'restart' : 'start', 'livepatch-core.service');
    }
    open();
  });
}
