// Prueba el camino de audio real: AudioContext 16 kHz + pcm-worklet → bloques PCM de 100 ms.
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true } });
  await win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  const r = await win.webContents.executeJavaScript(`(async () => {
    const ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.audioWorklet.addModule('pcm-worklet.js');
    const node = new AudioWorkletNode(ctx, 'pcm-worklet');
    const osc = ctx.createOscillator(); osc.connect(node); osc.start();
    const sizes = []; let peak = 0;
    node.port.onmessage = e => { sizes.push(e.data.byteLength); const a = new Int16Array(e.data); for (const v of a) peak = Math.max(peak, Math.abs(v)); };
    await ctx.resume();
    await new Promise(r => setTimeout(r, 1500));
    return { rate: ctx.sampleRate, blocks: sizes.length, bytes: [...new Set(sizes)], peak };
  })()`);
  console.log('AUDIO', JSON.stringify(r));
  app.quit();
});
