const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('livepatchLine', (on) => {
  const { port1, port2 } = new MessageChannel();
  let closed = false;
  port1.onmessage = ({ data }) => {
    if (closed) return;
    if (data === 'open') on.open();
    else if (data === 'close') (closed = true), on.close();
    else on.data(data);
  };
  ipcRenderer.postMessage('dial', null, [port2]);
  return { send: (data) => port1.postMessage(data), close: () => port1.close() };
});

// A mixer in a window of its own, and the way between that and the workspace.
contextBridge.exposeInMainWorld('livepatchWindow', {
  openMixer: (id) => ipcRenderer.send('open-mixer', id),
  openWorkspace: () => ipcRenderer.send('open-workspace'),
  fullscreen: () => ipcRenderer.send('fullscreen'),
  close: () => ipcRenderer.send('close'),
  watch: (changed) => {
    ipcRenderer.on('window', (_, now) => changed(now));
    ipcRenderer.invoke('window').then(changed);
  },
  onMixer: (asked) => ipcRenderer.on('mixer', (_, id) => asked(id)),
});

contextBridge.exposeInMainWorld('livepatchApp', {
  version: () => ipcRenderer.invoke('version'),
  startAtLogin: () => ipcRenderer.invoke('starts-at-login'),
  setStartAtLogin: (on) => ipcRenderer.invoke('start-at-login', on),
  update: {
    /** { state: 'none' | 'fetching' | 'ready' | 'restarting', version?, notes, part, problem } */
    now: () => ipcRenderer.invoke('update'),
    watch: (changed) => {
      const listen = (_, update) => changed(update);
      ipcRenderer.on('update', listen);
      return () => ipcRenderer.off('update', listen);
    },
    look: () => ipcRenderer.invoke('update-look'),
    restart: () => ipcRenderer.invoke('update-restart'),
  },
});
