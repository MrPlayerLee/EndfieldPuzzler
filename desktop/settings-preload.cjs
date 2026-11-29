const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('puzzler', {
  state: () => ipcRenderer.invoke('state'),
  bind: (action, key) => ipcRenderer.invoke('bind', action, key),
  recording: enabled => ipcRenderer.send('recording', enabled),
  recorded: fn => ipcRenderer.on('recorded', (_event, key) => fn(key)),
  changed: fn => ipcRenderer.on('changed', (_event, state) => fn(state))
});
