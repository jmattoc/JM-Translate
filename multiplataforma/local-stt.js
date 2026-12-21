// Voz a texto dentro de la computadora (sin internet ni costo): Silero VAD + Parakeet TDT 0.6B v3 (sherpa-onnx).
// Emite mensajes con la misma forma que Deepgram, así la página los trata igual:
//   {type:'Results', is_final:false, ...}  texto provisional mientras hablan
//   {type:'Results', is_final:true,  ...}  frase terminada
//   {type:'UtteranceEnd'}                   ~1 s de silencio tras hablar: fin de turno
const fs = require('fs');
const path = require('path');

const RATE = 16000;
const MODEL_DIR_NAME = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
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

const msg = (text, isFinal) => ({ type: 'Results', is_final: isFinal, speech_final: false, channel: { alternatives: [{ transcript: text }] } });

class LocalStt {
  // opts.minSilence: segundos de silencio para cortar un pedazo (0.4 normal; ~0.28 en modo continuo).
  // opts.firstInterim: segundos de voz antes del primer texto provisional (sirve para detectar rápido que el otro habla).
  constructor(modelsDir, onMessage, sherpa = require('sherpa-onnx-node'), opts = {}) {
    const p = modelPaths(modelsDir);
    this.onMessage = onMessage;
    this.firstInterim = Math.round(RATE * (opts.firstInterim || 1.0));
    this.interimEvery = Math.round(RATE * (opts.interimEvery || 1.0)); // modo continuo: cada 0.5 s
    this.interimCount = 0;
    this.recognizer = new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: p.encoder, decoder: p.decoder, joiner: p.joiner },
        tokens: p.tokens,
        numThreads: 4,
        provider: 'cpu',
        modelType: 'nemo_transducer',
      },
    });
    this.vad = new sherpa.Vad({
      sileroVad: { model: p.vad, threshold: 0.5, minSpeechDuration: 0.25, minSilenceDuration: opts.minSilence || 0.4, maxSpeechDuration: opts.maxSpeech || 6, windowSize: 512 },
      sampleRate: RATE,
      numThreads: 1,
    }, 60);
    this.pending = new Float32Array(0); // lo que falta pasar al VAD (en ventanas de 512)
    this.speech = [];                     // audio de la frase en curso, para el texto provisional
    this.speechLen = 0;
    this.sinceInterim = 0;
    this.silence = 0;
    this.spoke = false;                   // hubo voz desde el último fin de turno
  }

  decode(samples) {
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

    let off = 0;
    for (; off + 512 <= all.length; off += 512) {
      const win = all.subarray(off, off + 512);
      this.vad.acceptWaveform(win);
      if (this.vad.isDetected()) {
        this.silence = 0;
        this.speech.push(win.slice());
        this.speechLen += 512;
        this.sinceInterim += 512;
      } else {
        this.silence += 512;
      }
      this.flushSegments();
    }
    this.pending = all.slice(off);

    if (this.speechLen > 0 && this.sinceInterim >= (this.interimCount ? this.interimEvery : this.firstInterim)) {
      this.sinceInterim = 0;
      this.interimCount++;
      const text = this.decode(concat(this.speech, this.speechLen));
      if (text) this.onMessage(msg(text, false));
    }
    if (this.spoke && this.silence >= TURN_END_SILENCE) {
      this.spoke = false;
      this.onMessage({ type: 'UtteranceEnd' });
    }
  }

  /** Pulsar para hablar: soltaste la tecla, la frase termina ya, sin esperar el silencio. */
  endNow() {
    if (this.pending.length) { this.vad.acceptWaveform(this.pending); this.pending = new Float32Array(0); }
    this.vad.flush();
    this.flushSegments();
    this.vad.reset();
    this.speech = []; this.speechLen = 0; this.sinceInterim = 0; this.silence = 0; this.spoke = false;
    this.onMessage({ type: 'UtteranceEnd', forced: true });
  }

  flushSegments() {
    while (!this.vad.isEmpty()) {
      const seg = this.vad.front(false); // false: Electron no admite buffers externos
      this.vad.pop();
      this.speech = [];
      this.speechLen = 0;
      this.sinceInterim = 0;
      this.interimCount = 0;
      const text = this.decode(seg.samples);
      if (text) {
        this.spoke = true;
        this.onMessage(msg(text, true));
      }
    }
  }
}

function concat(chunks, len) {
  const out = new Float32Array(len);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

module.exports = { LocalStt, modelsReady, modelPaths, MODEL_DIR_NAME };
