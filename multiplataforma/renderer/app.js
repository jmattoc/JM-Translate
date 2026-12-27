// Página principal: captura el audio de la reunión, lo manda a Deepgram, muestra subtítulos
// traducidos y pide al copiloto una respuesta cuando el entrevistador termina de hablar.
/* global TranscriptState, deepgramUrl, recordHeard, recordAnswer, setCurrent, pushPhone, applyPhone, initPractice, currentAnswer */

const $ = id => document.getElementById(id);
let cfg = {};
let session = null;   // { stream, ctx, ws, keepAlive }
let state = new TranscriptState();
let copilotRequest = 0;
let finishedRequest = 0;   // la respuesta que ya llegó completa: se ignoran trozos que lleguen tarde
let wantListening = false; // true mientras el usuario quiere escuchar: se reconecta sola si se corta
let retryTimer = null;
let permissionHelpShown = false;

const MAX_LINES = 60;
const MIN_QUESTION_WORDS = 4;

function setStatus(text, kind = '') {
  window.jmc.log('ESTADO ' + text);
  $('status').textContent = text;
  $('status').className = 'status ' + kind;
}

// ───────────── ajustes ─────────────

async function loadSources() {
  const select = $('source');
  select.innerHTML = '';
  select.add(new Option('Audio del sistema (lo que suena en tu computadora)', 'system'));
  try {
    // Pide permiso de micrófono una vez para que aparezcan los nombres de los dispositivos.
    const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
    tmp.getTracks().forEach(t => t.stop());
  } catch { /* sin permiso: se listan sin nombre */ }
  const devices = await navigator.mediaDevices.enumerateDevices();
  devices.filter(d => d.kind === 'audioinput').forEach(d => {
    select.add(new Option(`Entrada: ${d.label || 'dispositivo ' + d.deviceId.slice(0, 6)}`, d.deviceId));
  });
  select.value = [...select.options].some(o => o.value === cfg.source) ? cfg.source : 'system';
  $('sourceNote').textContent = window.jmc.platform === 'darwin'
    ? 'En Mac: «Audio del sistema» necesita macOS 14.2 o posterior y el permiso de grabación de audio. Si no funciona, instala BlackHole y elige «BlackHole 2ch».'
    : 'En Windows: «Audio del sistema» captura todo lo que suena. Si ya usas VB-Cable, también puedes elegir su entrada.';
}

async function openSettings() {
  for (const k of ['anthropicKey', 'deepgramKey', 'profile', 'job']) $(k).value = cfg[k] || '';
  $('engine').value = cfg.engine === 'deepgram' ? 'deepgram' : 'local';
  for (const k of ['copilot', 'hideFromCapture', 'alwaysOnTop', 'autoStart', 'phone']) $(k).checked = !!cfg[k];
  await loadSources();
  $('settings').showModal();
}

async function saveSettings() {
  cfg = await window.jmc.setConfig({
    anthropicKey: $('anthropicKey').value.trim(),
    deepgramKey: $('deepgramKey').value.trim(),
    profile: $('profile').value,
    job: $('job').value,
    source: $('source').value,
    engine: $('engine').value,
    copilot: $('copilot').checked,
    hideFromCapture: $('hideFromCapture').checked,
    alwaysOnTop: $('alwaysOnTop').checked,
    autoStart: $('autoStart').checked,
    phone: $('phone').checked,
  });
  applyPhone();
  setStatus(session ? '👂 Escuchando la reunión' : '', session ? 'live' : '');
}

// ───────────── audio → Deepgram ─────────────

async function getAudioStream() {
  const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  if (cfg.source && cfg.source !== 'system') {
    return navigator.mediaDevices.getUserMedia({ audio: { ...raw, deviceId: { exact: cfg.source } } });
  }
  // Si el sistema no responde (por ejemplo, falta un permiso), no se queda colgada.
  const stream = await Promise.race([
    navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('el sistema no respondió; revisa el permiso de grabación de pantalla y audio')), 8000)),
  ]);
  stream.getVideoTracks().forEach(t => t.stop()); // solo interesa el audio
  if (stream.getAudioTracks().length === 0) throw new Error('El sistema no entregó audio. Revisa los permisos o usa BlackHole / VB-Cable.');
  return stream;
}

