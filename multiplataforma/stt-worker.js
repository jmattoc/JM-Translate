// Proceso aparte para la voz a texto local: así la ventana nunca se traba mientras decodifica.
// Un solo motor (Parakeet) en memoria, compartido por varios canales: 'ellos' (la reunión) y 'yo' (tu micrófono).
const { LocalStt, VoicePrint, createRecognizer } = require('./local-stt');

const LAG_MS = 600; // si el audio llega con más atraso que esto, se saltan los textos provisionales hasta alcanzar
const post = m => process.parentPort.postMessage(m);
const channels = new Map(); // ch → { stt, gen }
let recognizer = null, vp = null;
const engine = dir => (recognizer = recognizer || createRecognizer(dir));

function toFloat(buf) {
  const i16 = new Int16Array(buf), f = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32768;
  return f;
}

process.parentPort.on('message', e => {
  const m = e.data;
  const c = m.ch !== undefined ? channels.get(m.ch) : null;
  const fail = err => post({ type: 'error', ch: m.ch, gen: c ? c.gen : m.gen, error: err.message });
  if (m.type === 'init') {
    try {
      const stt = new LocalStt(m.modelsDir, msg => { const now = channels.get(m.ch); if (now && now.gen === m.gen) post({ type: 'msg', ch: m.ch, gen: m.gen, msg }); }, undefined, { ...(m.opts || {}), recognizer: engine(m.modelsDir) });
      channels.set(m.ch, { stt, gen: m.gen });
      post({ type: 'ready', ch: m.ch, gen: m.gen });
    } catch (err) { fail(err); }
  } else if (m.type === 'close') {
    channels.delete(m.ch);
  } else if (m.type === 'audio' && c) {
    try { c.stt.lagging = !!m.at && Date.now() - m.at > LAG_MS; c.stt.feed(new Int16Array(m.buf)); } catch (err) { fail(err); }
  } else if (m.type === 'voice' && c) {
    try { c.stt.setVoice(m.voicePrint, m.minScore); if (m.guessEnd !== undefined) c.stt.guessEnd = !!m.guessEnd; if (m.live !== undefined) c.stt.live = !!m.live; } catch (err) { fail(err); }
  } else if (m.type === 'end' && c) {
    try { c.stt.endNow(); } catch (err) { fail(err); }
  } else if (m.type === 'decode') {
    // Transcribe una grabación completa (entrenador de pronunciación / simulacro).
    try {
      const rec = engine(m.modelsDir), stream = rec.createStream();
      stream.acceptWaveform({ samples: toFloat(m.buf), sampleRate: 16000 });
      rec.decode(stream);
      post({ type: 'decoded', id: m.id, text: (rec.getResult(stream).text || '').trim() });
    } catch (err) { post({ type: 'decoded', id: m.id, text: '', error: err.message }); }
  } else if (m.type === 'enroll') {
    // «Registrar mi voz»: huella promedio de tu grabación, por tramos de 3 s (así no pesa un solo momento).
    try {
      vp = vp || new VoicePrint(m.modelsDir);
      const f = toFloat(m.buf), step = 16000 * 3, sum = [];
      let n = 0;
      for (let o = 0; o + 16000 <= f.length; o += step) {
        const emb = vp.embed(f.subarray(o, Math.min(f.length, o + step)));
        emb.forEach((v, k) => { sum[k] = (sum[k] || 0) + v; });
        n++;
      }
      post({ type: 'enrolled', id: m.id, print: n ? sum.map(v => v / n) : null, parts: n });
    } catch (err) { post({ type: 'enrolled', id: m.id, print: null, error: err.message }); }
  }
});
