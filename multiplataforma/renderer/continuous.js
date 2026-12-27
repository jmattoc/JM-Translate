// «Mi voz» en MODO CONTINUO: que la conversación fluya como con un intérprete humano.
//   1. No espera la frase entera: cada pedazo que «se entiende solo» se traduce apenas lo dices
//      (ContinuousChunker en transcript.js; el motor de voz corta en pausas de 0.28 s).
//   2. El pedazo nuevo continúa lo que ya se dijo en inglés (la IA recibe el inglés anterior: no repite, no reinicia).
//   3. Audio crudo (PCM) puesto en una sola línea de tiempo: cada pedazo empieza justo donde termina el anterior,
//      sin silencios entre medio, aunque tú sigas hablando.
//   4. Si nos vamos atrasando, la voz siguiente sale un poco más rápida (sin cambiar el tono) para alcanzar.
//   5. Si la otra persona empieza a hablar, tu voz traducida baja suavecito y se calla, y lo pendiente se descarta.
// Usa funciones de voice.js (voice, addVoiceLine, isEcho, looksEnglish, onVoiceStream, waitSeg, streamJobs, voiceUi).

const contOn = () => cfg.voiceContinuous !== false && typeof AudioContext !== 'undefined';
const cont = { prosody: null, pbase: null, early: new EarlyCommit(), chunker: new ContinuousChunker(), timer: null, gen: 0, prevEn: '', prevAt: 0, player: null, rec: null, tick: null };
const CONT_WAIT_ES_MS = 250;   // en español no hay que traducir: basta una espera corta
const CONT_WAIT_MS = 700;      // si el pedazo quedó colgando («el servidor que…»), espera esto por si sigues
const CONT_PCM_RATE = 24000;    // igual que tts.PCM_RATE

/** Reproductor sin huecos: una línea de tiempo por salida (micrófono virtual y, si quieres, tus audífonos). */
class PcmPlayer {
  constructor(sinks) {
    this.outs = sinks.map(sink => {
      const ctx = new AudioContext({ sampleRate: CONT_PCM_RATE, latencyHint: 'interactive' });
      const gain = ctx.createGain();
      gain.connect(ctx.destination);
      const ready = (sink && ctx.setSinkId ? ctx.setSinkId(sink) : Promise.resolve())
        .catch(err => { window.jmc.log('MIVOZ continuo salida ERROR ' + err.message); voiceUi('No encuentro el micrófono virtual elegido (' + err.message + '). Revisa Ajustes.', 'error'); });
      return { ctx, gain, next: 0, srcs: new Set(), ready };
    });
    this.lead = 0.06; this.gaps = 0; this.fresh = true; // colchón antes de sonar: crece solo si el audio llega a tirones
    this.carry = null; // byte suelto entre pedazos (PCM de 16 bits)
  }
  async start() { await Promise.all(this.outs.map(o => o.ready.then(() => o.ctx.resume()))); }
  /** Agrega audio PCM (16 bits, 24 kHz, mono) al final de la cola. */
  push(u8) {
    let bytes = u8;
    if (this.carry) { const b = new Uint8Array(this.carry.length + u8.length); b.set(this.carry); b.set(u8, this.carry.length); bytes = b; this.carry = null; }
    if (bytes.length % 2) { this.carry = bytes.slice(-1); bytes = bytes.subarray(0, bytes.length - 1); }
    if (!bytes.length) return null;
    const i16 = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    const f32 = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
    // Se quedó sin audio a mitad de una frase: eso se oye entrecortado o «robótico». Se anota y se aumenta el colchón.
    const main = this.outs[0];
    if (main && !this.fresh && main.next < main.ctx.currentTime) { this.gaps++; this.lead = Math.min(0.6, this.lead + 0.08); }
    this.fresh = false;
    window.echoGuard.add('mia', f32, CONT_PCM_RATE, 1);
    for (const o of this.outs) {
      const buf = o.ctx.createBuffer(1, f32.length, CONT_PCM_RATE);
      buf.copyToChannel(f32, 0);
      const src = o.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(o.gain);
      // Pegado al anterior; si la cola se vació (el audio llegó tarde), arranca casi ya.
      const at = o.next > o.ctx.currentTime ? o.next : o.ctx.currentTime + this.lead;
      src.start(at);
      o.next = at + buf.duration;
      o.srcs.add(src);
      src.onended = () => o.srcs.delete(src);
    }
    return f32;
  }
  /** Audio ya en números (-1..1) a cualquier frecuencia: tu risa real a 16 kHz. Va a la misma cola, sin huecos. */
  pushFloat(f32, rate) {
    for (const o of this.outs) {
      const buf = o.ctx.createBuffer(1, f32.length, rate);
      buf.copyToChannel(f32, 0);
      const src = o.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(o.gain);
      const at = Math.max(o.ctx.currentTime + 0.04, o.next);
      src.start(at);
      o.next = at + buf.duration;
      o.srcs.add(src);
      src.onended = () => o.srcs.delete(src);
    }
  }
  /** Segundos que faltan por sonar. */
  backlog() { const o = this.outs[0]; return o ? Math.max(0, o.next - o.ctx.currentTime) : 0; }
  /** Baja el volumen un rato (el otro dijo algo corto) y lo vuelve a subir solo. */
  duck(level = 0.45, ms = 1200) {
    for (const o of this.outs) {
      const t = o.ctx.currentTime, g = o.gain.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(level, t + 0.12);
      g.setValueAtTime(level, t + ms / 1000);
      g.linearRampToValueAtTime(1, t + ms / 1000 + 0.25);
    }
  }
  /** Baja el volumen suavecito y corta todo lo que faltaba (la otra persona empezó a hablar). */
  fadeStop(ms = 180) {
    this.carry = null;
    for (const o of this.outs) {
      const t = o.ctx.currentTime;
      o.gain.gain.cancelScheduledValues(t);
      o.gain.gain.setValueAtTime(o.gain.gain.value, t);
      o.gain.gain.linearRampToValueAtTime(0, t + ms / 1000);
      const srcs = [...o.srcs];
      o.srcs.clear();
      o.next = 0;
      setTimeout(() => {
        srcs.forEach(s => { try { s.stop(); } catch { /* ya terminó */ } });
        o.gain.gain.cancelScheduledValues(o.ctx.currentTime);
        o.gain.gain.setValueAtTime(1, o.ctx.currentTime);
      }, ms + 20);
    }
  }
  close() { this.outs.forEach(o => o.ctx.close().catch(() => {})); this.outs = []; }
}

