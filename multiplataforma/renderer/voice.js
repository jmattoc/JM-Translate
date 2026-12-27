// «Mi voz en inglés»: hablas en español al micrófono y la reunión te escucha en inglés.
// micrófono → voz a texto local (español) → Claude (inglés) → ElevenLabs/OpenAI (voz, clonada si quieres)
// → se reproduce en un micrófono virtual (BlackHole 2ch en Mac, CABLE Input en Windows),
//   que eliges como micrófono en Meet, Teams, Zoom o WhatsApp.

const voice = { joiner: new SentenceJoiner(), joinTimer: null, on: false, stream: null, ctx: null, queue: Promise.resolve(), playing: 0, said: [], saidAt: [], cloneRec: null, cloneTimer: null };

const CLONE_TEXT = `Lee esto con calma, con tu voz normal, como si hablaras en una reunión (un minuto):

«Hola, mi nombre es Javier Matto. Trabajo hace más de trece años desarrollando software, la mayor parte con .NET, SQL Server y la nube de AWS y Azure. Hoy lidero la parte técnica de una empresa de software contable: reviso el código, defino la arquitectura y automatizo los despliegues con GitLab y Docker. Me gusta resolver problemas difíciles, enseñar a mi equipo y entregar a tiempo. En mi último proyecto integramos SAP con otras plataformas y bajamos los despliegues de cuatro horas a pocos minutos. Cuando algo falla en producción, primero mantengo la calma, reviso los registros, encuentro la causa y después dejo una mejora para que no vuelva a pasar.»

Luego puedes seguir contando, con tus palabras, qué hiciste esta semana.`;

// Estado corto en pantalla; el detalle queda en el ícono ⓘ (pasa el mouse por encima).
function voiceUi(text, cls = '', short = '') {
  try { window.jmc.log('MIVOZ ui ' + text); } catch { /* sin registro */ }
  const el = $('voiceBox');
  el.classList.remove('hidden');
  const st = $('voiceState');
  st.className = 'vstate ' + cls;
  st.textContent = short || text;
  if (short) {
    const info = document.createElement('span');
    info.className = 'info';
    info.textContent = ' ⓘ';
    info.title = text;
    st.appendChild(info);
  }
}

function addVoiceLine(es, en, ms, label = 'Tú', same = cfg.voiceLang === 'es') {
  // Una sola columna tipo chat: lo que te dicen y lo que dices tú, en orden, lo último abajo.
  const row = document.createElement('div');
  row.className = 'line me';
  const who = document.createElement('div'); who.className = 'who'; who.textContent = label;
  // Siempre igual: inglés chico arriba, español grande abajo.
  const b = document.createElement('div'); b.className = 'orig';
  const words = document.createElement('span'); // el inglés palabra por palabra: se resalta mientras suena
  const c = document.createElement('span'); c.className = 'vms'; c.textContent = ms ? ` ${(ms / 1000).toFixed(1)} s` : '';
  b.append(words, c);
  const a = document.createElement('div'); a.className = 'tr'; a.textContent = es;
  row.append(who, b, a);
  if (same) row.classList.add('same'); // sale en español: no hace falta mostrar el texto dos veces
  let lit = 0;
  const paint = () => [...words.children].forEach((w, i) => w.classList.toggle('said', i < lit));
  const setWords = text => {
    words.textContent = '';
    (text || '…').split(/\s+/).filter(Boolean).forEach(w => { const sp = document.createElement('span'); sp.className = 'w'; sp.textContent = w; words.append(sp, ' '); });
    paint();
  };
  setWords(en);
  const box = $('lines');
  box.append(row);
  while (box.children.length > 60) box.firstChild.remove();
  box.scrollTop = box.scrollHeight;
  return {
    remove() { row.remove(); },
    set(enText, total) { setWords(enText); c.textContent = total ? ` ${(total / 1000).toFixed(1)} s` : ''; box.scrollTop = box.scrollHeight; },
    // Cuántas palabras ya sonaron: se resaltan sobre el mismo texto, como un karaoke.
    progress(n) { lit = Math.max(lit, Math.round(n)); paint(); row.classList.add('speaking'); },
    done() { lit = words.children.length; paint(); row.classList.remove('speaking'); row.classList.add('spoken'); },
  };
}

// ── Grabación de práctica: mezcla lo que suena en la computadora (el otro) con tu voz en inglés ──
async function startRecording() {
  if (!cfg.voiceRecord || cfg.meetingMode || voice.rec) return;
  const ctx = new AudioContext({ sampleRate: 16000 });
  await ctx.audioWorklet.addModule('pcm-worklet.js');
  const mix = ctx.createGain();
  const node = new AudioWorkletNode(ctx, 'pcm-worklet');
  mix.connect(node);
  const chunks = [];
  node.port.onmessage = e => chunks.push(new Int16Array(e.data));
  if (typeof session !== 'undefined' && session && session.stream) ctx.createMediaStreamSource(session.stream).connect(mix);
  voice.rec = { ctx, mix, node, chunks, t0: Date.now() };
  window.jmc.log('MIVOZ grabación iniciada' + (session && session.stream ? '' : ' (sin audio de la computadora: pulsa Iniciar primero)'));
}
async function stopRecording() {
  const rec = voice.rec;
  if (!rec) return;
  voice.rec = null;
  await new Promise(r => setTimeout(r, 300));
  rec.ctx.close().catch(() => {});
  const total = rec.chunks.reduce((n, c) => n + c.length, 0);
  if (!total) return;
  const all = new Int16Array(total);
  let off = 0;
  for (const c of rec.chunks) { all.set(c, off); off += c.length; }
  const file = await window.jmc.voiceSaveRec(all.buffer);
  window.jmc.log('MIVOZ grabación guardada ' + file);
  voiceUi('💾 Conversación guardada en Documentos/JM Copilot: ' + file.split(/[\\/]/).pop());
}
function recordVoiceAudio(arrayBuffer) {
  const rec = voice.rec;
  if (!rec) return;
  rec.ctx.decodeAudioData(arrayBuffer.slice(0)).then(buf => {
    const src = rec.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(rec.mix);
    src.start();
  }).catch(err => window.jmc.log('MIVOZ grabación error ' + err.message));
}

