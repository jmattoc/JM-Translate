// Deepgram para el micrófono (salida en español) y la prueba que lo compara con el motor de la computadora.
// El motor de la computadora sigue decidiendo dónde empieza y termina cada frase; Deepgram solo pone las palabras. Si falla o tarda, queda el texto de la computadora.
const BASE = process.env.JMC_DEEPGRAM_URL || 'wss://api.deepgram.com', REST = process.env.JMC_DEEPGRAM_REST || 'https://api.deepgram.com';
const { looksEnglish } = require('./ai');
const RATE = 16000, STEP = 1280; // 80 ms por envío
// mip_opt_out: el audio no se usa para entrenar sus modelos.
const URLS = {
  'nova-3': (lang = 'es') => `${BASE}/v1/listen?` + new URLSearchParams({ model: 'nova-3', language: lang, encoding: 'linear16', sample_rate: String(RATE), channels: '1', interim_results: 'true', punctuate: 'true', smart_format: 'true', endpointing: 'false', mip_opt_out: 'true' }),
  flux: (lang = 'es') => `${BASE}/v2/listen?` + new URLSearchParams({ model: 'flux-general-multi', language_hint: lang, encoding: 'linear16', sample_rate: String(RATE), mip_opt_out: 'true' }),
};
const rms = x => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };

/** Manda una grabación a la velocidad real, como si la persona hablara, y mide cuánto tarda cada frase desde que se calla. */
function streamFile(key, model, pcm, speed = 1) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URLS[model](), ['token', key]); ws.binaryType = 'arraybuffer';
    const texts = [], waits = []; let timer = null, quiet = 0, talking = false, lastVoice = 0, asked = 0, loud = 300, done = false;
    const end = err => { if (done) return; done = true; clearInterval(timer); clearTimeout(limit); try { ws.close(); } catch { /* ya cerró */ } if (err && !texts.length) reject(err); else resolve({ text: texts.join(' '), parts: texts.length, waits }); };
    const limit = setTimeout(() => end(new Error('tardó demasiado')), pcm.length / RATE / speed * 1000 + 20000);
    ws.onerror = e => end(new Error((e && e.message) || 'no se pudo conectar (¿clave correcta?)'));
    ws.onclose = e => end(new Error(`se cerró (${e.code}${e.reason ? ' ' + e.reason : ''})`));
    ws.onopen = () => {
      let o = 0; const t0 = Date.now(), tail = RATE; // 1 s de silencio al final
      timer = setInterval(() => {
        while (o < pcm.length + tail && o / RATE * 1000 / speed <= Date.now() - t0) {
          const c = new Int16Array(STEP); if (o < pcm.length) c.set(pcm.subarray(o, Math.min(pcm.length, o + STEP)));
          ws.send(c.buffer); o += STEP;
          const r = rms(c); loud = Math.max(r, loud * 0.995);
          if (r > loud * 0.12) { quiet = 0; talking = true; lastVoice = Date.now(); }
          else if ((quiet += 80) >= 400 && talking) { talking = false; if (model === 'nova-3') { asked = Date.now(); ws.send(JSON.stringify({ type: 'Finalize' })); } }
        }
        if (o >= pcm.length + tail) { clearInterval(timer); ws.send(JSON.stringify({ type: 'CloseStream' })); setTimeout(() => end(), 4000); }
      }, 20);
    };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'Error' || m.type === 'FatalError') return end(new Error(m.description || m.code || 'error'));
      if (m.type === 'Results' && m.is_final) { const t = (m.channel.alternatives[0].transcript || '').trim(); if (t) texts.push(t); if (m.from_finalize && asked) { waits.push(Date.now() - asked); asked = 0; } }
      if (m.type === 'TurnInfo' && m.event === 'EndOfTurn') { const t = (m.transcript || '').trim(); if (t) { texts.push(t); waits.push(Date.now() - lastVoice); } }
    };
  });
}