async function start() {
  const local = cfg.engine !== 'deepgram';
  if (!cfg.anthropicKey) { openSetup(1); return; } // sin clave no hay traducción: mejor guiar que «escuchar» sin resultado
  if (!local && !cfg.deepgramKey) { setStatus('Falta la clave de Deepgram (⚙ Ajustes), o elige el motor local.', 'error'); return; }
  wantListening = true;
  clearTimeout(retryTimer);
  $('startBtn').textContent = '⏹ Dejar de escuchar';
  setStatus('Conectando…');
  try {
    const stream = await getAudioStream();
    const ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.audioWorklet.addModule('pcm-worklet.js');
    const node = new AudioWorkletNode(ctx, 'pcm-worklet');
    ctx.createMediaStreamSource(stream).connect(node);

    let ws = null;
    let keepAlive = null;
    if (local) {
      setStatus('Cargando el motor de voz…');
      const r = await window.jmc.sttStart();
      if (!r.ok) throw new Error(r.error);
      node.port.onmessage = e => { if (window.echoGuard && voice.on) window.echoGuard.add('ellos', new Int16Array(e.data)); window.jmc.sttAudio(e.data); };
      setStatus('👂 Escuchando la reunión', 'live');
    } else {
      ws = new WebSocket(deepgramUrl(), ['token', cfg.deepgramKey]);
      ws.binaryType = 'arraybuffer';
      node.port.onmessage = e => { if (ws.readyState === WebSocket.OPEN) ws.send(e.data); };
      ws.onopen = () => setStatus('Escuchando (Deepgram)', 'live');
      ws.onmessage = e => { try { onDeepgram(JSON.parse(e.data)); } catch { /* mensaje no JSON */ } };
      ws.onerror = () => setStatus('Error de conexión con Deepgram (¿clave correcta?).', 'error');
      ws.onclose = ev => {
        if (!session || session.ws !== ws) return;
        teardown();
        scheduleRetry(`Se cortó la conexión (${ev.code}).`);
      };
      keepAlive = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'KeepAlive' })); }, 8000);
    }

    session = { stream, ctx, ws, keepAlive, local };
    state = new TranscriptState();
    $('startBtn').textContent = '⏹ Dejar de escuchar';
  } catch (err) {
    const d = await window.jmc.diagnoseCapture().catch(() => ({}));
    window.jmc.log('DIAGNOSTICO ' + JSON.stringify(d) + ' error=' + err.message);
    if (d.platform === 'darwin' && (d.screen !== 'granted' || d.lastCaptureProblem === 'sin-permiso') && (cfg.source || 'system') === 'system') {
      if (!permissionHelpShown) { permissionHelpShown = true; window.jmc.openCaptureSettings(); }
      scheduleRetry('Falta el permiso de macOS: en Configuración → Privacidad y seguridad → «Grabación de pantalla y audio del sistema», activa «Electron» y vuelve a abrir la app.');
      return;
    }
    scheduleRetry('No se pudo capturar el audio: ' + err.message);
  }
}

/** Reintenta cada 5 s mientras el usuario quiera escuchar (internet que se cae, Deepgram que corta…). */
function scheduleRetry(reason) {
  if (!wantListening) return;
  setStatus(reason + ' Reintentando en 5 s…', 'error');
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { if (wantListening && !session) start(); }, 5000);
}

function stop() {
  wantListening = false;
  clearTimeout(retryTimer);
  teardown();
  $('startBtn').textContent = '👂 Solo ver subtítulos';
  setStatus('');
  if (window.kbLearnNow) window.kbLearnNow(); // terminó la llamada: lo último que se habló también se resume
}

function teardown() {
  if (!session) return;
  const s = session;
  session = null;
  clearInterval(s.keepAlive);
  if (s.local) window.jmc.sttStop();
  if (s.ws) {
    try { s.ws.send(JSON.stringify({ type: 'CloseStream' })); } catch { /* ya cerrada */ }
    try { s.ws.close(); } catch { /* ya cerrada */ }
  }
  s.stream.getTracks().forEach(t => t.stop());
  s.ctx.close();
  $('interim').textContent = '';
  if (!wantListening) $('startBtn').textContent = '👂 Solo ver subtítulos';
}

// ───────────── subtítulos y copiloto ─────────────

