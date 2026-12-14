// Historial, resumen de la entrevista, teleprompter en el celular, entrenador de pronunciación y simulacro.
// Usa lo que define app.js: $, cfg, state, showAnswer, setStatus, speakText, askCopilot, copilotRequest.
/* global $, cfg, showAnswer, speakText, setSpeaking */

const sessionData = { heard: [], answers: [] }; // lo de esta sesión, para el resumen
const answerHistory = [];                             // respuestas sugeridas, la más nueva al final
let currentAnswer = null;                        // la que está en pantalla: { q, keys, en, pron, es, hint }

// ───────────── historial ─────────────

function recordHeard(text) {
  sessionData.heard.push(text);
  if (sessionData.heard.length > 400) sessionData.heard.shift();
}

function recordAnswer(question, r) {
  const item = { q: question, keys: r.keys, en: r.en, pron: r.pron, es: r.es, hint: r.hint, at: new Date() };
  answerHistory.push(item);
  sessionData.answers.push({ q: question, en: r.en });
  setCurrent(item);
}

function setCurrent(a) {
  currentAnswer = a;
  $('trainResult').innerHTML = '';
  pushPhone(a);
}

function renderHistory() {
  const list = $('historyList');
  list.innerHTML = '';
  $('historyCount').textContent = answerHistory.length ? `${answerHistory.length} respuestas en esta sesión` : 'Todavía no hay respuestas en esta sesión.';
  [...answerHistory].reverse().forEach(a => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'prep-item';
    b.textContent = `${a.at.toLocaleTimeString().slice(0, 5)} · ${a.hint || a.q}`;
    b.onclick = () => {
      $('history').close();
      $('copilotBox').classList.remove('hidden');
      $('copilotHint').textContent = 'Historial: ' + a.q;
      showAnswer(a);
      setCurrent(a);
    };
    list.append(b);
  });
}

// ───────────── resumen ─────────────

async function makeSummary() {
  if (!sessionData.heard.length && !sessionData.answers.length) { $('historyCount').textContent = 'No hay nada que resumir todavía.'; return; }
  $('summaryBtn').disabled = true;
  $('summaryText').textContent = 'Preparando el resumen… (≈30 s)';
  try {
    const { md, file } = await window.jmc.summary(sessionData);
    $('summaryText').textContent = md;
    $('summaryFile').textContent = 'Guardado en: ' + file;
    $('summaryFile').onclick = () => window.jmc.showFile(file);
  } catch (err) {
    $('summaryText').textContent = 'No se pudo resumir: ' + err.message;
  }
  $('summaryBtn').disabled = false;
}

// ───────────── teleprompter en el celular ─────────────

function pushPhone(a, partial = false) {
  if (!cfg.phone || !a) return;
  window.jmc.phonePush({ hint: partial ? 'escribiendo…' : (a.hint ? 'Preguntaron: ' + a.hint : ''), keys: a.keys, en: a.en, pron: a.pron, es: a.es, view: cfg.answerView });
}

async function applyPhone() {
  const urls = await window.jmc.phoneApply();
  if (!cfg.phone) { $('phoneInfo').textContent = ''; return; }
  if (urls.error) { $('phoneInfo').textContent = 'No se pudo abrir el teleprompter: ' + urls.error; return; }
  $('phoneInfo').textContent = urls.length
    ? 'En el navegador del celular (misma wifi) abre: ' + urls[0] + (urls.length > 1 ? '   (o ' + urls.slice(1).join(' · ') + ')' : '')
    : 'No encontré tu red wifi. Conéctate a una red y vuelve a guardar.';
}

// ───────────── grabar tu voz ─────────────

async function recordMic() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ctx = new AudioContext({ sampleRate: 16000 });
  await ctx.audioWorklet.addModule('pcm-worklet.js');
  const node = new AudioWorkletNode(ctx, 'pcm-worklet');
  ctx.createMediaStreamSource(stream).connect(node);
  const chunks = [];
  node.port.onmessage = e => chunks.push(new Int16Array(e.data));
  setSpeaking(true); // mientras hablas tú, no se toma como si fuera el entrevistador
  return {
    async stop() {
      stream.getTracks().forEach(t => t.stop());
      await ctx.close();
      setSpeaking(false);
      const n = chunks.reduce((s, c) => s + c.length, 0);
      const all = new Int16Array(n);
      let o = 0;
      for (const c of chunks) { all.set(c, o); o += c.length; }
      return all.buffer;
    },
  };
}

function renderWords(compare) {
  const frag = document.createDocumentFragment();
  compare.words.forEach(({ w, ok }) => {
    const s = document.createElement('span');
    s.className = ok ? 'w-ok' : 'w-miss';
    s.textContent = w + ' ';
    frag.append(s);
  });
  return frag;
}