async function contStart() {
  contStop();
  const sinks = [cfg.voiceOutput || ''];
  if (cfg.voiceMonitor && cfg.voiceOutput) sinks.push(''); // copia por tus audífonos
  cont.player = new PcmPlayer(sinks);
  await cont.player.start();
  cont.chunker.flush();
  cont.prevEn = '';
  // «voice.playing» lo usan los filtros de eco: vale 1 mientras queda audio por sonar.
  cont.tick = setInterval(() => { voice.playing = cont.player && cont.player.backlog() > 0.05 ? 1 : 0; }, 100);
  window.jmc.log('MIVOZ continuo listo (' + sinks.length + ' salida' + (sinks.length > 1 ? 's' : '') + ')');
}

/** Cambiaste algo en Ajustes con «Mi voz» encendida (p. ej. «Escucharme en mis audífonos»): se aplica al instante. */
async function contApplySettings() {
  if (!contOn() || !voice.on || !cont.player) return;
  const want = cfg.voiceMonitor && cfg.voiceOutput ? 2 : 1;
  if (cont.player.outs.length === want) return;
  const sinks = [cfg.voiceOutput || ''];
  if (want === 2) sinks.push('');
  const old = cont.player;
  cont.player = new PcmPlayer(sinks);
  await cont.player.start();
  old.close();
  window.jmc.log('MIVOZ continuo: salidas cambiadas (' + sinks.length + ')');
}

function contStop() {
  clearTimeout(cont.timer);
  clearInterval(cont.tick);
  cont.gen++;
  cont.chunker.flush();
  cont.early.reset();
  if (cont.player) cont.player.close();
  cont.player = null;
  cont.rec = null;
  voice.playing = 0;
}

window.echoGuard = new EchoGuard();
/** ¿Este tramo del micrófono es algo que acaba de sonar? Se compara el sonido, con ayuda del texto. */
function soundEcho(pcm, text, log) {
  const w = echoWords(text), now = Date.now();
  const heard = [...heardRecently.filter(h => now - h.t < 15000).map(h => h.words), ...voice.saidAt.filter(s => now - s.t < 15000).map(s => echoWords(s.en))];
  const sim = w.length ? Math.max(0, ...heard.map(h => sameRun(w, h))) : 0;
  const r = window.echoGuard.check(pcm, sim);
  if (r && log) window.jmc.log(`MIVOZ eco por sonido (${r.kind === 'mia' ? 'mi voz que volvió' : 'la llamada'}, ${r.score}) [${text}]`);
  return !!r;
}