// ───────────── pronunciación: lee la respuesta en voz alta ─────────────
// Mientras suena, se ignora el audio capturado para no tomar esta voz como si fuera el entrevistador.
let speaking = false;
function setSpeaking(v) { speaking = v; }
function speak(rate) { speakText($('copilotEn').textContent.trim(), rate); }
function speakText(text, rate) {
  if (!text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.rate = rate;
  const voices = speechSynthesis.getVoices();
  const voice = voices.find(v => v.lang === 'en-US' && /Samantha|Alex|Daniel|Google US/i.test(v.name))
    || voices.find(v => v.lang && v.lang.startsWith('en'));
  if (voice) u.voice = voice;
  speaking = true;
  u.onend = u.onerror = () => { setTimeout(() => { speaking = false; }, 400); };
  speechSynthesis.speak(u);
}

function onDeepgram(msg) {
  if (speaking) return;
  for (const ev of state.handle(msg)) {
    if (ev.type === 'interim') { $('interim').textContent = ev.text; if (window.noteSystemAudio) window.noteSystemAudio(ev.text); if (window.onOtherSpeech) window.onOtherSpeech(ev.text); }
    else if (ev.type === 'final') { $('interim').textContent = ''; if (window.isOwnVoiceEcho && window.isOwnVoiceEcho(ev.text)) { window.jmc.log('OIDO (mi voz, omitido) ' + ev.text); continue; } if (window.isEsEcho && window.isEsEcho(ev.text)) { window.jmc.log('OIDO (voz en español, omitido) ' + ev.text); continue; } window.jmc.log('OIDO ' + ev.text); if (window.onOtherSpeech) window.onOtherSpeech(ev.text); recordHeard(ev.text); if (window.kbHear) window.kbHear('them', ev.text); if (window.noteSystemAudio) window.noteSystemAudio(ev.text); addLine(ev.text); }
    else if (ev.type === 'turn-end') {
      // Primero «Lo que sé» (tus notas); si no lo cubren, el copiloto de siempre.
      const q = ev.question, c = ev.context;
      if (window.kbOnQuestion) window.kbOnQuestion(q, c).then(done => { if (!done) maybeAskCopilot(q, c); });
      else maybeAskCopilot(q, c);
    }
  }
}

const ES_HINTS = new Set('el la los las de del que y en un una es por con para no se lo le mi tu yo como pero mas muy este esta eso hay estamos tengo usted ustedes buenos buenas gracias'.split(' '));
const EN_HINTS = new Set('the you your what how why when where is are was were have has do does did can could would should will we they this that with for about and of to in on it my me be tell through'.split(' '));
function isSpanishText(text) {
  const w = (text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-zñ]+/g) || [];
  return w.filter(x => ES_HINTS.has(x)).length > w.filter(x => EN_HINTS.has(x)).length;
}

function addLine(original) {
  const line = document.createElement('div');
  line.className = 'line them';
  const who = document.createElement('div');
  who.className = 'who';
  who.textContent = 'Ellos';
  line.append(who);
  const orig = document.createElement('div');
  orig.className = 'orig';
  orig.textContent = original;
  const tr = document.createElement('div');
  tr.className = 'tr';
  tr.textContent = '…';
  line.append(orig, tr);
  $('lines').append(line);
  while ($('lines').children.length > MAX_LINES) $('lines').firstChild.remove();
  $('lines').scrollTop = $('lines').scrollHeight;

  window.jmc.translate(original)
    .then(es => {
      window.jmc.log('TRAD ' + es);
      tr.textContent = es && es.trim() ? es : '';
      // Siempre igual: inglés chico arriba, español grande abajo (si el original era español, se invierten).
      if (es && isSpanishText(original)) { orig.textContent = es; tr.textContent = original; }
      else if (es && es.trim() && cfg.hearSpanish && window.sayEs) window.sayEs(es.trim()); // opcional: oírlo en español
    })
    .catch(err => { tr.textContent = '(sin traducción) ' + friendly(err); });
}

function maybeAskCopilot(question, context) {
  if (!cfg.copilot || !cfg.aiSuggest) return; // solo con «💡 Sugerirme respuestas» activado
  if (window.voiceActive && cfg.voiceSuggest === false) return;
  if (question.split(/\s+/).filter(Boolean).length < MIN_QUESTION_WORDS) return; // «Okay», «Thanks»…
  askCopilot(question, context);
}

