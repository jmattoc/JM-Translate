// Proceso aparte para la voz a texto local: así la ventana nunca se traba mientras decodifica.
const { LocalStt, VoicePrint } = require('./local-stt');
let vp = null;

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
  } else if (m.type === 'enroll') {
    // «Registrar mi voz»: huella promedio de tu grabación, por tramos de 3 s (así no pesa un solo momento).
    try {
      vp = vp || new VoicePrint(m.modelsDir);
      const i16 = new Int16Array(m.buf);
      const f = new Float32Array(i16.length);
      for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32768;
      const step = 16000 * 3, sum = [];
      let n = 0;
      for (let o = 0; o + 16000 <= f.length; o += step) {
        const e = vp.embed(f.subarray(o, Math.min(f.length, o + step)));
        e.forEach((v, k) => { sum[k] = (sum[k] || 0) + v; });
        n++;
      }
      process.parentPort.postMessage({ type: 'enrolled', id: m.id, print: n ? sum.map(v => v / n) : null, parts: n });
    } catch (err) {
      process.parentPort.postMessage({ type: 'enrolled', id: m.id, print: null, error: err.message });
    }
  } else if (m.type === 'end' && stt) {
    try { stt.endNow(); } catch (err) { process.parentPort.postMessage({ type: 'error', error: err.message }); }
  } else if (m.type === 'audio' && stt) {
    try { stt.feed(new Int16Array(m.buf)); } catch (err) { process.parentPort.postMessage({ type: 'error', error: err.message }); }
  }
});