/** Lo que te escucha el micrófono (motor local), en modo continuo. */
function onContMessage(m) {
  if (voice.direct) { // tu voz ya salió tal cual: aquí solo se escribe lo que dijiste
    const t = m.type === 'Results' && m.is_final ? (m.channel?.alternatives?.[0]?.transcript || '').trim() : '';
    if (t && !(window.kbIntercept && !window.kbIntercept(t))) { addVoiceLine(t, t, 0, 'Tú', true).done(); if (window.kbHear) window.kbHear('me', t); }
    return;
  }
  if (m.type === 'Info') { window.jmc.log('MIVOZ ' + m.text); return; }
  if (m.type === 'Live') return contLive(m);
  if (m.type === 'NonSpeech') return contNatural() ? contLaughEs(m) : contPassLaugh(m);
  if (m.type === 'NonSpeechSkip') { window.jmc.log(`MIVOZ sonido sin palabras no pasó (${m.secs}s, ${m.db} dB, parecido ${m.score}) [${m.text}]`); return; }
  if (m.type === 'NotMe') { noteOtherVoice(m.text); window.jmc.log(`MIVOZ otra voz, no traduzco (${m.score}${m.other !== undefined ? ', parecido a otra voz ' + m.other : ''}) [${m.text}]`); return; }
  if (m.type === 'UtteranceEnd') return contSend(cont.chunker.flush());
  if (m.type !== 'Results') return;
  let text = (m.channel?.alternatives?.[0]?.transcript || '').trim();
  if (!text) return;
  if (m.prosody && m.me !== false) cont.prosody = m.laughing ? { ...m.prosody, db: m.prosody.db + 6 } : m.prosody; // cómo estás hablando ahora (riéndote → más expresivo)
  if (m.is_final && m.score !== undefined) window.jmc.log(`MIVOZ tu voz (${m.score})`);
  if (cfg.voiceLang === 'es' && (m.is_final || m.guess)) text = openEnd(text, m.pcm, m.cut); // el motor pone punto en cada pausa, aunque la idea siga
  // Eco: lo que acaba de sonar volvió al micrófono (por otro celular cerca, por ejemplo). No se repite.
  if (m.pcm && soundEcho(m.pcm, text, m.is_final)) {
    if (cont.guess) { streamJobs.delete(cont.guess.id); cont.guess = null; }
    if (m.is_final) { cont.early.reset(); $('voiceInterim').textContent = ''; }
    return;
  }
  if (m.pcm && cfg.voiceLang === 'es' && (m.is_final || m.guess)) {
    const own = dropHeardEdge(text, heardRecently.filter(h => Date.now() - h.t < 9000).map(h => h.words), (from, to) => !!window.echoGuard.check(m.pcm.subarray(Math.floor(from * m.pcm.length), Math.ceil(to * m.pcm.length)), 1));
    if (own !== text) { if (m.is_final) window.jmc.log(`MIVOZ quité lo que dijo el otro [${text}] → [${own}]`); text = own; if (!text) { if (m.is_final) cont.early.reset(); return; } }
  }
  if (contNatural() && !(looksEnglish(text) && text.split(/\s+/).length >= 4)) return contNaturalMessage(m, text);
  if (!m.is_final) {
    $('voiceInterim').textContent = '🎤 ' + (cont.chunker.pending ? cont.chunker.pending + ' ' : '') + text;
    // Hablas seguido sin pausa: lo que ya es seguro sale a traducir ahora, sin esperar a que pares.
    if (m.me === false) return; // lo que va hablando no es tu voz: no se adelanta nada
    if (cfg.voiceLang === 'es') {
      // En español no se corta a media idea: si la frase es larga, sale por partes en las comas y los puntos.
      if (m.guess) { contStyle(m, text); contGuess(text); return; }
      const part = cont.early.clause(text);
      if (part) { clearTimeout(cont.timer); const before = cont.chunker.flush(); contSend(before ? before + ' ' + part : part, '', null, cont.early.rest); }
      return;
    }
    if (m.guess) return;
    const early = cont.early.interim(text);
    if (early) { clearTimeout(cont.timer); const before = cont.chunker.flush(); contSend(before ? before + ' ' + early : early); }
    return;
  }
  if (cfg.voiceLang === 'es') {
    if (backgroundNoise(text, m.prosody)) { cont.early.reset(); window.jmc.log(`MIVOZ ruido omitido (${m.prosody.db} dB) [${text}]`); $('voiceInterim').textContent = ''; return; }
    if (!m.guessOk) contStyle(m, text);
  }
  text = cont.early.final(text, m.cut);
  if (!text) return;
  clearTimeout(cont.timer);
  const ready = cont.chunker.add(text);
  if (ready) return contSend(ready);
  $('voiceInterim').textContent = '🎤 ' + cont.chunker.pending + ' …';
  cont.timer = setTimeout(() => contSend(cont.chunker.flush()), cfg.voiceLang === 'es' ? CONT_WAIT_ES_MS : CONT_WAIT_MS);
}

