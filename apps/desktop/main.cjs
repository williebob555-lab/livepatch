// The window. It holds no patch and touches no sound: both live in livepatch-core,
// which goes on when this ends.
const { app, BrowserWindow, ipcMain, shell, Menu, dialog, net, powerMonitor, protocol } = require('electron');
const { execFile } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { readlink } = require('node:fs/promises');
const { homedir } = require('node:os');
const { dirname, join, normalize } = require('node:path');
const { pathToFileURL } = require('node:url');
const { connect } = require('node:net');
const updates = require('./dist/update.cjs');

const socketPath = process.env.LIVEPATCH_SOCKET || join(process.env.XDG_RUNTIME_DIR || '/nowhere', 'livepatch/core.sock');
const version = app.getVersion();
// Both are crates/lp-start, which finds the version to start.
const launcher = (part) => `${process.env.LIVEPATCH_BIN || '/usr/bin'}/livepatch-${part}`;
const versionsFolder = process.env.LIVEPATCH_DATA || join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'livepatch');
const pageFolder = join(__dirname, 'dist/page');
const page = 'livepatch://app/';
const service = (...what) => new Promise((done) => execFile('systemctl', ['--user', ...what], (error, out) => done(error ? undefined : out)));

// The app from before keeps its things in "livepatch".
app.setPath('userData', join(app.getPath('appData'), 'livepatch-window'));

