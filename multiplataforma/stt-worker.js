// Proceso aparte para la voz a texto local: así la ventana nunca se traba mientras decodifica.
const { LocalStt } = require('./local-stt');

let stt = null;
process.parentPort.on('message', e => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      stt = new LocalStt(m.modelsDir, msg => process.parentPort.postMessage({ type: 'msg', msg }), undefined, m.opts || {});
      process.parentPort.postMessage({ type: 'ready' });
    } catch (err) {
      process.parentPort.postMessage({ type: 'error', error: err.message });
    }
  } else if (m.type === 'decode' && stt) {
    // Transcribe una grabación completa (entrenador de pronunciación / simulacro).
    try {
      const i16 = new Int16Array(m.buf);
      const f = new Float32Array(i16.length);
      for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32768;
      process.parentPort.postMessage({ type: 'decoded', id: m.id, text: stt.decode(f) });
    } catch (err) {
      process.parentPort.postMessage({ type: 'decoded', id: m.id, text: '', error: err.message });
    }
  } else if (m.type === 'end' && stt) {
    try { stt.endNow(); } catch (err) { process.parentPort.postMessage({ type: 'error', error: err.message }); }
  } else if (m.type === 'audio' && stt) {
    try { stt.feed(new Int16Array(m.buf)); } catch (err) { process.parentPort.postMessage({ type: 'error', error: err.message }); }
  }
});