// ── Español natural: voz a voz. Cada tramo de audio se convierte entero a tu voz, con su emoción, su ritmo y su risa. ──
const contNatural = () => cfg.voiceLang === 'es' && !!cfg.esMethod && cfg.esMethod.kind === 'sts' && cfg.esNatural !== false && (cfg.ttsProvider || 'elevenlabs') === 'elevenlabs';
const ES_SHORT = /[áéíóúñ¿¡]|\b(hola|si|no|ya|gracias|bueno|listo|claro|vale|chau|adios|oye|mira|espera|dale|perfecto|ok|okay)\b/i;
/** Ruido de fondo que el reconocedor escribe como «Yeah», «True», «Thank you»: corto, bajito y sin nada de español. */
const EN_FILLER = /^(yeah|yes|yep|true|thanks?|thank|you|okay|ok|uh|um|mm|mhm|hmm|huh|oh|so|and|the|a|i|it|it's|is|see|know|bye|right|for|us|hold|come|on|what|well|good|very|cool|jenny|awesome|t)$/i;
function backgroundNoise(text, p) { const w = text.replace(/[.,!?…]/g, '').split(/\s+/); return !!p && p.db < -30 && w.length <= 3 && w.every(x => EN_FILLER.test(x)); }
/** Volumen parejo antes de convertir: con la voz muy baja, el resultado sale débil y con acento raro. */
function levelPcm(pcm) {
  let sum = 0, peak = 1, n = 0;
  for (const v of pcm) { const a = Math.abs(v); if (a > peak) peak = a; if (a > 200) { sum += v * v; n++; } }
  const g = Math.min(12, 30000 / peak, n ? 4200 / Math.sqrt(sum / n) : 1);
  return g > 1.1 ? Int16Array.from(pcm, v => Math.round(v * g)) : pcm;
}
function convertJob(pcm, text, live = false) {
  pcm = levelPcm(pcm);
  const id = ++streamSeq;
  const job = { segs: [], finished: false, result: null, waiters: [], notify() { this.waiters.splice(0).forEach(f => f()); } };
  streamJobs.set(id, job);
  window.jmc.voiceConvert(id, pcm, text, live).catch(err => ({ error: err.message })).then(r => { job.result = r; job.finished = true; job.notify(); });
  return { id, job, text, at: Date.now(), sts: true };
}
function contNaturalMessage(m, text) {
  if (!m.is_final) {
    $('voiceInterim').textContent = '🎤 ' + text;
    if (!m.guess || !m.pcm || voice.muted || m.me === false || backgroundNoise(text, m.prosody) || (window.kbSplit && window.kbSplit(text))) return;
    if (isEcho(text) || window.isOwnVoiceEcho(text)) return;
    if (cont.guess) streamJobs.delete(cont.guess.id);
    cont.guess = convertJob(m.pcm, text); // parece que terminó: se va convirtiendo mientras se confirma
    return;
  }
  if (m.live && cont.live && cont.live.id === m.live && !cont.live.skip) { // ya salió mientras hablabas: aquí solo queda el texto
    $('voiceInterim').textContent = '';
    const l = cont.live; l.line.set(text, 0); setTimeout(() => l.line.done(), (cont.player ? cont.player.backlog() : 0) * 1000 + 400);
    voice.said.push(text); if (window.kbHear) window.kbHear('me', text);
    cont.lastEs = text; cont.lastEsAt = Date.now();
    voice.queue.then(() => window.jmc.log(`MIVOZ en vivo [${text}] (${l.n} pedazos, empezó ${l.firstAt} ms después del primero, cortes ${cont.player ? cont.player.gaps : 0}, colchón ${cont.player ? Math.round(cont.player.lead * 1000) : 0} ms${l.errors ? ', errores ' + l.errors : ''})`));
    return;
  }
  const g = cont.guess; cont.guess = null;
  if (!m.pcm || backgroundNoise(text, m.prosody)) { if (g) streamJobs.delete(g.id); window.jmc.log(`MIVOZ ruido omitido (${m.prosody && m.prosody.db} dB) [${text}]`); $('voiceInterim').textContent = ''; return; }
  if (g && g.sts && m.guessOk && Date.now() - g.at < 4000) return contSend(text, '', g);
  if (g) streamJobs.delete(g.id);
  contSend(text, '', () => convertJob(m.pcm, text));
}
// ── Español en vivo ──
const contLiveOn = () => contNatural() && cfg.esLive !== false && !!voice.headset; // por parlantes, la voz del otro se colaría: ahí va frase por frase
function contLiveSync() { if (voice.on) window.jmc.voiceLive(contLiveOn()); }
const LIVE_EDGE = 0.08; // el respiro que agrega tts.js al inicio y al final
/** Un pedazo de lo que estás diciendo. Se convierte ya y se pega al anterior, sin el trozo repetido y con un fundido corto. */
function contLive(m) {
  if (!voice.on || !cont.player) return;
  if (m.first) {
    const skip = voice.muted || backgroundNoise(m.text, m.prosody) || (looksEnglish(m.text)) || (window.kbSplit && window.kbSplit(m.text)) || isEcho(m.text) || window.isOwnVoiceEcho(m.text);
    cont.live = { id: m.id, skip, n: 0, errors: 0, t0: Date.now(), firstAt: 0, line: skip ? null : addVoiceLine(m.text, m.text, 0, 'Tú', true) };
    if (!skip) voice.queue = voice.queue.then(() => { cont.lastOut = []; if (cont.player) { cont.player.fresh = true; if (cont.player.backlog() < 0.05) { const p = cont.player; if (p.gaps === p.gapsBefore) p.lead -= 0.04; p.gapsBefore = p.gaps; p.lead = Math.max(p.lead, 0.2); } } });
  }
  const l = cont.live;
  if (!l || l.id !== m.id || l.skip || voice.muted) return;
  l.n++;
  const { id, job } = convertJob(m.pcm, l.line ? '…' : '', true), gen = cont.gen, want = m.pcm.length - m.ctx;
  voice.queue = voice.queue.then(async () => {
    const seg = await waitSeg(job, 0);
    if (seg) await feedTrimmed(seg, gen, m.ctx / 16000 + LIVE_EDGE, want / 16000, () => { if (!l.firstAt) l.firstAt = Date.now() - l.t0; });
    if (seg && seg.error) { l.errors++; window.jmc.log('MIVOZ en vivo error ' + seg.error); }
    streamJobs.delete(id);
    if (m.pause && cont.player) cont.player.fresh = true; // hiciste una pausa: lo que tarde lo siguiente no es un corte
  });
}
/** Reproduce solo [desde, desde + dura] del audio convertido, en segundos, con un fundido de 8 ms en cada punta. */
function feedTrimmed(seg, gen, from, dur, onFirst) {
  const R = CONT_PCM_RATE, a = Math.round(from * R), b = Math.round((from + dur) * R), fade = Math.round(0.008 * R);
  let pos = 0, odd = null;
  return new Promise(resolve => {
    const f = u => {
      if (u === null) { seg.subs.delete(f); return resolve(); }
      if (gen !== cont.gen || !cont.player) return;
      let bytes = u;
      if (odd) { const j = new Uint8Array(u.length + 1); j[0] = odd[0]; j.set(u, 1); bytes = j; odd = null; }
      if (bytes.length % 2) { odd = bytes.slice(-1); bytes = bytes.subarray(0, bytes.length - 1); }
      const s = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), at = pos;
      pos += s.length;
      const x = Math.max(a, at), y = Math.min(b, pos);
      if (y <= x) return;
      const cut = s.slice(x - at, y - at);
      for (let i = 0; i < cut.length; i++) { const p = x + i, g = Math.min(1, (p - a) / fade, (b - p) / fade); if (g < 1) cut[i] = Math.round(cut[i] * Math.max(0, g)); }
      onFirst();
      const f32 = cont.player.push(new Uint8Array(cut.buffer));
      if (f32) { contRecord(f32); cont.lastOut.push(f32); }
    };
    seg.chunks.forEach(u => f(u));
    if (seg.ended) return resolve();
    seg.subs.add(f);
  });
}
/** Risa, «mmm», «ah»: también con tu voz clonada (antes pasaba la voz real de quien hablaba). */
function contLaughEs(m) {
  if (cfg.voicePassLaugh === false || !voice.on || voice.muted || !cont.player || !m.pcm || (m.where && m.where !== 'sola')) return; // la risa dentro de una frase ya va en su audio
  if (Date.now() - (cont.otherAt || 0) < 1200 || cont.player.backlog() > 0.05) return;
  const { id, job } = convertJob(m.pcm, m.kind === 'risa' ? '😄' : '…'), gen = cont.gen;
  voice.queue = voice.queue.then(async () => { const seg = await waitSeg(job, 0); if (seg && gen === cont.gen) await feedSeg(seg, gen, () => {}); streamJobs.delete(id); });
}

