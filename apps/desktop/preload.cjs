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
