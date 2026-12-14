const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jmc', {
  platform: process.platform,
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: patch => ipcRenderer.invoke('config:set', patch),
  translate: text => ipcRenderer.invoke('ai:translate', text),
  copilot: (question, context) => ipcRenderer.invoke('ai:copilot', question, context),
});