function showAnswer(r) {
  $('copilotKeys').textContent = r.keys ? '🔑 ' + r.keys : '';
  $('copilotEn').textContent = r.en || '';
  $('copilotPron').textContent = r.pron ? '🗣 ' + r.pron : '';
  // El español viene en tandas («a | b | c»): una línea por tanda, para decir cada una de un tirón.
  const es = $('copilotEs');
  es.textContent = '';
  String(r.es || '').split(/\s*\|\s*/).filter(Boolean).forEach(t => { const d = document.createElement('div'); d.className = 'chunk'; d.textContent = t; es.append(d); });
}

async function askCopilot(question, context) {
  const id = ++copilotRequest;
  $('copilotBox').dataset.from = 'ia';
  $('copilotBox').classList.remove('hidden');
  $('copilotHint').textContent = 'Copiloto pensando…';
  showAnswer({});
  try {
    const r = await window.jmc.copilot(id, question, context);
    if (id !== copilotRequest) return; // ya llegó otra pregunta
    finishedRequest = id;
    if (r.skip) { // no era una pregunta para ti (anuncio, video, otro idioma)
      window.jmc.log(`COPILOTO omitido [${question}]`);
      $('copilotBox').classList.add('hidden');
      return;
    }
    $('copilotHint').textContent = (r.hint ? 'Preguntaron: ' + r.hint : 'Respuesta sugerida')
      + ` · empezó en ${(r.firstMs / 1000).toFixed(1)} s`;
    showAnswer(r);
    recordAnswer(question, r);
    window.jmc.log(`COPILOTO (primer texto ${r.firstMs} ms, total ${r.ms} ms, fin ${r.stop || '?'}) [${question}] => ${r.en} | ${r.es}`);
    window.jmc.log(`PRONUNCIACION ${r.pron}`);
  } catch (err) {
    if (id !== copilotRequest) return;
    $('copilotHint').textContent = 'Copiloto no disponible';
    window.jmc.log('COPILOTO ERROR ' + err.message);
    $('copilotEs').textContent = friendly(err);
  }
}

// Vista: respuesta completa grande, o ideas clave grandes (para decirlo con tus palabras).
function applyView() {
  const keys = cfg.answerView === 'keys';
  $('copilotBox').classList.toggle('view-keys', keys);
  $('viewBtn').textContent = keys ? '📝 Completa' : '🔑 Ideas clave';
}

/** Pide la respuesta ya, con lo que el entrevistador lleva dicho (aunque no haya hecho pausa). */
function answerNow() {
  const interim = $('interim').textContent.trim();
  if (interim) state.pendingQuestion = (state.pendingQuestion + ' ' + interim).trim();
  const ev = state._turnEnd();
  if (ev.length) { window.jmc.log('RESPONDER YA ' + ev[0].question); askCopilot(ev[0].question, ev[0].context); return; }
  const last = state.context[state.context.length - 1]; // nada nuevo: vuelve a responder lo último
  if (last) askCopilot(last, state.context.slice(-7, -1));
  else setStatus('Todavía no escuché ninguna pregunta.');
}

// El inglés aparece mientras la IA lo escribe.
function onCopilotPartial(id, partial) {
  if (id !== copilotRequest || id === finishedRequest || partial.skip) return;
  if (partial.en) $('copilotHint').textContent = 'Respuesta sugerida (escribiendo…)';
  showAnswer(partial);
  pushPhone(partial, true);
}

// ───────────── preparación para una oferta ─────────────

function renderPrep() {
  const list = $('prepList');
  list.innerHTML = '';
  const prep = cfg.prep || [];
  $('prepCount').textContent = prep.length ? `${prep.length} preguntas preparadas` : 'Todavía no hay preguntas preparadas.';
  prep.forEach((x, i) => {
    const item = document.createElement('button');
    item.className = 'prep-item';
    item.type = 'button';
    item.textContent = `${i + 1}. ${x.q}` + (x.qes ? `  ·  ${x.qes}` : '');
    item.onclick = () => {
      $('prep').close();
      copilotRequest++;
      $('copilotBox').classList.remove('hidden');
      $('copilotHint').textContent = 'Práctica: ' + x.q;
      showAnswer(x);
      setCurrent({ ...x, hint: x.qes || x.q });
    };
    list.append(item);
  });
}

