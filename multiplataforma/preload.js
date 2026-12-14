const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jmc', {
  platform: process.platform,
  log: line => ipcRenderer.send('log', String(line)),
  diagnoseCapture: () => ipcRenderer.invoke('capture:diagnose'),
  openCaptureSettings: () => ipcRenderer.invoke('capture:open-settings'),
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: patch => ipcRenderer.invoke('config:set', patch),
  translate: text => ipcRenderer.invoke('ai:translate', text),
  copilot: (id, question, context) => ipcRenderer.invoke('ai:copilot', id, question, context),
  onCopilotPartial: cb => ipcRenderer.on('ai:copilot-partial', (_e, id, partial) => cb(id, partial)),
  prepare: () => ipcRenderer.invoke('ai:prepare'),
  onAnswerHotkey: cb => ipcRenderer.on('hotkey:answer', () => cb()),
  localAvailable: () => ipcRenderer.invoke('stt:local-available'),
  sttStart: () => ipcRenderer.invoke('stt:start'),
  sttAudio: buf => ipcRenderer.send('stt:audio', buf),
  sttStop: () => ipcRenderer.send('stt:stop'),
  onStt: (onMessage, onError) => {
    ipcRenderer.on('stt:message', (_e, m) => onMessage(m));
    ipcRenderer.on('stt:error', (_e, err) => onError(err));
  },
});