/** Saldo de la cuenta. Solo si la clave tiene permiso para verlo. */
async function balance(key) {
  try {
    const get = async p => { const r = await fetch(REST + p, { headers: { authorization: 'Token ' + key }, signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };
    const id = (await get('/v1/projects')).projects[0].project_id;
    return (await get(`/v1/projects/${id}/balances`)).balances.reduce((n, b) => n + Number(b.amount || 0), 0);
  } catch { return null; }
}
const wait = ms => new Promise(r => setTimeout(r, ms));
class MicStream {
  constructor(key, log = () => {}) {
    this.key = key; this.log = log;
    this.total = 0;      // muestras recibidas desde que empezó la voz (la misma cuenta que lleva local-stt.js)
    this.words = [];     // palabras seguras { w, a, b } en muestras
    this.interim = []; this.covered = 0; this.used = 0;
    this.pending = []; this.pendingLen = 0; this.tries = 0; this.closed = false; this.bad = 0;
    this.chain = Promise.resolve();
    this.alive = setInterval(() => { if (this.open && Date.now() - this.sentAt > 4000) this.ws.send('{"type":"KeepAlive"}'); }, 2000);
    this.connect();
  }
  get open() { return !!this.ws && this.ws.readyState === 1; }
  connect() {
    if (this.closed) return;
    const ws = this.ws = new WebSocket(URLS['nova-3']().replace('smart_format=true', 'smart_format=false'), ['token', this.key]);
    this.base = this.total - this.pendingLen; this.sentAt = Date.now();
    ws.onopen = () => { this.log(this.tries ? 'Deepgram reconectado' : 'Deepgram conectado al micrófono'); this.tries = 0; for (const b of this.pending) ws.send(b); this.pending = []; this.pendingLen = 0; this.sentAt = Date.now(); };
    ws.onmessage = e => { try { this.message(JSON.parse(e.data)); } catch { /* no es JSON */ } };
    ws.onerror = () => {};
    ws.onclose = e => {
      if (this.closed || this.ws !== ws) return;
      this.interim = [];
      if (this.tries++ === 0) this.log(`Deepgram se cortó (${e.code}${e.reason ? ' ' + e.reason : ''}): sigue el motor de la computadora`);
      setTimeout(() => this.connect(), Math.min(15000, 500 * 2 ** Math.min(5, this.tries)));
    };
  }
  audio(buf) {
    const b = buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), n = b.byteLength / 2;
    this.total += n;
    if (this.open) { this.ws.send(b); this.sentAt = Date.now(); return; }
    this.pending.push(b); this.pendingLen += n;
    while (this.pendingLen > RATE * 5) { const x = this.pending.shift().byteLength / 2; this.pendingLen -= x; if (this.ws && this.ws.readyState === 0) this.base += x; }
  }
  message(m) {
    if (m.type !== 'Results' || !m.channel) return;
    const list = (m.channel.alternatives[0].words || []).map(w => ({ w: w.punctuated_word || w.word, a: this.base + w.start * RATE, b: this.base + w.end * RATE }));
    this.covered = Math.max(this.covered, this.base + (m.start + m.duration) * RATE);
    if (m.is_final) { this.words.push(...list); this.interim = []; if (this.words.length > 400) this.words.splice(0, 200); } else this.interim = list;
    if (m.from_finalize) this.flushed = this.covered;
  }
  /** Texto de Deepgram entre dos puntos del audio. */
  between([from, to]) {
    const start = Math.max(this.used, from - RATE * 0.4), mid = x => (x.a + x.b) / 2;
    const got = [...this.words, ...this.interim].filter(x => mid(x) >= start && mid(x) < to + RATE * 0.12);
    if (got.length) this.lastMid = mid(got[got.length - 1]);
    return got.map(x => x.w).join(' ').trim();
  }
  /** Mensaje del motor local → el mismo, con las palabras de Deepgram. Siempre en orden. */
  handle(m, send) {
    this.chain = this.chain.then(async () => {
      if (m.type !== 'Results' || !m.at) return send(m);
      const alt = m.channel.alternatives[0], mine = alt.transcript, end = m.at[1];
      let ok = this.open;
      if (ok && (m.is_final || m.guess)) {
        const t0 = Date.now(), limit = m.guess ? 350 : 500, need = m.cut ? end : end - RATE * 0.12;
        if (!m.cut && !(this.flushed >= need)) this.ws.send('{"type":"Finalize"}');
        while (Date.now() - t0 < limit && !((m.cut ? this.covered : this.flushed || 0) >= need)) await wait(10);
        ok = (m.cut ? this.covered : this.flushed || 0) >= need; this.took = Date.now() - t0;
      }
      let text = ok ? this.between(m.at) : '';
      // Seguro: si trae bastantes menos palabras que el motor de la computadora, se perdió algo en el camino y se usa el de la computadora.
      const count = t => t.split(/\s+/).filter(Boolean).length;
      if (text && m.is_final && count(text) < count(mine) * 0.75 && !looksEnglish(mine)) { this.log(`Deepgram trajo menos palabras [${text}]`); text = ''; }
      // Hasta la última palabra que salió: si una llega tarde, va en la frase siguiente en vez de perderse.
      if (m.is_final) this.used = text ? this.lastMid + 1 : end - RATE * 0.1;
      // «Ajá», «mm» de fondo que Deepgram pega a la frase y el otro motor no oyó como palabra: fuera.
      if (text && !/\baj[aá]\b/i.test(mine)) text = text.replace(/^(?:(?:aj[aá]|mhm|mm+)[.,!? ]*)+/i, '').replace(/[.,!? ]*\b(?:aj[aá]|mhm|mm+)[.,!? ]*$/i, m0 => (/[.?!]/.exec(m0) || [''])[0]);
      if (text) alt.transcript = text;
else if (ok && m.is_final && !text && /^(yeah|yes|okay|ok|uh|um|mm|hmm|so|oh|you|thank you|bye|what|the)[.,!? ]*$/i.test(mine)) { this.log(`Deepgram no oyó palabras, no sale [${mine}]`); return; }
      if (m.is_final) this.log(`MOTOR ${text ? 'Deepgram' : 'computadora'} (${this.took || 0} ms) [${alt.transcript}]${text ? ` | computadora [${mine}]` : ''}`);
      if (m.pcm || !m.guess) send(m);
    }).catch(err => { this.log('Deepgram: ' + err.message); send(m); });
  }
  close() { this.closed = true; clearInterval(this.alive); try { this.ws.close(); } catch { /* ya cerró */ } }
}
module.exports = { MicStream, streamFile, balance, URLS };