// Its own address, so that what the page keeps does not depend on where a version lies.
protocol.registerSchemesAsPrivileged([{ scheme: 'livepatch', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

/** The workspace, and one mixer alone. Each is there or not, and neither needs the other. */
let win;
let mixerWin;
const isOpen = (window) => !!window && !window.isDestroyed();
/** Where a question of the app belongs. */
const front = () => [BrowserWindow.getFocusedWindow(), win, mixerWin].find(isOpen);
const ask = (question) => (front() ? dialog.showMessageBox(front(), question) : dialog.showMessageBox(question));

function makeWindow(size, query) {
  const made = new BrowserWindow({
    title: 'LivePatch',
    backgroundColor: '#1b1c1f',
    icon: join(__dirname, 'icon.png'),
    ...size,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false },
  });
  made.loadURL(`${page}index.html${query}`);
  // The page is all there is. Links open in the browser.
  made.webContents.on('will-navigate', (event) => event.preventDefault());
  return made;
}

function bring(window) {
  if (window.isMinimized()) window.restore();
  window.focus();
}

function openWorkspace() {
  if (isOpen(win)) return bring(win);
  win = makeWindow({ width: 1440, height: 900, minWidth: 800, minHeight: 500 }, '');
  const mine = win;
  mine.webContents.setWindowOpenHandler(({ url }) => {
    // A panel that was pulled out. The page fills it and says where it goes.
    if (url.split(/[?#]/)[0] === `${page}popout.html`) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          backgroundColor: '#1b1c1f',
          icon: join(__dirname, 'icon.png'),
          webPreferences: { preload: undefined, sandbox: true, contextIsolation: true, spellcheck: false },
        },
      };
    }
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mine.webContents.on('did-create-window', (child) => {
    child.removeMenu();
    child.webContents.on('will-navigate', (event) => event.url.startsWith(`${page}popout.html`) || event.preventDefault());
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mine.once('closed', () => child.isDestroyed() || child.close());
  });
}

/** How the window of the mixer was left: its size, and whether it filled the screen. */
const mixerFile = () => join(app.getPath('userData'), 'mixer-window.json');
function mixerLeft() {
  try {
    const { width, height, full, maximized } = JSON.parse(readFileSync(mixerFile(), 'utf8'));
    if (width >= 480 && height >= 320) return { width, height, full: !!full, maximized: !!maximized };
  } catch {
    // It was never open.
  }
  return { width: 1200, height: 720, full: false, maximized: false };
}
/** Opens the window with this mixer, or with the one that it showed last when `id` is empty. */
function openMixer(id) {
  if (isOpen(mixerWin)) {
    if (id) mixerWin.webContents.send('mixer', id);
    return bring(mixerWin);
  }
  const { width, height, full, maximized } = mixerLeft();
  // Nothing but the mixer: the menu comes with Alt.
  mixerWin = makeWindow({ title: 'Mixer – LivePatch', width, height, minWidth: 480, minHeight: 320, autoHideMenuBar: true, fullscreen: full }, `?mixer=${encodeURIComponent(id)}`);
  const mine = mixerWin;
  if (maximized && !full) mine.maximize();
  mine.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const tellWindow = () => mine.webContents.send('window', { full: mine.isFullScreen() });
  mine.on('enter-full-screen', tellWindow);
  mine.on('leave-full-screen', tellWindow);
  mine.on('close', () => {
    const { width, height } = mine.getNormalBounds();
    try {
      writeFileSync(mixerFile(), JSON.stringify({ width, height, full: mine.isFullScreen(), maximized: mine.isMaximized() }));
    } catch (error) {
      console.error('The size of the window was not kept:', error);
    }
  });
}
/** What was asked for on the command line: `--mixer` or `--mixer=<id>`, and `--workspace` to have both. */
function wanted(given) {
  const mixer = given.find((argument) => /^--mixer(=|$)/.test(argument));
  return { mixer: mixer && mixer.slice('--mixer='.length), workspace: !mixer || given.includes('--workspace') };
}
function openWhat({ mixer, workspace }) {
  if (workspace) openWorkspace();
  if (mixer !== undefined) openMixer(mixer);
}
ipcMain.on('open-mixer', (_, id) => openMixer(String(id ?? '')));
ipcMain.on('open-workspace', () => openWorkspace());
ipcMain.on('fullscreen', ({ sender }) => {
  const window = BrowserWindow.fromWebContents(sender);
  window?.setFullScreen(!window.isFullScreen());
});
ipcMain.on('close', ({ sender }) => BrowserWindow.fromWebContents(sender)?.close());
ipcMain.handle('window', ({ sender }) => ({ full: !!BrowserWindow.fromWebContents(sender)?.isFullScreen() }));

/** Tells `lp-start` that this version of the window works: the page has loaded and talks to the core. */
function worked() {
  const file = process.env.LIVEPATCH_WORKED;
  if (!file || existsSync(file)) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '');
}

// One line to the core for each time that the page dials.
ipcMain.on('dial', (event) => {
  const [port] = event.ports;
  const socket = connect(socketPath);
  socket.on('connect', () => port.postMessage('open'));
  socket.once('data', worked);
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

/** Written by lp-start when it starts the core. */
function runningVersion() {
  try {
    return readFileSync(join(process.env.XDG_RUNTIME_DIR, 'livepatch/version'), 'utf8').trim();
  } catch {
    return undefined;
  }
}

async function turnOff() {
  const { response } = await ask({
    message: 'Turn LivePatch off?',
    detail: 'Your other sound devices come back, and nothing goes through LivePatch until you open it again.',
    buttons: ['Turn off', 'Cancel'],
    cancelId: 1,
  });
  if (response !== 0) return;
  await service('disable', '--now', 'livepatch-core.service');
  app.quit();
}

// ---- updates ----------------------------------------------------------------

/** What the page can show. `part` goes from 0 to 1 while one is fetched. */
let update = { state: 'none', version: undefined, notes: '', part: 0, problem: '' };

function tell(change) {
  update = { ...update, ...change };
  for (const window of [win, mixerWin]) if (isOpen(window)) window.webContents.send('update', update);
  makeMenu();
}

let looking;
/** Finds and fetches a new version. What runs goes on as it is. When somebody `asked`,
 *  a version that did not start here gets another try. */
async function look(asked = false) {
  if (asked && looking) await looking;
  looking ??= (async () => {
    try {
      const have = (await updates.waiting(versionsFolder, version)) ?? version;
      const release = await updates.look(updates.github, have, net.fetch);
      let failed = release && updates.hasFailed(versionsFolder, release.version);
      if (failed && asked) {
        await updates.forgive(versionsFolder, release.version);
        failed = false;
      }
      if (release && !failed) {
        tell({ state: 'fetching', version: release.version, notes: release.notes, part: 0, problem: '' });
        let shown = 0;
        await updates.fetchRelease(release, versionsFolder, updates.github, net.fetch, (part) => {
          if (part - shown > 0.01) tell({ part: (shown = part) });
        });
      }
      const ready = await updates.waiting(versionsFolder, version);
      if (!ready) tell({ state: 'none', version: undefined, problem: failed ? `Version ${release.version} is out, but did not start here. Look now to try it again.` : '' });
      else if (update.state !== 'ready' || update.version !== ready) {
        tell({ state: 'ready', version: ready, part: 1, problem: '' });
        void offer();
      }
    } catch (error) {
      console.error('No update:', error);
      // One that was fetched before is still good.
      const ready = await updates.waiting(versionsFolder, version);
      tell({ state: ready ? 'ready' : 'none', version: ready, problem: updates.explain(error) });
    } finally {
      looking = undefined;
    }
  })();
  return looking;
}

async function offer() {
  const { response } = await ask({
    message: `LivePatch ${update.version} is ready`,
    detail: `${update.notes ? `${update.notes}\n\n` : ''}Restarting LivePatch stops the sound for a few seconds. Your setup stays as it is. If you do it later, the new version starts together with your computer.`,
    buttons: ['Restart LivePatch', 'Later'],
    cancelId: 1,
  });
  if (response === 0) await restart();
}

async function restart() {
  const next = await updates.waiting(versionsFolder, version);
  if (!next) return tell({ state: 'none', version: undefined, problem: '' });
  tell({ state: 'restarting' });
  await service('restart', 'livepatch-core.service');
  const end = Date.now() + 30_000;
  while (!updates.hasWorked(versionsFolder, next) && !updates.hasFailed(versionsFolder, next) && Date.now() < end) {
    await new Promise((done) => setTimeout(done, 200));
  }
  if (updates.hasWorked(versionsFolder, next)) {
    const others = process.argv.slice(1).filter((argument) => argument.startsWith('--') && !/^--(mixer|workspace)(=|$)/.test(argument));
    // With the windows that are open now.
    app.relaunch({ execPath: launcher('window'), args: [...others, ...(isOpen(mixerWin) ? ['--mixer'] : []), ...(isOpen(win) ? ['--workspace'] : [])] });
    app.quit();
    return;
  }
  if (!updates.hasFailed(versionsFolder, next)) {
    await new Promise((done) => execFile(launcher('core'), ['--give-up', next], done));
    await service('restart', 'livepatch-core.service');
  }
  tell({ state: 'none', version: undefined, problem: `Version ${next} did not start.` });
  await ask({
    message: `LivePatch ${next} did not start`,
    detail: `You are back on ${version}, with your setup as it was.`,
  });
}

async function lookNow() {
  await look(true);
  if (update.state === 'ready') return;
  await ask({
    message: update.problem ? 'No answer about updates' : `LivePatch ${version} is the newest version`,
    detail: update.problem,
  });
}

ipcMain.handle('update', () => update);
ipcMain.handle('update-look', () => look(true));
ipcMain.handle('update-restart', () => restart());
ipcMain.handle('version', () => version);
ipcMain.handle('starts-at-login', async () => (await service('is-enabled', 'livepatch-core.service'))?.trim() === 'enabled');
ipcMain.handle('start-at-login', (_, on) => service(on ? 'enable' : 'disable', 'livepatch-core.service'));

const makeMenu = () => Menu.setApplicationMenu(Menu.buildFromTemplate([
  {
    label: 'LivePatch',
    submenu: [
      update.state === 'ready'
        ? { label: `Restart into ${update.version}…`, click: offer }
        : { label: 'Look for updates', enabled: update.state === 'none', click: lookNow },
      { label: 'Turn LivePatch off…', click: turnOff },
      { type: 'separator' },
      { label: 'Mixer in its own window', accelerator: 'CmdOrCtrl+M', click: () => openMixer('') },
      { label: 'Workspace', click: openWorkspace },
      { type: 'separator' },
      { label: 'Close the window (sound goes on)', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
    ],
  },
  { label: 'View', submenu: [{ role: 'togglefullscreen' }, { role: 'reload' }, { role: 'toggleDevTools' }] },
]));

/** Whether this is the only one. One that was just closed needs about a second to be gone, and until
 *  then it looks like one that is open: somebody who opens the window again would get none. */
async function alone() {
  for (let i = 0; i < 25; i++) {
    if (app.requestSingleInstanceLock({ again: i > 0, ...wanted(process.argv) })) return true;
    await new Promise((done) => setTimeout(done, 200));
  }
  return false;
}

void alone().then((only) => {
  if (!only) return app.quit();
  app.on('second-instance', (_event, _arguments, _folder, more) => {
    if (!more?.again && app.isReady()) openWhat({ workspace: true, ...more });
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    if (!process.env.LIVEPATCH_SOCKET) {
      // An update replaces the file of a core that goes on running.
      const pid = Number((await service('show', '-p', 'MainPID', '--value', 'livepatch-core.service')) ?? 0);
      const replaced = pid > 0 && await readlink(`/proc/${pid}/exe`).then((exe) => exe.endsWith(' (deleted)'), () => false);
      const outdated = replaced || (pid > 0 && runningVersion() !== version);
      await service('daemon-reload');
      // On from now on, and at every login, unless somebody has turned that off.
      const chosen = join(app.getPath('userData'), 'login-chosen');
      if (!existsSync(chosen)) {
        await service('enable', 'livepatch-core.service');
        writeFileSync(chosen, '');
      }
      await service(outdated ? 'restart' : 'start', 'livepatch-core.service');
    }
    protocol.handle('livepatch', (request) => {
      const { pathname } = new URL(request.url);
      const file = normalize(join(pageFolder, decodeURIComponent(pathname)));
      if (!file.startsWith(`${pageFolder}/`) || !existsSync(file)) return new Response('', { status: 404 });
      return net.fetch(pathToFileURL(file).href);
    });
    makeMenu();
    openWhat(wanted(process.argv));
    void updates.tidy(versionsFolder, version);
    // Not in the way of the start.
    setTimeout(() => look(), 5_000);
    setInterval(() => look(), 6 * 3600_000);
    // The network needs a moment after sleep.
    powerMonitor.on('resume', () => setTimeout(() => look(), 20_000));
  });
});