/** Reproduce el MP3 en el micrófono virtual y, si quieres, también en tus audífonos. */
async function playVoice(arrayBuffer) {
  recordVoiceAudio(arrayBuffer);
  const url = URL.createObjectURL(new Blob([arrayBuffer], { type: 'audio/mpeg' }));
  const players = [];
  const out = new Audio(url);
  if (cfg.voiceOutput) {
    try { await out.setSinkId(cfg.voiceOutput); window.jmc.log('MIVOZ salida ok ' + (voice.outLabel || cfg.voiceOutput.slice(0, 8))); } catch (err) { window.jmc.log('MIVOZ salida ERROR ' + err.message); voiceUi('No encuentro el micrófono virtual elegido (' + err.message + '). Revisa Ajustes.', 'error'); }
  }
  players.push(out);
  if (cfg.voiceMonitor && cfg.voiceOutput) players.push(new Audio(url)); // copia por la salida normal (tus audífonos)
  voice.playing++;
  try {
    await Promise.all(players.map(p => new Promise(resolve => {
      p.onended = p.onerror = resolve;
      p.play().catch(resolve);
    })));
  } finally {
    voice.playing--;
    URL.revokeObjectURL(url);
    afterPlayback();
  }
}

// Si ya no queda nada por sonar, un tono suave en tus audífonos: ya puedes seguir hablando.
function afterPlayback() {
  if (cfg.voiceTone !== false && !contOn()) setTimeout(() => { if (!voice.playing && voice.on) playDoneTone(); }, 250);
}

// ── Voz en streaming: suena mientras ElevenLabs todavía la genera, y la IA la entrega frase por frase ──
const streamJobs = new Map();
let streamSeq = 0;
const canStream = () => cfg.voiceStream !== false && typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mpeg');

function onVoiceStream(ch, d) {
  const job = streamJobs.get(d.id);
  if (!job) return;
  if (ch === 'voice:seg') { job.segs[d.seg] = { en: d.en, chunks: [], ended: false, error: null, subs: new Set() }; job.notify(); return; }
  const seg = job.segs[d.seg];
  if (!seg) return;
  if (ch === 'voice:segAudio') { const u = new Uint8Array(d.buf); seg.chunks.push(u); seg.subs.forEach(f => f(u)); }
  else { seg.ended = true; seg.error = d.error || null; seg.subs.forEach(f => f(null)); }
}

async function waitSeg(job, i) {
  for (;;) {
    if (job.segs[i]) return job.segs[i];
    // El aviso final puede llegar antes que los últimos pedazos: si dijo que había más, se esperan (la frase no se pierde).
    if (job.finished && !(job.result && job.result.segs > i)) return null;
    await new Promise(r => job.waiters.push(r));
  }
}

/** Un reproductor que empieza a sonar con los primeros pedazos del MP3. */
function msePlayer(sink, onPlaying) {
  const ms = new MediaSource();
  const url = URL.createObjectURL(ms);
  const a = new Audio(url);
  const sinkReady = sink ? a.setSinkId(sink).catch(err => window.jmc.log('MIVOZ salida ERROR ' + err.message)) : Promise.resolve();
  const q = [];
  let sb = null, ended = false, started = false, got = false, finish;
  const done = new Promise(res => { finish = res; });
  a.onended = a.onerror = () => finish();
  if (onPlaying) a.addEventListener('playing', onPlaying, { once: true });
  const start = () => { if (started) return; started = true; sinkReady.then(() => a.play().catch(() => finish())); };
  const pump = () => {
    if (!sb || sb.updating) return;
    if (q.length) { try { sb.appendBuffer(q.shift()); } catch (err) { window.jmc.log('MIVOZ mse ' + err.message); finish(); } return; }
    if (ended && ms.readyState === 'open') { try { ms.endOfStream(); } catch { /* ya cerrado */ } if (!got) finish(); else start(); }
  };
  ms.addEventListener('sourceopen', () => {
    try { sb = ms.addSourceBuffer('audio/mpeg'); } catch (err) { window.jmc.log('MIVOZ mse ' + err.message); finish(); return; }
    sb.addEventListener('updateend', () => { if (sb.buffered.length && sb.buffered.end(0) > 0.25) start(); pump(); });
    pump();
  }, { once: true });
  setTimeout(() => finish(), 60000); // por si algo se traba, nunca bloquear la cola
  return { url, done, a, isEnded: () => ended, push(u) { got = true; q.push(u); pump(); }, end() { ended = true; pump(); } };
}

