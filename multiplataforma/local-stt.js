// Voz a texto dentro de la computadora (sin internet ni costo): Silero VAD + Parakeet TDT 0.6B v3 (sherpa-onnx).
// Emite mensajes con la misma forma que Deepgram, así la página los trata igual:
//   {type:'Results', is_final:false, ...}  texto provisional mientras hablan
//   {type:'Results', is_final:true,  ...}  frase terminada
//   {type:'UtteranceEnd'}                   ~1 s de silencio tras hablar: fin de turno
const fs = require('fs');
const path = require('path');
const os = require('os');
const { looksEnglish } = require('./ai');
// Hilos por motor: hay hasta dos motores a la vez (la reunión y tu micrófono). Con 4 cada uno se peleaban el procesador.
// Ahora depende de los núcleos: 8 núcleos → 2 hilos por motor (4 en total, la mitad), 12 o más → 4. Nunca menos de 2,
// para no alargar la espera de cada frase.
const STT_THREADS = Math.max(2, Math.min(4, Math.floor((os.cpus() || []).length / 3)));

const RATE = 16000;
const CUT_FROM = 6, CUT_MAX = 9; // segundos; medido con dos lectoras reales: tramos más largos hacían saltar palabras
const MODEL_DIR_NAME = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
const SPEAKER_MODEL = 'wespeaker_en_voxceleb_resnet34_LM.onnx'; // reconoce QUIÉN habla (huella de voz), ~26 MB
const LAUGH_DIR = 'sherpa-onnx-ced-tiny-audio-tagging-2024-04-19'; // reconoce QUÉ sonido es (risa, risita, carcajada…), ~6 MB
const LAUGH_LABELS = new Set(['Laughter', 'Giggle', 'Snicker', 'Belly laugh', 'Chuckle, chortle', 'Baby laughter']);

/** Detector de risa por cómo suena (no por las letras): risa, risita, carcajada, risa contenida, resoplido. */
class LaughDetector {
  constructor(modelsDir, sherpa = require('sherpa-onnx-node')) {
    const d = path.join(modelsDir, LAUGH_DIR);
    this.at = new sherpa.AudioTagging({ model: { ced: path.join(d, 'model.int8.onnx'), numThreads: 1, debug: false }, labels: path.join(d, 'class_labels_indices.csv') });
  }
  static ready(modelsDir) { return fs.existsSync(path.join(modelsDir, LAUGH_DIR, 'model.int8.onnx')); }
  /** 0..1: cuánto suena a risa este pedazo. */
  score(samples) {
    const st = this.at.createStream();
    st.acceptWaveform({ sampleRate: RATE, samples });
    const ev = this.at.compute(st, 10);
    let best = 0;
    for (const e of ev) if (LAUGH_LABELS.has(e.name)) best = Math.max(best, e.prob);
    return best;
  }
  /** Dónde está la risa dentro del tramo: [inicio, fin] en muestras, o null. Ventanas de 0.6 s cada 0.3 s. */
  region(samples, min = 0.3) {
    const win = Math.round(RATE * 0.6), hop = Math.round(RATE * 0.3);
    let a = -1, b = -1;
    for (let o = 0; o + win <= samples.length; o += hop) {
      if (this.score(samples.subarray(o, o + win)) >= min) { if (a < 0) a = o; b = o + win; }
    }
    return a < 0 ? null : [a, b];
  }
}

function cosine(a, b) {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return x && y ? d / Math.sqrt(x * y) : 0;
}

/** Huella de voz: un vector por tramo de audio. Sirve para «Solo traducir mi voz». */
class VoicePrint {
  constructor(modelsDir, sherpa = require('sherpa-onnx-node')) {
    this.ex = new sherpa.SpeakerEmbeddingExtractor({ model: path.join(modelsDir, SPEAKER_MODEL), numThreads: 2, debug: false }); // con 1 hilo el chequeo de cada frase tardaba el doble
  }
  static ready(modelsDir) { return fs.existsSync(path.join(modelsDir, SPEAKER_MODEL)); }
  embed(samples) {
    const st = this.ex.createStream();
    st.acceptWaveform({ samples, sampleRate: RATE });
    st.inputFinished();
    return Array.from(this.ex.compute(st, false)); // false: Electron no admite buffers externos
  }
}
const INTERIM_EVERY = RATE * 1.0;   // texto provisional cada ~1 s de voz
const TURN_END_SILENCE = RATE * 1.0; // 1 s de silencio = terminó de hablar

