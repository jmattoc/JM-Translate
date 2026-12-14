const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jmc', {
  platform: process.platform,
  log: line => ipcRenderer.send('log', String(line)),
  diagnoseCapture: () => ipcRenderer.invoke('capture:diagnose'),
  openCaptureSettings: () => ipcRenderer.invoke('capture:open-settings'),
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: patch => ipcRenderer.invoke('config:set', patch),
  translate: text => ipcRenderer.invoke('ai:translate', text),
  copilot: (question, context) => ipcRenderer.invoke('ai:copilot', question, context),
  localAvailable: () => ipcRenderer.invoke('stt:local-available'),
  sttStart: () => ipcRenderer.invoke('stt:start'),
  sttAudio: buf => ipcRenderer.send('stt:audio', buf),
  sttStop: () => ipcRenderer.send('stt:stop'),
  onStt: (onMessage, onError) => {
    ipcRenderer.on('stt:message', (_e, m) => onMessage(m));
    ipcRenderer.on('stt:error', (_e, err) => onError(err));
  },
});