// ───────────── entrenador de pronunciación (sobre la respuesta en pantalla) ─────────────

let trainRec = null;
async function toggleTrain() {
  const out = $('trainResult');
  if (!trainRec) {
    if (!currentAnswer || !currentAnswer.en) { out.textContent = 'Primero muestra una respuesta (pregunta, práctica o historial).'; return; }
    try { trainRec = await recordMic(); } catch (err) { out.textContent = 'No pude usar el micrófono: ' + err.message; return; }
    $('trainBtn').textContent = '⏹ Terminé';
    out.textContent = '🎤 Grabando… lee la respuesta en voz alta y pulsa «Terminé».';
    return;
  }
  const rec = trainRec;
  trainRec = null;
  $('trainBtn').textContent = '🎤 Practicar';
  out.textContent = 'Escuchando tu grabación…';
  try {
    const heard = await window.jmc.decode(await rec.stop());
    const cmp = await window.jmc.compareWords(currentAnswer.en, heard);
    out.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'score';
    head.textContent = `Se entendió el ${cmp.score} % · en rojo, las palabras para repetir`;
    const words = document.createElement('div');
    words.append(renderWords(cmp));
    const said = document.createElement('div');
    said.className = 'heard';
    said.textContent = 'Se escuchó: ' + (heard || '(nada)');
    out.append(head, words, said);
    window.jmc.log(`PRACTICA ${cmp.score}% [${currentAnswer.en}] oido=[${heard}]`);
  } catch (err) {
    out.textContent = 'No se pudo evaluar: ' + err.message;
  }
}

// ───────────── simulacro de entrevista ─────────────

const mock = { i: 0, list: [], rec: null };

function mockShow() {
  const x = mock.list[mock.i];
  $('mockProgress').textContent = `Pregunta ${mock.i + 1} de ${mock.list.length}`;
  $('mockQ').textContent = x.q;
  $('mockQes').textContent = x.qes || '';
  $('mockResult').innerHTML = '';
  $('mockRecBtn').textContent = '🎤 Responder';
  speakText(x.q, 0.9);
}

function openMock() {
  mock.list = (cfg.prep || []).slice();
  if (!mock.list.length) { $('prepCount').textContent = 'Primero pulsa «Preparar 30 preguntas para esta oferta».'; return; }
  mock.i = 0;
  $('prep').close();
  $('mock').showModal();
  mockShow();
}

async function mockToggleRec() {
  const out = $('mockResult');
  if (!mock.rec) {
    try { mock.rec = await recordMic(); } catch (err) { out.textContent = 'No pude usar el micrófono: ' + err.message; return; }
    $('mockRecBtn').textContent = '⏹ Terminé';
    out.textContent = '🎤 Te escucho… responde en inglés y pulsa «Terminé».';
    return;
  }
  const rec = mock.rec;
  mock.rec = null;
  $('mockRecBtn').textContent = '🎤 Responder otra vez';
  out.textContent = 'Evaluando tu respuesta…';
  const x = mock.list[mock.i];
  try {
    const heard = await window.jmc.decode(await rec.stop());
    const fb = await window.jmc.feedback(x.q, x.en, heard);
    out.innerHTML = '';
    const add = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; out.append(d); };
    add('score', `Puntaje: ${fb.score} / 100`);
    add('heard', 'Se escuchó: ' + (heard || '(nada)'));
    add('es', fb.es);
    if (fb.better) add('better', '✅ Mejor: ' + fb.better);
    add('model', '💡 Respuesta modelo: ' + x.en);
    window.jmc.log(`SIMULACRO ${fb.score} [${x.q}] oido=[${heard}]`);
  } catch (err) {
    out.textContent = 'No se pudo evaluar: ' + err.message;
  }
}

function initPractice() {
  $('historyOpenBtn').onclick = () => { renderHistory(); $('summaryText').textContent = ''; $('summaryFile').textContent = ''; $('history').showModal(); };
  $('historyCloseBtn').onclick = () => $('history').close();
  $('summaryBtn').onclick = makeSummary;
  $('trainBtn').onclick = toggleTrain;
  $('mockBtn').onclick = openMock;
  $('mockRecBtn').onclick = mockToggleRec;
  $('mockRepeatBtn').onclick = () => speakText(mock.list[mock.i].q, 0.75);
  $('mockNextBtn').onclick = () => { if (mock.i < mock.list.length - 1) { mock.i++; mockShow(); } };
  $('mockCloseBtn').onclick = () => { if (mock.rec) { mock.rec.stop(); mock.rec = null; } speechSynthesis.cancel(); $('mock').close(); };
  applyPhone();
}
