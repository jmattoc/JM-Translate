// Historial, resumen de la entrevista, teleprompter en el celular, entrenador de pronunciación y simulacro.
// Usa lo que define app.js: $, cfg, state, showAnswer, setStatus, speakText, askCopilot, copilotRequest.
/* global $, cfg, state, showAnswer, speakText, setSpeaking, setStatus, copilotRequest:writable, finishedRequest:writable */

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
  initSay();
}

// ───────────── «Dilo en español» ─────────────
// Pulsa (o Cmd/Ctrl+Option+L), di en español lo que quieres responder, vuelve a pulsar: sale en inglés para leerlo.

let sayRec = null;
async function toggleSay() {
  if (!sayRec) {
    try { sayRec = await recordMic(); } catch (err) { setStatus('No pude usar el micrófono: ' + err.message, 'error'); return; }
    $('sayBtn').textContent = '⏹ Listo';
    $('sayBtn').classList.add('rec');
    $('copilotBox').classList.remove('hidden');
    $('copilotHint').textContent = '🎤 Te escucho: di en español lo que quieres responder y pulsa «Listo» (o el atajo otra vez).';
    showAnswer({});
    return;
  }
  const rec = sayRec;
  sayRec = null;
  $('sayBtn').textContent = '🇪🇸 Dilo en español';
  $('sayBtn').classList.remove('rec');
  $('copilotHint').textContent = 'Entendiendo lo que dijiste…';
  try {
    const spanish = (await window.jmc.decode(await rec.stop())).trim();
    if (!spanish) { $('copilotHint').textContent = 'No te escuché. Prueba otra vez, más cerca del micrófono.'; return; }
    const id = ++copilotRequest;
    $('copilotHint').textContent = 'Dijiste: «' + spanish + '» · pasando al inglés…';
    const r = await window.jmc.say(id, spanish, state.context.slice(-4));
    if (id !== copilotRequest) return;
    finishedRequest = id;
    $('copilotHint').textContent = `Tu respuesta en inglés · dijiste: «${spanish}»`;
    showAnswer(r);
    recordAnswer('(tú) ' + spanish, { ...r, hint: r.hint || 'lo que quieres decir' });
    window.jmc.log(`DILO [${spanish}] => ${r.en}`);
  } catch (err) {
    $('copilotHint').textContent = 'No se pudo: ' + err.message;
  }
}

// ───────────── frases de emergencia ─────────────

const EMERGENCY = [
  { label: '🔁 Repetir', en: 'Sorry, could you repeat that, please?', pron: 'SO-ri, kud iu ri-PIT dat, plis?', es: 'Perdón, ¿podría repetir eso, por favor?' },
  { label: '🐢 Más lento', en: 'Could you say it a little more slowly, please?', pron: 'kud iu sei it a LI-tel mor SLOU-li, plis?', es: '¿Podría decirlo un poco más despacio, por favor?' },
  { label: '🤔 Pensar', en: 'That is a good question. Let me think for a second.', pron: 'dat is a gud KUES-chon. let mi zink for a SE-kond.', es: 'Es una buena pregunta. Déjeme pensar un segundo.' },
  { label: '❓ ¿Quiere decir…?', en: 'Just to be sure, do you mean…?', pron: 'yost tu bi shur, du iu min…?', es: 'Solo para asegurarme, ¿se refiere a…?' },
  { label: '📶 Conexión', en: 'Sorry, my connection is a bit unstable. Could you repeat the last part?', pron: 'SO-ri, mai ko-NEK-shon is a bit an-STEI-bol. kud iu ri-PIT de last part?', es: 'Perdón, mi conexión está un poco inestable. ¿Podría repetir la última parte?' },
  { label: '🗣 Mi inglés', en: 'My English is improving every day. Thank you for your patience.', pron: 'mai IN-glish is im-PRU-ving E-vri dei. zank iu for ior PEI-shens.', es: 'Mi inglés mejora cada día. Gracias por su paciencia.' },
  { label: '✍ Por escrito', en: 'Could you write it in the chat, please?', pron: 'kud iu rait it in de chat, plis?', es: '¿Podría escribirlo en el chat, por favor?' },
  { label: '👍 Entendido', en: 'Understood. Thank you.', pron: 'an-der-STUD. zank iu.', es: 'Entendido. Gracias.' },
  { label: '🙋 Pregunta', en: 'Yes, I have a question. What does a typical day look like for this role?', pron: 'ies, ai jav a KUES-chon. uat das a TI-pi-kal dei luk laik for dis rol?', es: 'Sí, tengo una pregunta. ¿Cómo es un día típico en este puesto?' },
  { label: '🙏 Cierre', en: 'Thank you for your time. I am very interested in this position.', pron: 'zank iu for ior taim. ai am VE-ri IN-tres-tid in dis po-SI-shon.', es: 'Gracias por su tiempo. Estoy muy interesado en este puesto.' },
];

function renderEmergency() {
  const box = $('emergency');
  box.innerHTML = '';
  EMERGENCY.forEach(x => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = x.label;
    b.title = x.en;
    b.onclick = () => {
      copilotRequest++;
      $('copilotBox').classList.remove('hidden');
      $('copilotHint').textContent = 'Frase rápida';
      const a = { ...x, keys: '', hint: 'frase rápida', q: x.label };
      showAnswer(a);
      setCurrent(a);
    };
    box.append(b);
  });
}

function initSay() {
  $('sayBtn').onclick = toggleSay;
  window.jmc.onSayHotkey(toggleSay);
  // Las frases rápidas («Más lento», «Pensar»…) ya no se muestran: ocupaban espacio y con «Mi voz» las dices tú.
  if ($('emergencyBtn')) $('emergencyBtn').onclick = () => $('emergency').classList.toggle('hidden');
}
