// Baja el motor de voz la primera vez (~490 MB, una sola vez) cuando no lo bajó el lanzador: es lo que pasa en la app instalada.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { modelsReady, MODEL_DIR_NAME } = require('./local-stt');

const BASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/';

/** Descarga a un archivo «.part» y lo renombra solo si llegó completo: nunca queda un modelo a medias. */
async function download(url, dest, onProgress = () => {}) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error('descarga ' + res.status);
  const total = Number(res.headers.get('content-length')) || 0;
  let got = 0, lastPct = -1;
  const count = new Transform({ transform(chunk, _enc, cb) {
    got += chunk.length;
    const pct = total ? Math.floor(got / total * 100) : 0;
    if (pct !== lastPct) { lastPct = pct; onProgress(pct); }
    cb(null, chunk);
  } });
  await pipeline(Readable.fromWeb(res.body), count, fs.createWriteStream(dest + '.part'));
  if (total && got !== total) throw new Error('archivo incompleto');
  fs.renameSync(dest + '.part', dest);
}

let running = null;
function ensureModels(dir, onProgress = () => {}, base = BASE) {
  if (modelsReady(dir)) return Promise.resolve();
  if (running) return running;
  running = (async () => {
    fs.mkdirSync(dir, { recursive: true });
    const vad = path.join(dir, 'silero_vad.onnx');
    if (!fs.existsSync(vad)) await download(base + 'silero_vad.onnx', vad);
    const tar = path.join(dir, MODEL_DIR_NAME + '.tar.bz2');
    await download(base + MODEL_DIR_NAME + '.tar.bz2', tar, pct => onProgress(`Descargando el motor de voz (solo la primera vez)… ${pct} %`));
    onProgress('Instalando el motor de voz…');
    // Se descomprime aparte y se mueve al final: si se cierra la app a la mitad, no queda un motor incompleto.
    const tmp = path.join(dir, '.instalando');
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp);
    await new Promise((res, rej) => execFile('tar', ['xjf', tar, '-C', tmp], err => (err ? rej(err) : res())));
    fs.rmSync(path.join(dir, MODEL_DIR_NAME), { recursive: true, force: true });
    fs.renameSync(path.join(tmp, MODEL_DIR_NAME), path.join(dir, MODEL_DIR_NAME));
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.unlinkSync(tar);
    if (!modelsReady(dir)) throw new Error('faltan archivos del motor');
  })().finally(() => { running = null; });
  return running;
}

module.exports = { ensureModels, download };
