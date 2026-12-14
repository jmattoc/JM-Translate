// Proceso aparte para la voz a texto local: así la ventana nunca se traba mientras decodifica.
const { LocalStt } = require('./local-stt');

let stt = null;
process.parentPort.on('message', e => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      stt = new LocalStt(m.modelsDir, msg => process.parentPort.postMessage({ type: 'msg', msg }));
      process.parentPort.postMessage({ type: 'ready' });
    } catch (err) {
      process.parentPort.postMessage({ type: 'error', error: err.message });
    }
  } else if (m.type === 'audio' && stt) {
    try { stt.feed(new Int16Array(m.buf)); } catch (err) { process.parentPort.postMessage({ type: 'error', error: err.message }); }
  }
});