function modelPaths(modelsDir) {
  const dir = path.join(modelsDir, MODEL_DIR_NAME);
  return {
    vad: path.join(modelsDir, 'silero_vad.onnx'),
    encoder: path.join(dir, 'encoder.int8.onnx'),
    decoder: path.join(dir, 'decoder.int8.onnx'),
    joiner: path.join(dir, 'joiner.int8.onnx'),
    tokens: path.join(dir, 'tokens.txt'),
  };
}

function modelsReady(modelsDir) {
  return Object.values(modelPaths(modelsDir)).every(p => fs.existsSync(p));
}

/** Cómo hablaste ese tramo: palabras por segundo y volumen (dB). Sirve para que tu voz en inglés acompañe tu ánimo. */
function prosody(samples, text) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  const secs = samples.length / RATE;
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  return { wps: secs > 0.3 ? Math.round((words / secs) * 100) / 100 : 0, db: rms > 0 ? Math.round(20 * Math.log10(rms) * 10) / 10 : -90, secs: Math.round(secs * 10) / 10 };
}

const msg = (text, isFinal) => ({ type: 'Results', is_final: isFinal, speech_final: false, channel: { alternatives: [{ transcript: text }] } });

/** El motor de voz a texto (Parakeet). Es lo que más memoria usa: se carga UNA vez y lo comparten todos los canales. */
function createRecognizer(modelsDir, sherpa = require('sherpa-onnx-node'), threads = STT_THREADS) {
  const p = modelPaths(modelsDir);
  return new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: p.encoder, decoder: p.decoder, joiner: p.joiner },
      tokens: p.tokens,
      numThreads: threads,
      provider: 'cpu',
      modelType: 'nemo_transducer',
    },
  });
}