async function playSeg(seg, onPlaying, onProgress) {
  const players = [msePlayer(cfg.voiceOutput, onPlaying)];
  if (cfg.voiceMonitor && cfg.voiceOutput) players.push(msePlayer('')); // copia por tus audífonos
  const feed = u => players.forEach(p => (u ? p.push(u) : p.end()));
  seg.chunks.forEach(u => players.forEach(p => p.push(u)));
  if (seg.ended) players.forEach(p => p.end()); else seg.subs.add(feed);
  voice.playing++;
  // Avance: tiempo que lleva sonando / duración (estimada por palabras hasta que llega todo el audio).
  const main = players[0].a;
  const nWords = seg.en.split(/\s+/).filter(Boolean).length;
  const tick = onProgress && setInterval(() => {
    const est = Math.max(0.8, nWords * 0.36);
    const dur = Number.isFinite(main.duration) && main.duration > 0 && players[0].isEnded() ? main.duration : Math.max(est, main.currentTime + 0.3);
    onProgress(Math.min(1, main.currentTime / dur));
  }, 80);
  try {
    await Promise.all(players.map(p => p.done));
  } finally {
    clearInterval(tick);
    if (onProgress) onProgress(1);
    voice.playing--;
    seg.subs.delete(feed);
    players.forEach(p => URL.revokeObjectURL(p.url));
  }
  if (seg.chunks.length) {
    const all = new Uint8Array(seg.chunks.reduce((n, c) => n + c.length, 0));
    let o = 0; seg.chunks.forEach(c => { all.set(c, o); o += c.length; });
    recordVoiceAudio(all.buffer);
  }
}

function sendVoiceStream(text, line, t0, context) {
  const epoch = voice.epoch;
  const id = ++streamSeq;
  const job = { segs: [], finished: false, result: null, waiters: [], notify() { this.waiters.splice(0).forEach(f => f()); } };
  streamJobs.set(id, job);
  window.jmc.voiceSpeakStream(id, text, context).catch(err => ({ error: err.message }))
    .then(r => { job.result = r; job.finished = true; job.notify(); });
  voice.queue = voice.queue.then(async () => {
    let en = '', echo = false, firstPlay = 0, sounded = 0, wordsDone = 0;
    for (let i = 0; ; i++) {
      const seg = await waitSeg(job, i);
      if (!seg) break;
      if (i === 0 && isEcho(text)) echo = true;
      if (echo) continue;
      en = (en + ' ' + seg.en).trim();
      line.set(en, Date.now() - t0);
      voice.saidAt.push({ t: Date.now(), en: seg.en }); if (voice.saidAt.length > 20) voice.saidAt.shift();
      if (!voice.on || epoch !== voice.epoch) continue;
      if (!firstPlay) firstPlay = Date.now() - t0;
      const before = wordsDone, segWords = seg.en.split(/\s+/).filter(Boolean).length;
      await playSeg(seg, () => { if (!sounded) sounded = Date.now() - t0; }, f => line.progress(before + f * segWords));
      wordsDone += segWords;
      if (seg.error) window.jmc.log('MIVOZ voz error ' + seg.error);
    }
    while (!job.finished) await new Promise(r => job.waiters.push(r));
    streamJobs.delete(id);
    const r = job.result || {};
    if (echo) { line.remove(); window.jmc.log(`MIVOZ eco omitido [${text}]`); return; }
    if (r.error && !en) { line.set('⚠ ' + friendly(r.error)); voiceUi(friendly(r.error), 'error'); return; }
    if (!en) { line.remove(); return; }
    voice.said.push(en);
    line.done();
    if (window.trackSpeech) { window.trackSpeech('tool', en); window.rememberPhrase(en); }
    window.jmc.log(`MIVOZ [${text}] => ${en} (ia ${r.msAi} ms, primera frase ${firstPlay} ms, SUENA ${sounded} ms, frases ${r.segs}, total ${Date.now() - t0} ms)`);
    afterPlayback();
  });
}

// Tono corto y bajito (dos notas) solo por tu salida normal: no va al micrófono virtual, la reunión no lo escucha.
let toneCtx = null;
function playDoneTone() {
  try {
    toneCtx = toneCtx || new AudioContext();
    const t0 = toneCtx.currentTime;
    [[660, 0], [880, 0.09]].forEach(([freq, at]) => {
      const osc = toneCtx.createOscillator();
      const gain = toneCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.06, t0 + at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.12);
      osc.connect(gain).connect(toneCtx.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + 0.13);
    });
  } catch (err) { window.jmc.log('MIVOZ tono error ' + err.message); }
}

// ── Filtro de eco: lo que suena en la computadora (el entrevistador, otra llamada, parlantes)
// también lo capta el micrófono. Si tu micrófono "dice" casi lo mismo que acaba de sonar, no es tu voz: no se traduce.
const heardRecently = [];
window.noteSystemAudio = text => {
  heardRecently.push({ t: Date.now(), words: echoWords(text) });
  while (heardRecently.length && Date.now() - heardRecently[0].t > 20000) heardRecently.shift();
};
function echoWords(text) {
  return (text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter(w => w.length > 2);
}
// Tu propia voz en inglés vuelve a sonar en la computadora (audífonos/parlantes): no es el entrevistador.
window.isOwnVoiceEcho = text => {
  if (!voice.on && !voice.playing) return false;
  const words = echoWords(text);
  if (words.length < 2) return false;
  // En español hablas con las mismas palabras que suenan: solo es eco si repite casi igual, y en orden, una frase entera.
  if (cfg.voiceLang === 'es') return words.length >= 4 && voice.saidAt.some(s => Date.now() - s.t < 8000 && sameRun(words, echoWords(s.en)) >= 0.85);
  const pool = new Set(voice.saidAt.filter(s => Date.now() - s.t < 12000).flatMap(s => echoWords(s.en)));
  return pool.size > 0 && words.filter(w => pool.has(w)).length / words.length >= 0.6;
};
/** Qué parte de «a» aparece en «b» en el mismo orden (0 a 1). */
function sameRun(a, b) {
  const d = new Array(b.length + 1).fill(0);
  for (const w of a) { let prev = 0; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = w === b[j - 1] ? prev + 1 : Math.max(d[j], d[j - 1]); prev = t; } }
  return a.length ? d[b.length] / a.length : 0;
}
function isEcho(text) {
  const mine = echoWords(text);
  if (!mine.length) return false;
  if (mine.length < 2) { // frase cortita ("¿Lo agrego?"): eco solo si sonó igual hace un momento
    const recent = new Set(heardRecently.filter(h => Date.now() - h.t < 4000).flatMap(h => h.words));
    return recent.has(mine[0]);
  }
  const pool = new Set(heardRecently.filter(h => Date.now() - h.t < 6000).flatMap(h => h.words));
  if (!pool.size) return false;
  const hits = mine.filter(w => pool.has(w)).length;
  return hits / mine.length >= 0.6;
}

