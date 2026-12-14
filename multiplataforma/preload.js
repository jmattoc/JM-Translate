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
  onSayHotkey: cb => ipcRenderer.on('hotkey:say', () => cb()),
  say: (id, spanish, context) => ipcRenderer.invoke('ai:say', id, spanish, context),
  decode: buf => ipcRenderer.invoke('stt:decode', buf),
  feedback: (question, model, said) => ipcRenderer.invoke('ai:feedback', question, model, said),
  compareWords: (expected, heard) => ipcRenderer.invoke('words:compare', expected, heard),
  summary: data => ipcRenderer.invoke('ai:summary', data),
  showFile: file => ipcRenderer.invoke('file:show', file),
  phoneApply: () => ipcRenderer.invoke('phone:apply'),
  phonePush: answer => ipcRenderer.send('phone:push', answer),
  localAvailable: () => ipcRenderer.invoke('stt:local-available'),
  sttStart: () => ipcRenderer.invoke('stt:start'),
  sttAudio: buf => ipcRenderer.send('stt:audio', buf),
  sttStop: () => ipcRenderer.send('stt:stop'),
  onStt: (onMessage, onError) => {
    ipcRenderer.on('stt:message', (_e, m) => onMessage(m));
    ipcRenderer.on('stt:error', (_e, err) => onError(err));
  },
});