async function generatePrep() {
  if (!cfg.job || !cfg.job.trim()) { $('prepCount').textContent = 'Primero pega la descripción del puesto en ⚙ Ajustes.'; return; }
  $('prepBtn').disabled = true;
  $('prepCount').textContent = 'Preparando 30 preguntas con tus respuestas… (≈1 minuto)';
  try {
    cfg.prep = await window.jmc.prepare();
    window.jmc.log(`PREPARACION ${cfg.prep.length} preguntas`);
  } catch (err) {
    $('prepCount').textContent = 'No se pudo preparar: ' + err.message;
    window.jmc.log('PREPARACION ERROR ' + err.message);
    $('prepBtn').disabled = false;
    return;
  }
  $('prepBtn').disabled = false;
  renderPrep();
}

// ───────────── arranque ─────────────

window.addEventListener('DOMContentLoaded', async () => {
  cfg = await window.jmc.getConfig();
  window.jmc.onEngineProgress(text => setStatus(text)); // primera vez: descarga del motor
  window.jmc.onStt(onDeepgram, err => { if (session && session.local) { teardown(); scheduleRetry('Motor de voz: ' + err + '.'); } });
  $('startBtn').onclick = () => (session || wantListening ? stop() : start());
  $('settingsBtn').onclick = openSettings;
  $('prepOpenBtn').onclick = () => { renderPrep(); $('prep').showModal(); };
  $('prepBtn').onclick = generatePrep;
  $('prepCloseBtn').onclick = () => $('prep').close();
  $('answerNowBtn').onclick = answerNow;
  window.jmc.onAnswerHotkey(answerNow);
  $('viewBtn').onclick = async () => { cfg = await window.jmc.setConfig({ answerView: cfg.answerView === 'keys' ? 'full' : 'keys' }); applyView(); pushPhone(currentAnswer); };
  applyView();
  initPractice();
  window.jmc.onCopilotPartial(onCopilotPartial);
  $('speakBtn').onclick = () => speak(0.9);
  $('slowBtn').onclick = () => speak(0.65);
  $('settings').addEventListener('close', () => { saveSettings(); });
  $('askForm').onsubmit = e => {
    e.preventDefault();
    const q = $('askInput').value.trim();
    if (!q) return;
    askCopilot(q, state.context.slice(-6));
    $('askInput').value = '';
  };
  setStatus('');
  if (cfg.anthropicKey && cfg.autoStart) start(); // escucha sola al abrir: WhatsApp, Meet, Teams, Zoom, películas… todo lo que suene
});

// ── 📷 Ver pantalla ──
const SCREEN_TEXT = '📷 Usar lo que se ve en pantalla';
let screenTimer = null;
async function captureScreenNow() {
  const b = document.getElementById('screenBtn');
  b.textContent = '📷 …';
  const r = await window.jmc.captureScreen();
  if (!r.ok) { b.textContent = SCREEN_TEXT; b.title = 'No pude ver la pantalla: ' + r.error; return; }
  b.classList.add('on');
  let left = 180;
  clearInterval(screenTimer);
  const tick = () => { b.textContent = `📷 Pantalla ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`; if (--left < 0) { clearInterval(screenTimer); b.classList.remove('on'); b.textContent = SCREEN_TEXT; } };
  tick();
  screenTimer = setInterval(tick, 1000);
}
document.getElementById('screenBtn').addEventListener('click', () => {
  const b = document.getElementById('screenBtn');
  if (b.classList.contains('on')) { clearInterval(screenTimer); b.classList.remove('on'); b.textContent = SCREEN_TEXT; window.jmc.clearScreen(); return; }
  captureScreenNow();
});
window.jmc.onScreenHotkey(captureScreenNow);

// ── 💡 IA: las sugerencias de respuesta solo aparecen cuando marcas este botón ──
function applySuggest() {
  const on = !!cfg.aiSuggest;
  document.body.classList.toggle('suggest-on', on);
  const b = document.getElementById('suggestBtn');
  b.classList.toggle('on', on);
  b.textContent = on ? '💡 Sugerencias activas' : '💡 Sugerirme respuestas';
  if (!on && $('copilotBox').dataset.from === 'ia') $('copilotBox').classList.add('hidden');
}
document.getElementById('suggestBtn').addEventListener('click', async () => {
  cfg = await window.jmc.setConfig({ aiSuggest: !cfg.aiSuggest });
  applySuggest();
});
window.addEventListener('load', () => setTimeout(applySuggest, 300));