function onVoiceMessage(m) {
  if (!voice.on) return;
  if (contOn()) return onContMessage(m); // modo continuo (continuous.js)
  if (m.type === 'NotMe') { noteOtherVoice(m.text); window.jmc.log(`MIVOZ otra voz, no traduzco (${m.score}) [${m.text}]`); return; }
  if (pttOn()) return onPttMessage(m);
  if (m.type === 'UtteranceEnd') return sendVoice(voice.joiner.flush());
  if (m.type !== 'Results') return;
  const text = (m.channel?.alternatives?.[0]?.transcript || '').trim();
  if (!text) return;
  if (!m.is_final) { $('voiceInterim').textContent = '🎤 ' + (voice.joiner.pending ? voice.joiner.pending + ' ' : '') + text; return; }
  clearTimeout(voice.joinTimer);
  const ready = voice.joiner.add(text);
  if (ready) return sendVoice(ready);
  // Frase sin terminar: espera un poco por si sigues; si no, se envía igual.
  $('voiceInterim').textContent = '🎤 ' + voice.joiner.pending + ' …';
  voice.joinTimer = setTimeout(() => sendVoice(voice.joiner.flush()), 1200);
}

// Tú hablas en español: una frase claramente en inglés es la voz del otro colándose al micrófono.
const EN_WORDS = new Set('the you your what how why when where is are was were have has do does did can could would should will i we they this that with for about and of to in on it my me be been been tell'.split(' '));
const ES_WORDS = new Set('el la los las de que y en un una es por con para no se lo mi tu yo como pero mas muy este esta eso hay estamos tengo'.split(' '));
function looksEnglish(text) {
  const w = (text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]+/g) || [];
  if (w.length < 3) return false;
  const en = w.filter(x => EN_WORDS.has(x)).length, es = w.filter(x => ES_WORDS.has(x)).length;
  return en >= 2 && en > es * 2;
}

function sendVoice(text) {
  clearTimeout(voice.joinTimer);
  if (!text || !voice.on) return;
  if (window.kbIntercept) { text = window.kbIntercept(text); if (!text) return; } // «Oye Jarvis…»: no se traduce
  if (window.kbHear) window.kbHear('me', text);
  if (voice.muted) return;
  if (cfg.voiceLang !== 'es' && looksEnglish(text)) { if (window.trackSpeech) window.trackSpeech('mine', text); window.jmc.log(`MIVOZ ingles omitido [${text}]`); voice.joiner.flush && voice.joiner.flush(); return; }
  if (window.isOwnVoiceEcho && window.isOwnVoiceEcho(text)) { window.jmc.log(`MIVOZ mi inglés volvió al micrófono, omitido [${text}]`); return; }
  $('voiceInterim').textContent = '';
  const t0 = Date.now();
  const line = addVoiceLine(text, '', 0);
  const context = [...state.context.slice(-4).map(c => 'They: ' + c), ...voice.said.slice(-3).map(c => 'Me: ' + c)];
  if (canStream()) return sendVoiceStream(text, line, t0, context);
  // La traducción y la voz se piden en seguida; se reproducen en orden.
  const job = window.jmc.voiceSpeak(text, context).catch(err => ({ error: err.message }));
  voice.queue = voice.queue.then(async () => {
    const r = await job;
    if (isEcho(text)) { line.remove(); window.jmc.log(`MIVOZ eco omitido [${text}]`); return; }
    if (r.error) { line.set('⚠ ' + friendly(r.error)); voiceUi(friendly(r.error), 'error'); return; }
    if (!r.en) { line.remove(); return; }
    line.set(r.en, Date.now() - t0);
    if (window.trackSpeech) { window.trackSpeech('tool', r.en); window.rememberPhrase(r.en); }
    voice.said.push(r.en); voice.saidAt.push({ t: Date.now(), en: r.en }); if (voice.saidAt.length > 20) voice.saidAt.shift();
    window.jmc.log(`MIVOZ [${text}] => ${r.en} (ia ${r.msAi} ms, voz ${r.msTts} ms, total ${Date.now() - t0} ms)`);
    if (voice.on) await playVoice(r.audio);
  });
}

// ── Pulsar para hablar: una pulsación empieza, otra envía al instante. No hay que esperar la pausa,
// y nada de lo que se oiga mientras no hablas (el entrevistador, parlantes) se traduce.
const pttOn = () => cfg.voicePTT !== false && !contOn(); // en modo continuo no hace falta pulsar nada
function onPttMessage(m) {
  if (m.type === 'Results') {
    const text = (m.channel?.alternatives?.[0]?.transcript || '').trim();
    if (!text) return;
    if (m.is_final) voice.pttText.push(text);
    $('voiceInterim').textContent = '🎤 ' + [...voice.pttText, m.is_final ? '' : text].join(' ').trim();
    return;
  }
  if (m.type === 'UtteranceEnd' && m.forced) {
    const text = voice.pttText.join(' ').trim();
    voice.pttText = [];
    $('voiceInterim').textContent = '';
    if (text) sendVoice(text);
  }
}
function setTalking(on) {
  voice.talking = on;
  const b = $('pttBtn');
  b.classList.toggle('talking', on);
  b.textContent = on ? '⏺ Te escucho… suelta para enviar' : '🎙 Mantén para hablar';
}
// Mantener para hablar: al presionar empieza a escucharte, al soltar se envía.
function pttDown() {
  if (!voice.on || !pttOn() || voice.talking) return;
  voice.pttText = [];
  setTalking(true);
}
function pttUp() {
  if (!voice.talking) return;
  setTalking(false);
  setTimeout(() => window.jmc.voiceEnd(), 150); // deja pasar el último pedacito de audio
}