const countWords = t => String(t).split(/\s+/).filter(Boolean).length;
const EN_WORDS = new Set("the of with and when was were is it it's that this to you they they're he she my for at we had have what when's i i'm oh yeah yes your from but not are do did all time great his her".split(' '));
/** ¿Hay inglés metido en el texto? (palabras que en español no existen) */
function englishMix(t) { const w = String(t).toLowerCase().split(/[^a-záéíóúüñ']+/).filter(Boolean); return w.filter(x => EN_WORDS.has(x)).length >= Math.max(1, w.length * 0.12); }
/** Frase en español con una o dos palabritas en inglés («When yo era pequeña… in una casa»): se escriben como sonaron. */
const RESPELL = { when: 'cuando', in: 'en', and: 'y', of: 'de', the: 'el', my: 'mi', with: 'con' };
function respell(t) {
  const w = t.split(/\s+/), n = w.filter(x => RESPELL[x.toLowerCase()]).length;
  if (!n || w.length < 6 || n > w.length * 0.25 || looksEnglish(t) || !/[áéíóúñ]|\b(el|la|los|las|una?|que|por|mis?|con|está|para|y|se|no)\b/i.test(t)) return t;
  return w.map(x => { const e = RESPELL[x.toLowerCase()]; return !e ? x : x[0] === x[0].toUpperCase() ? e[0].toUpperCase() + e.slice(1) : e; }).join(' ');
}
/** El punto más callado cerca de la mitad, para no partir una palabra. */
function quietCut(x) {
  let best = Infinity, at = x.length >> 1;
  for (let o = Math.floor(x.length * 0.35); o + 1600 < x.length * 0.65; o += 320) { let e = 0; for (let i = o; i < o + 1600; i++) e += x[i] * x[i]; if (e < best) { best = e; at = o + 800; } }
  return at;
}
/** La guía en español: el inicio de la grabación de ejemplo que ya viene con el motor, cortada a media frase. */
function loadGuide(modelsDir, sherpa) {
  try {
    const w = sherpa.readWave(path.join(modelsDir, MODEL_DIR_NAME, 'test_wavs', 'es.wav'), false);
    const step = w.sampleRate / RATE, n = Math.floor(RATE * 2.13), g = new Float32Array(n + Math.round(RATE * 0.3)); // «No preguntes qué puede hacer tu país…»: no termina en una palabra que pueda pegarse a la siguiente
    for (let i = 0; i < n; i++) { const x = i * step, k = Math.floor(x), f = x - k; g[i] = w.samples[k] * (1 - f) + (w.samples[k + 1] || 0) * f; }
    return g;
  } catch { return null; } // sin ese archivo, se reconoce como antes
}

class LocalStt {
  // opts.minSilence: segundos de silencio para cortar un pedazo (0.4 normal; ~0.28 en modo continuo).
  // opts.firstInterim: segundos de voz antes del primer texto provisional (sirve para detectar rápido que el otro habla).
  constructor(modelsDir, onMessage, sherpa = require('sherpa-onnx-node'), opts = {}) {
    const p = modelPaths(modelsDir);
    this.onMessage = onMessage;
    this.firstInterim = Math.round(RATE * (opts.firstInterim || 1.0));
    this.interimEvery = Math.round(RATE * (opts.interimEvery || 1.0)); // modo continuo: cada 0.5 s
    // «Solo traducir mi voz»: si hay huella guardada, cada tramo se compara con ella; si no eres tú, no se traduce.
    this.guessEnd = !!opts.guessEnd; // «parece que terminó»: adelanta el texto a los 0.1 s de silencio (salida en español)
    this.passNonSpeech = !!opts.passNonSpeech; // «Que mi risa pase tal cual»
    this.laugh = null;
    if (this.passNonSpeech && opts.modelsDirForLaugh !== false && LaughDetector.ready(modelsDir)) { try { this.laugh = new LaughDetector(modelsDir, sherpa); } catch (err) { this.laughError = err.message; } }
    if (this.passNonSpeech) setTimeout(() => onMessage({ type: 'Info', text: this.laugh ? 'detector de risa activo' : 'detector de risa NO activo' + (this.laughError ? ': ' + this.laughError : ' (falta el modelo)') }), 0);
    this.myPrint = opts.voicePrint && opts.voicePrint.length ? opts.voicePrint : null;
    this.minScore = opts.minScore || 0.34; // medido 20–21 dic: tu voz real 0.35–0.86, otras voces (TV) -0.07–0.33
    this.print = null;
    if (this.myPrint) { try { this.print = new VoicePrint(modelsDir, sherpa); } catch (err) { this.myPrint = null; this.printError = err.message; } }
    this.modelsDir = modelsDir; this.sherpa = sherpa;
    this.interimCount = 0;
    this.recognizer = opts.recognizer || createRecognizer(modelsDir, sherpa, opts.threads); // compartido entre canales: ~650 MB menos
    this.lagging = false; // true: vamos atrasados, se saltan los textos provisionales
    this.opts = opts;
    this.makeVad();
    this.pending = new Float32Array(0); // lo que falta pasar al VAD (en ventanas de 512)
    this.before = [];                     // los ~0.35 s previos: el detector avisa tarde y se perdía la primera palabra («No…»)
    this.speech = [];                     // audio de la frase en curso, para el texto provisional
    this.speechLen = 0;
    this.sinceInterim = 0;
    this.silence = 0;
    this.spoke = false;                   // hubo voz desde el último fin de turno
  }

  /** El corte de frases depende del idioma de salida: en español, pausas más largas y tramos largos, para no partir ideas. */
  makeVad() {
    const o = this.opts, es = this.guessEnd;
    this.vad = new this.sherpa.Vad({
      sileroVad: { model: modelPaths(this.modelsDir).vad, threshold: es ? 0.4 : 0.5, minSpeechDuration: es ? 0.2 : 0.25, minSilenceDuration: es ? 0.45 : o.minSilence || 0.4, maxSpeechDuration: es ? 40 : o.maxSpeech || 6, windowSize: 512 },
      sampleRate: RATE,
      numThreads: 1,
    }, 60);
    this.hist = []; this.histAt = 0; this.fed = 0; this.lastEnd = 0; // audio reciente, para completar los bordes de cada tramo
    if (es && this.guide === undefined) this.guide = loadGuide(this.modelsDir, this.sherpa);
  }
  setSpanish(on) { if (!!on === this.guessEnd) return; this.guessEnd = !!on; this.makeVad(); this.speech = []; this.speechLen = 0; this.quiet = 0; this.guessed = false; }

  /** El detector recorta el inicio y el final suaves de las palabras: aquí se devuelve el tramo con sus bordes, sin pisar el anterior. */
  wholeSegment(seg) {
    if (!this.guessEnd || seg.start === undefined) return seg.samples;
    const end = Math.min(this.fed, seg.start + seg.samples.length + Math.round(RATE * 0.06));
    const from = Math.max(this.lastEnd, seg.start - Math.round(RATE * 0.35), this.histAt);
    this.lastEnd = seg.start + seg.samples.length;
    this.segAt = [from, end];
    if (end - from < RATE * 0.12) return new Float32Array(0);
    const out = new Float32Array(end - from);
    let at = this.histAt;
    for (const b of this.hist) { const a = Math.max(from, at), z = Math.min(end, at + b.length); if (z > a) out.set(b.subarray(a - at, z - at), a - from); at += b.length; }
    return out;
  }

  /**
   * Hablando de corrido (o con ruido de fondo) el detector no cierra: desde los 6 s se corta, pero solo en una pausa de verdad
   * (0.16 s callados). Si no hay ninguna, se espera; a los 9 s se corta en el punto más callado que haya.
   */
  cutLong() {
    const all = concat(this.speech, this.speechLen), W = 512, n = Math.floor(all.length / W), e = [];
    for (let k = 0; k < n; k++) { let x = 0; for (let i = k * W; i < (k + 1) * W; i++) x += all[i] * all[i]; e.push(x); }
    const loud = e.slice().sort((a, b) => b - a)[Math.floor(n * 0.2)];
    let best = Infinity, at = n - 1;
    for (let k = Math.max(2, n - Math.round(RATE * 3.5 / W)); k < n - 8; k++) { const v = e[k - 2] + e[k - 1] + e[k] + e[k + 1] + e[k + 2]; if (v < best) { best = v; at = k; } }
    if (best / 5 > loud * 0.01 && this.speechLen < RATE * CUT_MAX) return;
    const cut = at * W + W / 2, rest = all.slice(cut);
    this.lastEnd = this.fed - rest.length; // cuando el detector cierre, solo queda lo que sigue
    this.guessed = false; this.quiet = 0; this.cutting = true;
    this.segAt = [this.fed - all.length, this.lastEnd];
    this.emitSegment(all.slice(0, cut), false, false, null);
    this.cutting = false;
    this.speech = [rest]; this.speechLen = rest.length; this.sinceInterim = 0; this.interimCount = 0;
  }

  /** «¿Quién habla?» se puede cambiar con la voz encendida: con huella, solo pasa esa voz; sin huella, cualquiera. */
  setVoice(voicePrint, minScore) {
    this.myPrint = voicePrint && voicePrint.length ? voicePrint : null;
    if (minScore) this.minScore = minScore;
    if (this.myPrint && !this.print) this.print = new VoicePrint(this.modelsDir, this.sherpa);
    this.phraseWho = null;
  }

  /**
   * En la salida en español, el motor escucha primero unas palabras en español (la guía) y después a la persona. Sin eso,
   * con la voz lejos del micrófono se pasaba solo al inglés y escribía cosas como «Oh no, they're feeling». El texto de la guía se descarta.
   */
  decode(samples) {
    if (!this.guessEnd || !this.guide) return this.decodePlain(samples);
    let peak = 0.01; for (const v of samples) { const a = Math.abs(v); if (a > peak) peak = a; }
    const g = Math.min(20, 0.7 / peak), G = this.guide.length, all = new Float32Array(G + samples.length);
    all.set(this.guide); for (let i = 0; i < samples.length; i++) all[G + i] = samples[i] * g;
    const stream = this.recognizer.createStream();
    stream.acceptWaveform({ samples: all, sampleRate: RATE });
    this.recognizer.decode(stream);
    const r = this.recognizer.getResult(stream), from = G / RATE - 0.24;
    let i = 0; while (i < r.tokens.length && r.timestamps[i] < from) i++;
    const text = respell(r.tokens.slice(i).join('').trim().replace(/^[.,;:…\s]+/, '').replace(/^¿\s+(?=¿)/, '')), secs = samples.length / RATE, n = countWords(text);
    if (secs < 0.6 || (n >= secs * (secs > 5 ? 1.7 : 1.2) && !englishMix(text))) return text;
    // Salió inglés, mezclado o muy corto. O quien habla usó inglés de verdad, o el motor se confundió: los tramos cortos no fallan así.
    const plain = this.decodePlain(samples);
    if (n && !englishMix(plain) && countWords(plain) < n * 1.6) return text;
    if (!englishMix(plain) && countWords(plain) >= secs * 1.2) return plain;
    if (secs > 2.4) {
      const cut = quietCut(samples), a = this.decode(samples.subarray(0, cut)), b = this.decode(samples.subarray(cut));
      const both = (a.replace(/[.,]$/, '') + ' ' + b).trim();
      if (!englishMix(both) || !looksEnglish(both)) return both;
    }
    return n && !englishMix(text) ? text : plain;
  }

  decodePlain(samples) {
    const stream = this.recognizer.createStream();
    stream.acceptWaveform({ samples, sampleRate: RATE });
    this.recognizer.decode(stream);
    return (this.recognizer.getResult(stream).text || '').trim();
  }

  /** Recibe PCM de 16 bits a 16 kHz (como lo envía la página). */
  feed(int16) {
    const f = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) f[i] = int16[i] / 32768;
    const all = new Float32Array(this.pending.length + f.length);
    all.set(this.pending);
    all.set(f, this.pending.length);

    if (this.laugh) this.watchLaugh(f);
    let off = 0;
    for (; off + 512 <= all.length; off += 512) {
      const win = all.subarray(off, off + 512);
      if (this.guessEnd) { this.hist.push(win.slice()); this.fed += 512; if (this.hist.length > 640) { this.histAt += this.hist.shift().length; } }
      this.vad.acceptWaveform(win);
      if (this.vad.isDetected()) {
        this.vadOn = (this.vadOn || 0) + 512;
        this.silence = 0;
        if (!this.speechLen && this.before.length) { for (const b of this.before) { this.speech.push(b); this.speechLen += b.length; } this.before = []; }
        this.speech.push(win.slice());
        this.speechLen += 512;
        this.sinceInterim += 512;
        if (this.guessEnd) this.watchEnd(win);
        if (this.guessEnd && this.speechLen >= RATE * CUT_FROM && (this.cutTick = ((this.cutTick || 0) + 1) % 8) === 0) this.cutLong();
        if (this.live) this.livePush(false);
      } else {
        this.silence += 512;
        this.before.push(win.slice()); if (this.before.length > 11) this.before.shift();
      }
      this.flushSegments();
    }
    this.pending = all.slice(off);

    if (!this.lagging && this.speechLen > 0 && this.sinceInterim >= (this.guessEnd ? RATE * 0.7 : this.interimCount ? this.interimEvery : this.firstInterim)) {
      this.sinceInterim = 0;
      this.interimCount++;
      const samples = concat(this.speech, this.speechLen);
      const text = this.decode(samples);
      if (text) {
        const m = msg(text, false);
        // La huella de voz se calcula una vez por frase (con ≥1 s de audio); antes se recalculaba en cada texto provisional.
        if (!this.phraseWho && samples.length >= RATE) this.phraseWho = this.isMe(samples, false);
        const who = this.phraseWho || (samples.length < RATE ? this.isMe(samples, false) : null);
        if (who) Object.assign(m, who);
        m.prosody = prosody(samples, text);
        if (this.guessEnd) m.pcm = toPcm(samples); // para reconocer el eco antes de decir una parte
        if (this.guessEnd) m.at = [this.fed - this.speechLen, this.fed]; // dónde está en el audio: así otro motor puede poner su texto
        this.onMessage(m);
      }
    }
    if (this.spoke && this.silence >= TURN_END_SILENCE) {
      this.spoke = false;
      this.onMessage({ type: 'UtteranceEnd' });
    }
  }

  /**
   * Detector de risa CONTINUO: escucha todo el audio del micrófono (no solo lo que el filtro de voz llama «habla»,
   * que muchas veces bota la risa como ruido). Cada 0.4 s mira el último segundo; mientras suene a risa, la junta,
   * y al terminar la manda tal cual (tu audio real). Si la risa quedó dentro de una frase, la maneja el tramo de voz.
   */
  watchLaugh(f) {
    const W = this.lw || (this.lw = { buf: new Float32Array(RATE * 8), len: 0, since: 0, total: 0, run: null, logAt: 0 });
    // anillo con los últimos 8 s
    if (f.length >= W.buf.length) { W.buf.set(f.subarray(f.length - W.buf.length)); W.len = W.buf.length; }
    else { const keep = Math.min(W.len, W.buf.length - f.length); W.buf.copyWithin(0, W.len - keep, W.len); W.buf.set(f, keep); W.len = keep + f.length; }
    W.total += f.length; W.since += f.length;
    if (W.since < RATE * 0.4 || W.len < RATE) return;
    W.since = 0;
    const win = W.buf.subarray(W.len - RATE, W.len);
    const db = prosody(win, '').db;
    const vadPeek = this.vadOn || 0;
    // Mientras hablas claro (el filtro de voz lo marca como habla casi todo el tramo) no se corre el detector:
    // una risa dentro de una frase ya la revisa el tramo de voz. Ahorra la mayor parte del trabajo del detector.
    const L = db > -48 && vadPeek < RATE * 0.4 * 0.85 ? this.laugh.score(win) : 0;
    if (L >= 0.15 && Date.now() - W.logAt > 1500) { W.logAt = Date.now(); this.onMessage({ type: 'Info', text: `risa? ${Math.round(L * 100) / 100} (${db} dB, habla ${this.vad.isDetected() ? 'sí' : 'no'})` }); }
    const vadNow = this.vadOn || 0; this.vadOn = 0;
    if (L >= 0.3 && db > -45) {
      if (!W.run) W.run = { start: W.total - RATE, end: W.total, peak: L, speech: 0, checks: 0 };
      W.run.end = W.total; W.run.peak = Math.max(W.run.peak, L); W.run.checks++; if (vadNow > RATE * 0.25) W.run.speech++;
      if (W.total - W.run.start < RATE * 5) return; // sigue riéndose: espera (hasta 5 s)
    }
    if (!W.run) return;
    const run = W.run; W.run = null;
    const from = Math.max(run.start, W.total - W.len), len = Math.min(run.end - from, RATE * 5);
    if (len < RATE * 0.3) return;
    const startIdx = W.len - (W.total - from);
    const clip = W.buf.slice(startIdx, startIdx + len);
    const pcm = new Int16Array(clip.length);
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(clip[i] * 32767)));
    this.lastLaughAt = Date.now();
    const where = this.speechLen > 0 || Date.now() - (this.lastSpeechAt || 0) < 1500 ? 'despues' : 'sola';
    this.onMessage({ type: 'NonSpeech', kind: 'risa', where, src: 'continuo', text: '', secs: Math.round(len / RATE * 10) / 10, db: prosody(clip, '').db, laugh: Math.round(run.peak * 100) / 100, pcm });
  }

  /**
   * Español en vivo: no espera a que termines. Cada ~0.8 s de voz sale un pedazo, cortado donde el volumen baja (entre
   * palabras), junto con un poco de lo anterior («ctx») para que el tono siga igual; quien lo reproduce descarta ese trozo.
   */
  livePush(flush) {
    const L = this.L || (this.L = { id: 0, sent: 0, hold: false });
    if (L.hold) return;
    const fresh = this.speechLen - L.sent;
    if (!flush && fresh < RATE * 0.8) return;
    if (flush && !L.sent) return; // frase corta: va entera por el camino de siempre
    const all = concat(this.speech, this.speechLen);
    let cut = this.speechLen;
    if (!flush) {
      let best = Infinity;
      for (let a = this.speechLen - Math.round(RATE * 0.3); a + 320 <= this.speechLen; a += 160) {
        let e = 0; for (let i = a; i < a + 320; i++) e += all[i] * all[i];
        if (e < best) { best = e; cut = a + 160; }
      }
    }
    if (cut - L.sent < RATE * 0.12) return;
    const from = Math.max(0, L.sent - Math.round(RATE * 0.6)), first = !L.sent;
    let text = '';
    if (first) {
      // Con el primer pedazo se decide si es para la reunión: tu voz (en «Solo yo»), que no sea ruido, inglés ni «Oye Jarvis».
      const piece = all.subarray(0, cut);
      text = this.decode(piece);
      const who = this.myPrint ? this.isMe(piece, false) : null;
      if (!text || (who && !who.me)) { L.hold = true; return; }
      L.id++;
    }
    this.onMessage({ type: 'Live', id: L.id, first, text, pcm: toPcm(all.subarray(from, cut)), ctx: L.sent - from, pause: !!flush, prosody: first ? prosody(all.subarray(0, cut), text) : undefined });
    L.sent = cut;
  }

  /**
   * El detector de voz espera ~0.3 s de silencio para dar la frase por terminada. Aquí se adelanta el texto a los ~0.13 s,
   * para ir pidiendo la voz mientras se confirma. Si sigues hablando, ese adelanto se descarta (nunca suena).
   */
  watchEnd(win) {
    let sum = 0; for (let i = 0; i < win.length; i++) sum += win[i] * win[i];
    const rms = Math.sqrt(sum / win.length);
    this.loud = Math.max(rms, (this.loud || 0) * 0.995); // volumen reciente de tu voz
    if (rms > this.loud * 0.08) { this.quiet = 0; this.guessed = false; return; }
    this.quiet = (this.quiet || 0) + win.length;
    if (this.guessed || this.lagging || this.quiet < RATE * 0.128 || this.speechLen < RATE * 0.5) return;
    this.guessed = true;
    if (this.live && this.L && this.L.sent) { this.guessText = ''; this.livePush(true); return; } // ya venía saliendo: solo falta el final
    const samples = concat(this.speech, this.speechLen), text = this.decode(samples);
    this.guessText = text;
    if (!text) return;
    if (!this.phraseWho && samples.length >= RATE) this.phraseWho = this.isMe(samples, false);
    if (this.phraseWho && !this.phraseWho.me) return;
    const m = msg(text, false); m.guess = true; m.pcm = toPcm(samples); m.prosody = prosody(samples, text); m.at = [this.fed - this.speechLen, this.fed];
    this.onMessage(m);
  }

  /** Pulsar para hablar: soltaste la tecla, la frase termina ya, sin esperar el silencio. */
  endNow() {
    if (this.pending.length) { this.vad.acceptWaveform(this.pending); this.pending = new Float32Array(0); }
    this.vad.flush();
    this.flushSegments();
    this.vad.reset();
    this.speech = []; this.speechLen = 0; this.sinceInterim = 0; this.silence = 0; this.spoke = false; this.phraseWho = null;
    this.onMessage({ type: 'UtteranceEnd', forced: true });
  }

  /** ¿Este audio es tu voz? null si no hay huella; { me, score } si la hay. Tramos de menos de 0.4 s no se juzgan. */
  isMe(samples, learn = true) {
    if (!this.myPrint || !this.print || samples.length < RATE * 0.4) return null;
    const emb = this.print.embed(samples);
    const score = cosine(emb, this.myPrint);
    // Voces que NO son tuyas (celular, tele, otra persona): se van guardando. Para traducir, el tramo tiene que
    // parecerse más a ti que a cualquiera de ellas (con un margen), así una voz ya descartada no vuelve a colarse.
    const others = this.others || (this.others = []);
    let other = -1;
    for (const o of others) other = Math.max(other, cosine(emb, o));
    const me = score >= this.minScore && (other < 0 || score > other + 0.08);
    if (learn && score < 0.25 && samples.length >= RATE * 0.8) { others.push(emb); if (others.length > 40) others.shift(); }
    return { me, score: Math.round(score * 100) / 100, other: other < 0 ? undefined : Math.round(other * 100) / 100 };
  }

  flushSegments() {
    while (!this.vad.isEmpty()) {
      const seg = this.vad.front(false); // false: Electron no admite buffers externos
      this.vad.pop();
      const samples = this.wholeSegment(seg);
      if (!samples.length) { this.speech = []; this.speechLen = 0; this.guessed = false; this.quiet = 0; this.sinceInterim = 0; this.interimCount = 0; continue; }
      const L = this.L, live = !!(this.live && L && L.sent && !L.hold);
      if (live && !this.guessed) this.livePush(true);
      if (L) { L.sent = 0; L.hold = false; }
      const guessOk = !!this.guessed; // no volvió a hablar desde el adelanto
      this.guessed = false; this.quiet = 0;
      this.speech = [];
      this.speechLen = 0;
      this.phraseWho = null;
      this.sinceInterim = 0;
      this.interimCount = 0;
      this.emitSegment(samples, guessOk, live, L);
    }
  }

  emitSegment(samples, guessOk, live, L) {
    const seg = { samples };
    const text = guessOk && this.guessText ? this.guessText : this.decode(seg.samples); // ya se transcribió al adelantarla: no se repite
    // RISA (detectada por cómo suena): pasa tu audio real, sin traducir. Si además hablaste, se traducen
    // las palabras y la risa va justo después, con tu voz real.
    if (this.passNonSpeech && this.laugh && seg.samples.length >= RATE * 0.3) {
      const L = this.laugh.score(seg.samples);
      if (L >= 0.3) {
        const words = String(text || '').trim().split(/\s+/).filter(Boolean);
        const pure = isNonSpeech(text) || words.length <= 1;
        let clip = seg.samples, where = 'sola';
        if (!pure) {
          const r = this.laugh.region(seg.samples);
          if (r && (r[1] - r[0]) >= RATE * 0.3 && (r[1] - r[0]) < seg.samples.length * 0.8) { clip = seg.samples.subarray(r[0], r[1]); where = r[0] < seg.samples.length * 0.3 ? 'antes' : 'despues'; }
          else clip = null; // risa mezclada con todo el tramo: se traduce y el tono sale expresivo
          const m = msg(text, true); const who = this.isMe(seg.samples, false); if (who) Object.assign(m, who); m.prosody = prosody(seg.samples, text); m.laughing = true; m.guessOk = guessOk; if (live) m.live = L.id; m.pcm = toPcm(seg.samples);
          if (this.guessEnd) m.at = this.segAt; if (!who || who.me) { this.spoke = true; this.onMessage(m); }
        }
        if (pure && Date.now() - (this.lastLaughAt || 0) < 4000) clip = null; // ya la mandó el detector continuo
        if (clip && clip.length <= RATE * 5) {
          this.lastLaughAt = Date.now();
          const pcm = new Int16Array(clip.length);
          for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(clip[i] * 32767)));
          this.onMessage({ type: 'NonSpeech', kind: 'risa', where, text, secs: Math.round(clip.length / RATE * 10) / 10, db: prosody(clip, '').db, laugh: Math.round(L * 100) / 100, pcm });
        }
        return;
      }
    }
    // Sonido sin palabras que no es risa («mmm», «ah»), tuyo: también pasa tal cual.
    if (this.passNonSpeech && isNonSpeech(text)) {
      const secs = seg.samples.length / RATE, p = prosody(seg.samples, '');
      const who = this.isMe(seg.samples, false);
      // «mmm», «ah» (lo que no es risa): tiene que ser claramente tu voz y durar poco.
      const mine = !who || who.me;
      if (secs < 0.3 || secs > 2 || p.db <= -45 || !mine) {
        this.onMessage({ type: 'NonSpeechSkip', text, secs: Math.round(secs * 10) / 10, db: p.db, score: who && who.score });
      } else {
        const pcm = new Int16Array(seg.samples.length);
        for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(seg.samples[i] * 32767)));
        this.onMessage({ type: 'NonSpeech', text, secs: Math.round(secs * 10) / 10, db: p.db, score: who && who.score, pcm });
      }
      return;
    }
    if (text) {
      const who = this.isMe(seg.samples);
      if (who && !who.me) { this.onMessage({ type: 'NotMe', text, score: who.score, other: who.other }); return; } // otra voz: no se traduce
      this.spoke = true;
      this.lastSpeechAt = Date.now();
      const m = msg(text, true); if (who) Object.assign(m, who); m.prosody = prosody(seg.samples, text); m.guessOk = guessOk; if (live) m.live = L.id;
      m.pcm = toPcm(seg.samples); if (this.cutting) m.cut = true; if (this.guessEnd) m.at = this.segAt;
      this.onMessage(m);
    }
  }
}

/**
 * ¿Es un sonido sin palabras (risa, «mmm», «ah», suspiro)? Esos no se traducen: pasan con tu voz real.
 * text vacío o solo «ja», «jaja», «haha», «mm», «ah», «oh»… cuenta como tal.
 */
const NONSPEECH = /^(?:(?:j[aeiou]){1,}|(?:h[aeiou]){1,}|m+h?m*|h?m+|a+h*|o+h*|e+h*|u+h*|uh+m*|um+|ay+|wow)$/;
function isNonSpeech(text) {
  const words = String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  return words.every(w => NONSPEECH.test(w));
}

function toPcm(f32) {
  const out = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(f32[i] * 32767)));
  return out;
}

function concat(chunks, len) {
  const out = new Float32Array(len);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

module.exports = { LocalStt, createRecognizer, VoicePrint, LaughDetector, LAUGH_DIR, cosine, prosody, isNonSpeech, modelsReady, modelPaths, MODEL_DIR_NAME, SPEAKER_MODEL };