/** El ritmo y el entusiasmo de quien habla pasan a la voz en español, cambiando de a poco entre frases. */
function contStyle(m, text) {
  if (!m.pcm) return;
  const p = cont.es || { speed: 1, lively: 0.4 }, now = Date.now(), going = now - (cont.styleAt || 0) < 3500; cont.styleAt = now;
  if (m.pcm.length < 16000 * 1.3 && !m.laughing) { cont.es = p; return; } // un pedacito corto no dice cómo habla la persona
  const own = ownStyle(speechStyle(m.pcm, text, cont.esRef || 15, !!m.laughing), cont.own, cont.esRef || 15, text, !!m.laughing); cont.own = own.base;
  cont.es = easeStyle(p, own.style, going && !m.laughing);
}
/** Pide ya la voz de lo que parece el final de la frase. Suena solo si la frase termina exactamente así. */
function contGuess(text) {
  if (!voice.on || voice.muted || !cont.player) return;
  const rest = cont.early.peek(text);
  const full = [cont.chunker.pending, rest].filter(Boolean).join(' ').trim();
  if (!full || (cont.guess && cont.guess.text === full) || looksEnglish(full) || (window.kbSplit && window.kbSplit(full))) return;
  if (cont.guess) streamJobs.delete(cont.guess.id);
  const id = ++streamSeq;
  const job = { segs: [], finished: false, result: null, waiters: [], notify() { this.waiters.splice(0).forEach(f => f()); } };
  streamJobs.set(id, job);
  const prevText = Date.now() - cont.prevAt < 8000 && cont.prevEn ? cont.prevEn.split(/\s+/).slice(-40).join(' ') : '';
  cont.guess = { text: full, id, job, at: Date.now() };
  window.jmc.voiceSpeakStream(id, full, [], { pcm: true, lang: 'es', prevText, es: cont.es })
    .catch(err => ({ error: err.message })).then(r => { job.result = r; job.finished = true; job.notify(); });
}
/** Cómo termina: pregunta, exclamación, cerrada o abierta (sigue). */
const endMark = t => { const c = String(t).trim().slice(-1); return c === '?' || c === '!' ? c : c === '.' ? '.' : ','; };
/** ¿Ya se había pedido esta misma frase? (se ignoran mayúsculas y puntuación) */
function takeGuess(text) {
  const g = cont.guess; cont.guess = null;
  if (!g) return null;
  const same = g.text.split(/\s+/).map(strip).join(' ') === String(text).split(/\s+/).map(strip).join(' ') && endMark(g.text) === endMark(text); // con otro final, la entonación sería otra
  if (same && Date.now() - g.at < 4000 && !(g.job.result && g.job.result.error)) return g;
  streamJobs.delete(g.id);
  return null;
}