function togglePtt() {
  if (!voice.on) return toggleVoice(); // si «Mi voz» está apagada, la enciende
  if (!pttOn()) return;
  if (!voice.talking) { voice.pttText = []; setTalking(true); return; }
  setTalking(false);
  setTimeout(() => window.jmc.voiceEnd(), 120); // deja pasar el último pedacito de audio
}

async function startVoice() {
  if (voice.starting || voice.on) return; // un doble clic no debe arrancar dos veces
  voice.starting = true;
  try { await startVoiceNow(); } finally { voice.starting = false; }
}

async function startVoiceNow() {
  if (!cfg.anthropicKey) return voiceUi('Falta la clave de Anthropic (Ajustes).', 'error');
  const provider = cfg.ttsProvider || 'elevenlabs';
  if (provider === 'elevenlabs' ? !cfg.elevenKey : !cfg.openaiKey) {
    return voiceUi(`Falta la clave de ${provider === 'openai' ? 'OpenAI' : 'ElevenLabs'}: Ajustes → «Mi voz en inglés».`, 'error');
  }
  voiceUi('Preparando…');
  const r = await window.jmc.voiceStart();
  if (!r.ok) return voiceUi('No pude iniciar: ' + r.error, 'error');
  try {
    // Fijar tu micrófono físico: si después la Mac pasa el predeterminado al virtual, no te escucharías a ti mismo en inglés.
    const mic = await physicalMicId();
    // En español natural se convierte tu audio tal cual: los filtros del navegador (ruido, volumen, eco) lo vuelven metálico.
    // La cancelación de eco queda solo si escuchas por parlantes.
    const natural = contOn() && cfg.voiceLang === 'es', headset = await usingHeadphones();
    voice.stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: !(natural && headset), noiseSuppression: !natural, autoGainControl: true } }); // en español, sin filtros: el cancelador de eco borraba lo que decías mientras sonaba tu voz clonada, y el de ruido se comía a quien habla lejos. El volumen automático sí: sin él la voz llegaba bajísima y se convertía mal
    voice.captureNatural = natural; voice.captureDirect = directEs();
    window.jmc.log(`MIVOZ micrófono ${natural ? 'sin filtros' : 'con filtros'}${headset ? ', audífonos' : ', parlantes'}`);
  } catch (err) {
    window.jmc.voiceStop();
    return voiceUi('No pude usar el micrófono: ' + err.message, 'error');
  }
  voice.ctx = new AudioContext({ sampleRate: 16000 });
  await voice.ctx.audioWorklet.addModule('pcm-worklet.js');
  const node = new AudioWorkletNode(voice.ctx, 'pcm-worklet');
  voice.ctx.createMediaStreamSource(voice.stream).connect(node);
  if (directEs()) await directStart();
  node.port.onmessage = e => {
    if (voice.direct) { if (!voice.muted) window.jmc.voiceAudio(e.data); return; } // tu voz ya pasa tal cual; esto es solo para el texto y «Oye Jarvis»
    // Si te escuchas por parlantes, no tomar tu propia voz en inglés como si hablaras tú.
    if (voice.playing && cfg.voiceMonitor && !contOn()) return; // en modo continuo sigues hablando mientras suena tu inglés
    if (voice.muted) return; // «Callar mi voz»: no se escucha ni se envía nada
    if (pttOn() && !voice.talking) return; // pulsar para hablar: solo mientras está activado
    window.jmc.voiceAudio(e.data);
  };
  if (contOn()) await contStart();
  voice.on = true;
  voice.headset = await usingHeadphones(); contLiveSync();
  document.body.classList.toggle('no-suggest', cfg.voiceSuggest === false);
  voice.pttText = [];
  setTalking(false);
  $('pttBtn').classList.toggle('hidden', !pttOn());
  startRecording().catch(err => window.jmc.log('MIVOZ grabación error ' + err.message));
  window.voiceActive = true;
  document.body.classList.add('voice-mode');
  const outLang = cfg.voiceLang === 'es' ? 'español' : 'inglés';
  const where = cfg.voiceOutput ? 'en el micrófono virtual' : 'por tus parlantes (falta el micrófono virtual)';
  let outName = window.jmc.platform === 'darwin' ? 'BlackHole 2ch' : 'CABLE Output';
  try {
    const d = (await navigator.mediaDevices.enumerateDevices()).find(x => x.kind === 'audiooutput' && x.deviceId === cfg.voiceOutput);
    if (d && d.label) { voice.outLabel = d.label; outName = /cable input/i.test(d.label) ? 'CABLE Output' : d.label.replace(/\s*\(.*\)$/, ''); }
  } catch { /* sin nombres */ }
  let micHint = ` En la reunión elige como micrófono «${outName}».`;
  if (cfg.voiceAutoMic === true && cfg.voiceOutput && window.jmc.platform === 'darwin') {
    const r = await window.jmc.voiceSysMic(true, voice.outLabel || outName).catch(err => ({ ok: false, error: err.message }));
    voice.sysmic = !!r.ok;
    micHint = r.ok
      ? ` La Mac ya usa «${r.virtual}» como micrófono: en Meet, Teams, WhatsApp o Zoom deja el micrófono en «Predeterminado».`
      : `${micHint} (No pude cambiar el micrófono de la Mac: ${r.error})`;
  }
  const how = contOn() ? ' Modo continuo: habla con naturalidad, se traduce por pedazos mientras hablas y se calla si el otro te interrumpe.' : pttOn() ? ' Mantén presionado el botón «Mantén para hablar» mientras hablas; al soltarla, sale en inglés.' : '';
  voiceUi(`🟢 Habla: sale en ${outLang} ${where}.${how}${micHint}${voice.rec ? ' ⏺ Grabando la conversación.' : ''}`, 'live',
    cfg.voiceOutput ? (voice.sysmic ? '🟢 Habla, te escuchan' : `🟢 Habla. En la reunión elige el micrófono «${outName}»`) : '🟠 Habla: suena por tus parlantes, la reunión aún no te escucha');
}

