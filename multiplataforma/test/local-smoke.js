// Prueba el motor local dentro de Electron (proceso aparte), con un audio de ejemplo.
// Uso: MODELS_DIR=/ruta/models xvfb-run -a npx electron test/local-smoke.js audio.wav
const { app, utilityProcess } = require('electron');
const path = require('path');
app.whenReady().then(() => {
  const sherpa = require('sherpa-onnx-node');
  const wave = sherpa.readWave(process.argv[process.argv.length - 1], false);
  const w = utilityProcess.fork(path.join(__dirname, '..', 'stt-worker.js'));
  const t0 = Date.now();
  w.on('message', m => {
    if (m.type === 'ready') {
      console.log('LISTO en', (Date.now() - t0) / 1000, 's');
      const s = new Float32Array(wave.samples.length + 32000); s.set(wave.samples);
      for (let i = 0; i < s.length; i += 1600) {
        const blk = s.subarray(i, i + 1600); const pcm = new Int16Array(blk.length);
        for (let j = 0; j < blk.length; j++) pcm[j] = Math.max(-1, Math.min(1, blk[j])) * 32767;
        w.postMessage({ type: 'audio', buf: pcm.buffer });
      }
    } else if (m.type === 'msg') {
      console.log('MSG', JSON.stringify(m.msg.type === 'Results' ? { final: m.msg.is_final, text: m.msg.channel.alternatives[0].transcript } : m.msg));
      if (m.msg.type === 'UtteranceEnd') { w.kill(); app.quit(); }
    } else console.log('OTRO', JSON.stringify(m));
  });
  w.postMessage({ type: 'init', modelsDir: process.env.MODELS_DIR });
  setTimeout(() => { console.log('TIEMPO AGOTADO'); app.quit(); }, 60000);
});