/** Envía un pedazo: se traduce siguiendo lo anterior y su voz se pone en la cola, pegada a lo que ya suena. */
function contSend(text, lang = '', given = null, nextText = '') { // given: el audio ya viene en camino (voz a voz)
  // lang: solo en «Responder por mí», el idioma en que se contesta ('es' o 'en')
  const auto = !!lang, outLang = lang || (cfg.voiceLang === 'es' ? 'es' : 'en'), raw = outLang === 'es';
  clearTimeout(cont.timer);
  if (!text || !voice.on || !cont.player || voice.muted) return;
  if (!auto && window.kbIntercept) { text = window.kbIntercept(text); if (!text) return; } // «Oye Jarvis…»: no se traduce
  if (window.kbHear) window.kbHear('me', text);
  // No traducir dos veces lo mismo cuando el reconocedor manda trozos que se pisan.
  if (!raw && !given && cont.lastEs && Date.now() - cont.lastEsAt < 15000) {
    const cut = dropOverlap(cont.lastEs, text);
    // Si lo repetiste a propósito (la misma frase entera, segundos después), se dice otra vez.
    if (cut !== text && !(Date.now() - cont.lastEsAt > 3000 && !cut.trim())) { window.jmc.log(`MIVOZ trozo repetido quitado [${text}] → [${cut}]`); text = cut; if (!text.trim()) return; }
  }
  cont.lastEs = text; cont.lastEsAt = Date.now();
  if (!raw && looksEnglish(text)) { if (window.trackSpeech) window.trackSpeech('mine', text); window.jmc.log(`MIVOZ ingles omitido [${text}]`); return; }
  // En español ya se comparó el sonido (soundEcho): por el texto se borraban frases tuyas que repetían palabras del otro.
  if (!raw && isEcho(text)) { window.jmc.log(`MIVOZ eco omitido [${text}]`); return; }
  // Tu propia voz en inglés volviendo al micrófono (por los parlantes): es tu voz clonada, así que la huella dice «tú».
  // Se compara con lo que acabas de decir en inglés y se descarta, si no se repite en bucle («I'm really happy» ×3).
  if (!raw && window.isOwnVoiceEcho && window.isOwnVoiceEcho(text)) { window.jmc.log(`MIVOZ mi inglés volvió al micrófono, omitido [${text}]`); return; }
  $('voiceInterim').textContent = '';
  const gen = cont.gen, t0 = Date.now();
  // Si el pedazo anterior fue hace poco y no cerró la idea, el nuevo lo continúa.
  const prev = Date.now() - cont.prevAt < 3500 && cont.prevEn && !/[.?!]["”]?$/.test(cont.prevEn) ? cont.prevEn.split(/\s+/).slice(-25).join(' ') : '';
  const backlog = cont.player.backlog();
  const catchUp = backlog > 4 ? 1.08 : backlog > 2.5 ? 1.04 : 1; // vamos atrasados: un poquito más rápido (más de ~8 % suena a robot)
  // Tu forma de hablar (velocidad y energía) → velocidad y tono de tu voz en inglés.
  let style = { speed: 1, tone: cfg.voiceTone2 || 'calm' };
  if (cfg.voiceProsody !== false && cont.prosody) { style = prosodyStyle(cont.prosody, cont.pbase, cfg.voiceTone2 || 'calm'); cont.pbase = style.base; }
  // La velocidad cambia de a poquito entre pedazos (máx. 3 %): los saltos bruscos suenan a robot.
  const target = Math.min(1.08, Math.max(catchUp, style.speed));
  const last = cont.lastSpeed || 1;
  const speed = Math.round(Math.min(last + 0.03, Math.max(last - 0.03, target)) * 100) / 100;
  cont.lastSpeed = speed;
  // Lo último que dijiste en inglés: ElevenLabs lo usa para que la entonación siga, y no empiece cada pedazo de cero.
  const prevText = Date.now() - cont.prevAt < 8000 && cont.prevEn ? cont.prevEn.split(/\s+/).slice(-40).join(' ') : '';
  if (typeof given === 'function') given = given(); // pasó todos los filtros: ahora sí se convierte
  const line = addVoiceLine(text, '', 0, auto ? 'Tú · respondió la app' : 'Tú', raw);
  const context = [...state.context.slice(-4).map(c => 'They: ' + c), ...voice.said.slice(-3).map(c => 'Me: ' + c)];
  const ahead = given || (raw && !auto ? takeGuess(text) : null); // ya se venía preparando mientras se confirmaba el final
  const id = ahead ? ahead.id : ++streamSeq;
  const job = ahead ? ahead.job : { segs: [], finished: false, result: null, waiters: [], notify() { this.waiters.splice(0).forEach(f => f()); } };
  if (!ahead) streamJobs.set(id, job);
  if (!ahead) window.jmc.voiceSpeakStream(id, text, context, { pcm: true, lang: outLang, nextText, es: raw ? (auto ? { speed: 1, lively: 0.4 } : { speed: 1, lively: 0.4, ...cont.es, speed: Math.round(((cont.es && cont.es.speed) || 1) * (1 + Math.min(0.12, Math.max(0, backlog - 0.8) * 0.06)) * 100) / 100 }) : undefined, prev, prevText, speed, tone: style.tone }).catch(err => ({ error: err.message }))
    .then(r => { job.result = r; job.finished = true; job.notify(); });
  if (raw) { cont.prevEn = [Date.now() - cont.prevAt < 8000 ? cont.prevEn : '', text].filter(Boolean).join(' ').split(/\s+/).slice(-60).join(' '); cont.prevAt = Date.now(); } // en español ya se sabe qué va a sonar: lo siguiente continúa desde aquí
  // La cola solo ordena: cada pedazo se agrega al reproductor apenas llega su audio, sin esperar a que suene el anterior.
  voice.queue = voice.queue.then(async () => {
    let en = '', firstAt = 0, words = 0;
    for (let i = 0; ; i++) {
      const seg = await waitSeg(job, i);
      if (!seg) break;
      if (gen !== cont.gen) continue; // te interrumpieron: se descarta
      en = (en + ' ' + seg.en).trim();
      line.set(en, Date.now() - t0);
      voice.saidAt.push({ t: Date.now(), en: seg.en }); if (voice.saidAt.length > 20) voice.saidAt.shift();
      const before = words, segWords = seg.en.split(/\s+/).filter(Boolean).length;
      const startsIn = cont.player ? cont.player.backlog() : 0;
      setTimeout(() => line.progress(before + segWords * 0.5), startsIn * 1000 + 300);
      await feedSeg(seg, gen, () => { if (!firstAt) firstAt = Date.now() - t0; }, raw ? (endMark(text) === ',' ? 0.04 : 0.16) : null);
      words += segWords;
      if (seg.error) window.jmc.log('MIVOZ voz error ' + seg.error);
    }
    while (!job.finished) await new Promise(r => job.waiters.push(r));
    streamJobs.delete(id);
    const r = job.result || {};
    if (gen !== cont.gen) { line.set((en || '…') + ' ✋', Date.now() - t0); window.jmc.log(`MIVOZ continuo interrumpido [${text}]`); return; }
    if (r.error && !en) { line.set('⚠ ' + friendly(r.error)); voiceUi(friendly(r.error), 'error'); return; }
    if (!en) { line.remove(); return; }
    if (!raw) { cont.prevEn = prev ? prev + ' ' + en : en; cont.prevAt = Date.now(); }
    voice.said.push(en);
    if (raw && r.secs > 1) { const n = (en.match(/\p{L}|\p{N}/gu) || []).length, sp = (cont.es && cont.es.speed) || 1; cont.esRef = (cont.esRef || 15) * 0.7 + Math.min(22, Math.max(10, n / r.secs / sp)) * 0.3; } // aprende el ritmo natural de tu voz clonada
    const left = cont.player ? cont.player.backlog() : 0;
    setTimeout(() => line.done(), left * 1000);
    if (window.trackSpeech) { window.trackSpeech('tool', en); window.rememberPhrase(en); }
    window.jmc.log(`MIVOZ continuo [${text}] => ${en} (ia ${r.msAi} ms, primer audio ${firstAt} ms, cola ${backlog.toFixed(1)} s, velocidad ${speed}, tono ${style.tone}${cont.prosody ? `, hablaste ${cont.prosody.wps} pal/s ${cont.prosody.db} dB` : ''}${prev ? ', continúa' : ''}${raw && cont.es ? `, ritmo ${cont.es.speed}, entusiasmo ${cont.es.lively}` : ''}${r.how ? ', ' + r.how : ''}${cont.player ? `, cortes ${cont.player.gaps}, colchón ${Math.round(cont.player.lead * 1000)} ms` : ''}${ahead ? `, adelantado ${t0 - ahead.at} ms` : ''})`);
  });
}

/** Te reíste (o «mmm», «ah»): pasa tu audio real, sin traducir, en la misma cola que tu voz en inglés. */
function contPassLaugh(m) {
  if (cfg.voicePassLaugh === false || !voice.on || !cont.player || !m.pcm) return;
  if (cfg.voiceLang === 'es' && !(cfg.onlyMyVoice !== false && cfg.voicePrint)) return; // habla cualquiera: su risa real saldría con otra voz
  // Sin audífonos, la risa del otro sale por tus parlantes y entra a tu micrófono: si el otro habló hace un instante, no se pasa.
  if (Date.now() - (cont.otherAt || 0) < 1200) { window.jmc.log(`MIVOZ risa omitida (el otro estaba hablando) ${m.secs}s`); return; }
  // Te reíste después de hablar: la risa va justo detrás de tu frase traducida.
  if (m.where === 'despues') { voice.queue = voice.queue.then(() => contPushLaugh(m)); return; }
  // Justo después de pasar una risa, lo que entra puede ser esa misma risa volviendo por los parlantes: no se repite.
  if (Date.now() - (cont.laughEnd || 0) < 1200) { window.jmc.log(`MIVOZ risa omitida (acababa de sonar otra) ${m.secs}s`); return; }
  // Un «mmm»/«ah» (no detectado como risa) mientras suena tu inglés puede ser tu propio audio volviendo: no se pasa.
  // Una risa detectada por el sonido sí: se pone en la cola, detrás de lo que está sonando.
  if (m.kind !== 'risa' && cont.player.backlog() > 0.05) { window.jmc.log(`MIVOZ sonido omitido (estaba sonando audio) ${m.secs}s`); return; }
  contPushLaugh(m);
}

function contPushLaugh(m) {
  if (!cont.player) return;
  const i16 = m.pcm instanceof Int16Array ? m.pcm : new Int16Array(m.pcm);
  const f32 = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
  cont.player.pushFloat(f32, 16000);
  cont.laughEnd = Date.now() + Math.round(m.secs * 1000);
  window.jmc.log(`MIVOZ ${m.kind || 'sonido'} pasa con tu voz real (${m.secs}s, ${m.db} dB${m.laugh ? ', risa ' + m.laugh : ''}${m.where ? ', ' + m.where : ''})`);
}

/** Pasa el audio de un pedazo al reproductor a medida que llega. Termina cuando llegó todo. */
/** tail: segundos de silencio que se dejan al final (la voz generada trae más, y eso separaba las ideas). null = tal cual. */
function feedSeg(seg, gen, onFirst, tail = null) {
  if (cont.player) cont.player.fresh = true; // frase nueva: el silencio de antes no es un corte
  cont.lastOut = [];
  let held = new Uint8Array(0);
  const play = u => { const f32 = cont.player.push(u); if (f32) { contRecord(f32); cont.lastOut.push(f32); } };
  const finish = () => { if (tail === null || !held.length || gen !== cont.gen || !cont.player) return; const n = Math.min(held.length - held.length % 2, Math.round(tail * CONT_PCM_RATE) * 2); if (n) play(held.slice(0, n)); };
  return new Promise(resolve => {
    const f = u => {
      if (u === null) { seg.subs.delete(f); finish(); return resolve(); }
      if (gen !== cont.gen || !cont.player) return;
      onFirst();
      if (tail === null) return play(u);
      const all = new Uint8Array(held.length + u.length); all.set(held); all.set(u, held.length);
      let k = all.length - all.length % 2; // hasta la última muestra con sonido; el silencio espera a ver si sigue algo
      while (k > 1 && Math.abs((all[k - 2] | all[k - 1] << 8) << 16 >> 16) < 260) k -= 2;
      if (k > 1) play(all.slice(0, k));
      held = all.slice(k > 1 ? k : 0);
    };
    seg.chunks.forEach(u => f(u));
    if (seg.ended) { finish(); return resolve(); }
    seg.subs.add(f);
  });
}

/** Si estás grabando la conversación, tu voz en inglés también queda en la grabación. */
function contRecord(f32) {
  const rec = voice.rec;
  if (!rec) return;
  if (!cont.rec || cont.rec.ctx !== rec.ctx) cont.rec = { ctx: rec.ctx, next: 0 };
  try {
    const buf = rec.ctx.createBuffer(1, f32.length, CONT_PCM_RATE);
    buf.copyToChannel(f32, 0);
    const src = rec.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(rec.mix);
    const at = Math.max(rec.ctx.currentTime, cont.rec.next);
    src.start(at);
    cont.rec.next = at + buf.duration;
  } catch (err) { window.jmc.log('MIVOZ grabación error ' + err.message); }
}

/** La otra persona empezó a hablar mientras suena tu traducción: tu voz se calla, como lo haría una persona. */
window.onOtherSpeech = text => {
  if (!(window.isOwnVoiceEcho && window.isOwnVoiceEcho(text))) cont.otherAt = Date.now();
  if (!contOn() || !voice.on || !cont.player || cfg.voiceBargeIn === false) return;
  if (cfg.voiceLang === 'es') return;                       // en español tu voz sale casi a la vez, como en una llamada normal: no se corta a mitad de frase
  if (cont.player.backlog() < 0.15) return;                 // no estás sonando: nada que cortar
  if (window.isOwnVoiceEcho && window.isOwnVoiceEcho(text)) return; // es tu propia voz en inglés volviendo
  if (window.isEsEcho && window.isEsEcho(text)) return;            // es la voz en español de tus audífonos
  const kind = classifyInterruption(text);
  if (kind === 'no') { if (cont.lastBc !== text) window.jmc.log(`MIVOZ continuo: muletilla del otro, sigo hablando [${text}]`); cont.lastBc = text; return; }
  if (kind === 'maybe') { cont.player.duck(0.45, 1200); return; } // quizá va a hablar: bajo un poco, sin cortar
  cont.gen++;
  cont.player.fadeStop();
  clearTimeout(cont.timer);
  cont.chunker.flush();
  cont.early.reset();
  cont.prevEn = '';
  window.jmc.log(`MIVOZ continuo: el otro habla (${kind}), me callo [${text}]`);
  voiceUi('✋ Te interrumpieron: tu voz se calló para escuchar.', 'live', '✋ Escuchando al otro');
  setTimeout(() => { if (voice.on && !voice.muted) voiceUi('🟢 Habla con naturalidad.', 'live'); }, 2500);
};

// ── «Escuchar al otro en español» (opcional, apagado por defecto) ──
// Lo que dice el otro, ya traducido, suena en tus audífonos con una voz estándar, sin huecos entre frases.
// Nunca va al micrófono virtual: la reunión no lo escucha.
const es = { player: null, seq: 0, queue: Promise.resolve(), jobs: new Map(), said: [] };
window.jmc.onEsAudio((ch, d) => {
  const job = es.jobs.get(d.id);
  if (!job) return;
  if (ch === 'es:audio') { const u = new Uint8Array(d.buf); job.chunks.push(u); job.subs.forEach(f => f(u)); }
  else { job.ended = true; if (d.error) window.jmc.log('ES voz error ' + d.error); job.subs.forEach(f => f(null)); }
});
window.sayEs = async (text, force) => {
  if ((!cfg.hearSpanish && !force) || typeof AudioContext === 'undefined') return;
  if (!es.player) { es.player = new PcmPlayer(['']); await es.player.start(); }
  const id = ++es.seq;
  const job = { chunks: [], ended: false, subs: new Set() };
  es.jobs.set(id, job);
  es.said.push({ t: Date.now(), words: echoWords(text) }); if (es.said.length > 10) es.said.shift();
  window.jmc.voiceSayEs(id, text).catch(err => window.jmc.log('ES voz error ' + err.message));
  es.queue = es.queue.then(() => new Promise(resolve => {
    const f = u => { if (u === null) { job.subs.delete(f); es.jobs.delete(id); return resolve(); } if (es.player) es.player.push(u); };
    job.chunks.forEach(u => f(u));
    if (job.ended) { es.jobs.delete(id); return resolve(); }
    job.subs.add(f);
    setTimeout(resolve, 20000); // nunca trabar la cola
  }));
};
// La voz en español sale por tus audífonos y el audio de la computadora la vuelve a captar: no es el otro hablando.
window.isEsEcho = text => {
  const busy = es.player && es.player.backlog() > 0;
  const recent = es.said.filter(s => Date.now() - s.t < (busy ? 15000 : 4000));
  if (!recent.length) return false;
  const words = echoWords(text);
  if (words.length < 2) return busy;
  const pool = new Set(recent.flatMap(s => s.words));
  return words.filter(w => pool.has(w)).length / words.length >= 0.5;
};

/** «Oír cómo salí»: tu última frase, tal como salió, solo por tus audífonos. Sirve para saber si el problema es la voz o la llamada. */
window.replayLast = async () => {
  const parts = cont.lastOut || [];
  if (!parts.length) { voiceUi('Todavía no hay una frase para escuchar: di algo primero.', ''); return; }
  const ctx = new AudioContext({ sampleRate: CONT_PCM_RATE }), n = parts.reduce((a, p) => a + p.length, 0), buf = ctx.createBuffer(1, n, CONT_PCM_RATE), ch = buf.getChannelData(0);
  let o = 0; for (const p of parts) { ch.set(p, o); o += p.length; }
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.onended = () => ctx.close(); src.start();
  window.jmc.log(`MIVOZ oír cómo salí (${(n / CONT_PCM_RATE).toFixed(1)} s)`);
};