// Español + «Solo yo»: no hay nada que traducir ni que cambiar. Tu voz real va directo al micrófono virtual, sin demora.
const directEs = () => cfg.voiceLang === 'es' && cfg.onlyMyVoice !== false && !!cfg.voicePrint && !!cfg.voiceOutput;
async function directStart() {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  try { await ctx.setSinkId(cfg.voiceOutput); } catch (err) { ctx.close(); window.jmc.log('MIVOZ directo: ' + err.message); return; }
  const gain = ctx.createGain(); gain.gain.value = voice.muted ? 0 : 1;
  ctx.createMediaStreamSource(voice.stream).connect(gain).connect(ctx.destination);
  await ctx.resume();
  voice.direct = { ctx, gain };
  window.jmc.log('MIVOZ directo: tu voz real, sin convertir');
}
function directStop() { if (voice.direct) { voice.direct.ctx.close().catch(() => {}); voice.direct = null; } }

async function usingHeadphones() {
  try {
    const d = (await navigator.mediaDevices.enumerateDevices()).find(x => x.kind === 'audiooutput' && x.deviceId === 'default');
    return !!d && /aud[ií]fono|auricular|headphone|headset|earphone|airpods|buds|externos/i.test(d.label);
  } catch { return false; }
}

// El micrófono real del usuario (no el virtual), para capturarlo aunque cambie el predeterminado.
async function physicalMicId() {
  try {
    const all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    const isVirtual = d => /ideashare|blackhole|cable output|vb-audio/i.test(d.label);
    const def = all.find(d => d.deviceId === 'default');
    const real = all.filter(d => d.deviceId !== 'default' && d.deviceId !== 'communications' && !isVirtual(d));
    // El predeterminado actual, si es físico ("Predeterminado - Micrófono externo").
    const byDefault = def && real.find(d => def.label.includes(d.label));
    return (byDefault || real[0] || {}).deviceId || null;
  } catch { return null; }
}

async function stopVoice() {
  clearTimeout(voice.joinTimer);
  voice.joiner.flush(); // al pausar no se envía una frase a medias
  voice.on = false;
  contStop();
  directStop();
  setTalking(false);
  $('pttBtn').classList.add('hidden');
  stopRecording().catch(err => window.jmc.log('MIVOZ grabación error ' + err.message));
  window.voiceActive = false;
  document.body.classList.remove('voice-mode');
  window.jmc.voiceStop();
  if (voice.sysmic) { voice.sysmic = false; window.jmc.voiceSysMic(false).catch(() => {}); }
  if (voice.stream) voice.stream.getTracks().forEach(t => t.stop());
  if (voice.ctx) await voice.ctx.close().catch(() => {});
  voice.stream = voice.ctx = null;
  voice.muted = false;
  $('voiceInterim').textContent = '';
  $('voiceBox').classList.add('hidden');
  renderHome();
}

/** Corta ya lo que está sonando y descarta lo pendiente. */
function hushVoice() {
  clearTimeout(voice.joinTimer); voice.joiner.flush(); voice.pttText = [];
  $('voiceInterim').textContent = '';
  if (cont.player) { cont.gen++; cont.player.fadeStop(80); clearTimeout(cont.timer); cont.chunker.flush(); cont.early.reset(); cont.prevEn = ''; }
  voice.epoch = (voice.epoch || 0) + 1; // sin modo continuo: lo que ya venía en camino tampoco suena
}

const toggleVoice = () => (voice.on ? stopVoice() : startVoice()).catch(err => { window.jmc.log('MIVOZ fallo ' + (err && err.stack || err)); voiceUi('Error: ' + (err && err.message || err), 'error'); });

// ── Ajustes de la voz ──

