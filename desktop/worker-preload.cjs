const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('inference', {
  listen(callback) {
    ipcRenderer.on('frame', (_event, frame) => callback(frame));
  },
  finish(result) { ipcRenderer.send('result', result); }
});