async function loadVoiceSettings() {
  $('ttsProvider').value = cfg.ttsProvider || 'elevenlabs';
  $('elevenKey').value = cfg.elevenKey || '';
  $('openaiKey').value = cfg.openaiKey || '';
  $('openaiVoice').value = cfg.openaiVoice || 'onyx';
  $('voiceMonitor').checked = cfg.voiceMonitor !== false;
  $('voiceRecord').checked = !!cfg.voiceRecord;
  $('voiceAutoMic').checked = cfg.voiceAutoMic === true;
  $('voiceTone').checked = cfg.voiceTone !== false;
  $('voicePTT').checked = cfg.voicePTT !== false;
  $('voiceStream').checked = cfg.voiceStream !== false;
  $('esLive').checked = cfg.esLive !== false;
  $('esNatural').checked = cfg.esNatural !== false;
  $('voiceContinuous').checked = cfg.voiceContinuous !== false;
  $('hearSpanish').checked = !!cfg.hearSpanish;
  $('onlyMyVoice').checked = cfg.onlyMyVoice !== false;
  $('enrollInfo').textContent = cfg.voicePrint ? '✅ Tu voz está registrada: solo se traduce tu voz.' : 'Aún sin registrar: se traduce cualquier voz en español que entre al micrófono.';
  $('voiceBargeIn').checked = cfg.voiceBargeIn !== false;
  $('voiceSuggest').checked = cfg.voiceSuggest !== false;
  $('voiceSpeed').value = String(cfg.voiceSpeed || 1);
  $('voiceTone2').value = cfg.voiceTone2 || 'calm';
  $('voiceProsody').checked = cfg.voiceProsody !== false;
  $('voicePassLaugh').checked = cfg.voicePassLaugh !== false;
  $('cloneInfo').textContent = cfg.elevenVoiceId ? '✅ Tu voz clonada está lista.' : 'Aún sin clonar: se usa una voz estándar.';
  const sel = $('voiceOutput');
  sel.innerHTML = '';
  sel.add(new Option('— parlantes / audífonos (para probar) —', ''));
  const devices = await navigator.mediaDevices.enumerateDevices();
  devices.filter(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications').forEach(d => {
    sel.add(new Option(d.label || 'salida ' + d.deviceId.slice(0, 6), d.deviceId));
  });
  if (cfg.voiceOutput && [...sel.options].some(o => o.value === cfg.voiceOutput)) sel.value = cfg.voiceOutput;
  else {
    const virtual = [...sel.options].find(o => /blackhole|ideashare|cable input|vb-audio/i.test(o.text));
    sel.value = virtual ? virtual.value : '';
  }
  window.jmc.log('MIVOZ salidas: ' + [...sel.options].map(o => o.text + (o.value === sel.value ? ' [elegida]' : '')).join(' | '));
  $('voiceOutputNote').textContent = [...sel.options].some(o => /blackhole|ideashare|cable input|vb-audio/i.test(o.text))
    ? 'Elige el micrófono virtual. En la reunión pon como micrófono ' + (window.jmc.platform === 'darwin' ? '«BlackHole 2ch».' : '«CABLE Output».')
    : (window.jmc.platform === 'darwin'
      ? 'Falta el micrófono virtual: instala BlackHole 2ch (existential.audio/blackhole o «brew install blackhole-2ch») y vuelve a abrir Ajustes.'
      : 'Falta el micrófono virtual: instala VB-CABLE (vb-audio.com/Cable) y vuelve a abrir Ajustes.');
}

async function saveVoiceSettings() {
  await window.jmc.setConfig({
    ttsProvider: $('ttsProvider').value,
    elevenKey: $('elevenKey').value.trim(),
    openaiKey: $('openaiKey').value.trim(),
    openaiVoice: $('openaiVoice').value,
    voiceOutput: $('voiceOutput').value,
    voiceMonitor: $('voiceMonitor').checked,
    voiceRecord: $('voiceRecord').checked,
    voiceAutoMic: $('voiceAutoMic').checked,
    voiceTone: $('voiceTone').checked,
    voicePTT: $('voicePTT').checked,
    voiceStream: $('voiceStream').checked,
    esLive: $('esLive').checked,
    esNatural: $('esNatural').checked,
    voiceContinuous: $('voiceContinuous').checked,
    hearSpanish: $('hearSpanish').checked,
    onlyMyVoice: $('onlyMyVoice').checked,
    voiceBargeIn: $('voiceBargeIn').checked,
    voiceSuggest: $('voiceSuggest').checked,
    voiceSpeed: Number($('voiceSpeed').value) || 1,
    voiceTone2: $('voiceTone2').value || 'calm',
    voiceProsody: $('voiceProsody').checked,
    voicePassLaugh: $('voicePassLaugh').checked,
  });
  cfg = await window.jmc.getConfig();
  if (window.applyMeeting) window.applyMeeting();
  if (typeof contLiveSync === 'function') contLiveSync();
  if (typeof contApplySettings === 'function') contApplySettings().catch(err => window.jmc.log('MIVOZ ajustes ' + err.message));
}

async function testVoice() {
  await saveVoiceSettings();
  $('cloneInfo').textContent = 'Probando…';
  try {
    await playVoice(await window.jmc.voiceTts("Hi everyone, this is my English voice. Can you hear me well?", 'en'));
    $('cloneInfo').textContent = 'Si sonó, la voz funciona. ' + (cfg.elevenVoiceId ? '(voz clonada)' : '');
  } catch (err) { $('cloneInfo').textContent = '⚠ ' + err.message; }
}

async function toggleClone() {
  if (!voice.cloneRec) {
    await saveVoiceSettings();
    if (!cfg.elevenKey) { $('cloneInfo').textContent = 'Primero pega tu clave de ElevenLabs.'; return; }
    try { voice.cloneRec = await recordMic(); } catch (err) { $('cloneInfo').textContent = 'Micrófono: ' + err.message; return; }
    $('cloneText').textContent = CLONE_TEXT;
    $('cloneText').classList.remove('hidden');
    let s = 0;
    $('cloneBtn').textContent = '⏹ Terminar (0 s)';
    voice.cloneTimer = setInterval(() => {
      s++;
      $('cloneBtn').textContent = `⏹ Terminar (${s} s${s < 60 ? ', mínimo 60' : ''})`;
      if (s >= 150) toggleClone();
    }, 1000);
    return;
  }
  clearInterval(voice.cloneTimer);
  const rec = voice.cloneRec;
  voice.cloneRec = null;
  $('cloneBtn').textContent = '🎙 Clonar mi voz';
  $('cloneText').classList.add('hidden');
  const buf = await rec.stop();
  if (buf.byteLength < 16000 * 2 * 55) { $('cloneInfo').textContent = 'Muy corto: graba al menos un minuto para que la voz se parezca a la tuya.'; return; }
  $('cloneInfo').textContent = 'Subiendo tu voz a ElevenLabs…';
  try {
    await window.jmc.voiceClone(buf);
    cfg = await window.jmc.getConfig();
    $('ttsProvider').value = 'elevenlabs';
    $('cloneInfo').textContent = '✅ Tu voz clonada está lista. Pulsa «Probar voz».';
  } catch (err) { $('cloneInfo').textContent = '⚠ ' + err.message; }
}

// «Registrar mi voz»: 20 s hablando normal. Después, solo tu voz se traduce (lo de otras personas se ignora).
async function toggleEnroll() {
  if (!voice.enrollRec) {
    try { voice.enrollRec = await recordMic(); } catch (err) { window.jmc.log('MIVOZ registrar mi voz: micrófono ' + err.message); $('enrollInfo').textContent = 'Micrófono: ' + err.message; return; }
    window.jmc.log('MIVOZ registrar mi voz: grabando');
    let s = 0;
    $('enrollInfo').textContent = 'Habla normal en español, como en una reunión (cuenta qué hiciste hoy). Solo tú, sin otras voces cerca.';
    $('enrollBtn').textContent = '⏹ Terminar (0 s)';
    voice.enrollTimer = setInterval(() => { s++; $('enrollBtn').textContent = `⏹ Terminar (${s} s${s < 20 ? ', mínimo 20' : ''})`; if (s >= 40) toggleEnroll(); }, 1000);
    return;
  }
  clearInterval(voice.enrollTimer);
  const rec = voice.enrollRec; voice.enrollRec = null;
  $('enrollBtn').textContent = '🎙 Registrar mi voz (20 s)';
  const buf = await rec.stop();
  if (buf.byteLength < 16000 * 2 * 15) { window.jmc.log('MIVOZ registrar mi voz: muy corto'); $('enrollInfo').textContent = 'Muy corto: habla al menos 20 segundos.'; return; }
  $('enrollInfo').textContent = 'Guardando tu huella de voz…';
  const r = await window.jmc.voiceEnroll(buf).catch(err => ({ ok: false, error: err.message }));
  cfg = await window.jmc.getConfig();
  $('onlyMyVoice').checked = cfg.onlyMyVoice !== false;
  window.jmc.log('MIVOZ registrar mi voz: ' + (r.ok ? 'ok' : 'ERROR ' + r.error) + ` (${Math.round(buf.byteLength / 32000)} s)`);
  $('enrollInfo').textContent = r.ok ? '✅ Listo: desde ahora solo se traduce tu voz. (Si «Mi voz» estaba encendida, apágala y préndela.)' : '⚠ ' + r.error;
}

function initVoice() {
  window.jmc.onVoiceHotkey(() => (voice.on ? setMuted(!voice.muted) : toggleMeeting())); // atajo: callar o volver a hablar
  window.jmc.onPttHotkey(togglePtt);
  window.jmc.onVoiceStream(onVoiceStream);
  // Botón: mantenerlo presionado = hablar; un toque corto = empieza, y otro toque = envía.
  let pressAt = 0, wasTalking = false;
  $('pttBtn').addEventListener('pointerdown', e => {
    e.preventDefault();
    if (!voice.on) return toggleVoice();
    pressAt = Date.now(); wasTalking = voice.talking;
    if (wasTalking) pttUp(); else pttDown();
  });
  $('pttBtn').addEventListener('pointerup', () => { if (!wasTalking && pressAt && Date.now() - pressAt > 350) pttUp(); pressAt = 0; });
  $('pttBtn').addEventListener('pointerleave', () => { if (pressAt && !wasTalking && Date.now() - pressAt > 350) pttUp(); pressAt = 0; });
  window.jmc.onPttHold(down => (down ? pttDown() : pttUp()));
  window.jmc.onVoice(onVoiceMessage);
  window.jmc.onVoiceError(err => { if (voice.on) stopVoice().then(() => voiceUi('Se detuvo el motor de voz (' + err + '). Pulsa «Empezar» para volver.', 'error')); });
  $('settingsBtn').addEventListener('click', () => loadVoiceSettings());
  $('settings').addEventListener('close', () => setTimeout(saveVoiceSettings, 50));
  $('voiceTestBtn').onclick = testVoice;
  $('cloneBtn').onclick = toggleClone;
  $('enrollBtn').onclick = toggleEnroll;
  // Las casillas de «Mi voz» se guardan apenas las cambias (antes solo con «Guardar»: si cerrabas con la X o Esc, no quedaba).
  ['esLive', 'voicePassLaugh', 'voiceProsody', 'voiceMonitor', 'esNatural', 'voiceContinuous', 'voiceBargeIn', 'onlyMyVoice', 'hearSpanish', 'voiceTone', 'voiceRecord', 'voiceAutoMic', 'voiceSuggest', 'voiceStream', 'voicePTT']
    .concat(['voiceTone2', 'voiceSpeed']).forEach(id => { const el = $(id); if (el) el.addEventListener('change', () => { window.jmc.log(`MIVOZ ajuste ${id} = ${el.type === "checkbox" ? el.checked : el.value}`); saveVoiceSettings(); }); });
}

window.addEventListener('DOMContentLoaded', initVoice);

// Cualquier error de la página queda en el registro (logs/session.log) para poder diagnosticar.
window.addEventListener('error', e => { try { window.jmc.log('ERROR pagina ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); } catch { /* */ } });
window.addEventListener('unhandledrejection', e => { try { window.jmc.log('ERROR promesa ' + (e.reason && e.reason.message || e.reason)); } catch { /* */ } });
