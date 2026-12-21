'use strict';
// 🎧 Entrenar tu inglés: «Escucha y repite» con tu propia voz, «Mi daily» y el medidor semanal
// (cuánto inglés dijiste TÚ y cuánto dijo la herramienta por ti). Modo reunión y aviso de grabación.

const weekKey = () => {
  const d = new Date();
  const day = (d.getDay() + 6) % 7; // lunes = 0
  d.setDate(d.getDate() - day);
  return d.toISOString().slice(0, 10);
};
const countWords = t => String(t || '').split(/\s+/).filter(w => /[a-z]/i.test(w)).length;

let statsTimer = null;
let pendingStats = null;
/** Suma palabras al medidor: who = 'mine' (las dijiste tú) | 'tool' (las dijo «Mi voz»). */
window.trackSpeech = (who, text) => {
  const n = countWords(text);
  if (!n) return;
  const base = pendingStats || (cfg.stats && cfg.stats.week === weekKey() ? { ...cfg.stats } : { week: weekKey(), mine: 0, tool: 0, prevMine: cfg.stats?.mine || 0, prevTool: cfg.stats?.tool || 0 });
  base[who] = (base[who] || 0) + n;
  pendingStats = base;
  clearTimeout(statsTimer);
  statsTimer = setTimeout(async () => { cfg = await window.jmc.setConfig({ stats: pendingStats }); pendingStats = null; }, 1500);
};

function renderStats() {
  const s = pendingStats || (cfg.stats && cfg.stats.week === weekKey() ? cfg.stats : { mine: 0, tool: 0 });
  const total = (s.mine || 0) + (s.tool || 0);
  const pct = total ? Math.round((s.mine || 0) * 100 / total) : 0;
  $('trainStats').textContent = total
    ? `Esta semana: ${s.mine || 0} palabras en inglés dichas por ti y ${s.tool || 0} por «Mi voz» (tú: ${pct} %). La meta es que tu parte suba cada semana.`
    : 'Esta semana aún no hay palabras contadas. Cada frase que repitas aquí suma a tu parte.';
}

// ── recientes: lo que «Mi voz» dijo por ti ──
function rememberPhrase(en) {
  const list = (cfg.phrases || []).filter(p => p !== en);
  list.unshift(en);
  window.jmc.setConfig({ phrases: list.slice(0, 30) }).then(c => { cfg = c; });
}
window.rememberPhrase = rememberPhrase;

function renderRecent() {
  const box = $('shadowRecent');
  box.innerHTML = '';
  for (const p of (cfg.phrases || []).slice(0, 15)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = p.length > 48 ? p.slice(0, 46) + '…' : p;
    b.title = p;
    b.onclick = () => { $('shadowInput').value = p; shadow.en = p; shadow.pron = ''; showTarget(); };
    box.append(b);
  }
}

const shadow = { en: '', pron: '', rec: null };
function showTarget() {
  const box = $('shadowEn');
  box.innerHTML = '';
  if (!shadow.en) return;
  const en = document.createElement('div');
  en.textContent = shadow.en;
  box.append(en);
  if (shadow.pron) { const p = document.createElement('div'); p.className = 'pron'; p.textContent = shadow.pron; box.append(p); }
}

const looksEnglishText = t => /\b(the|is|are|i|we|you|to|and|of|with|my|this|that)\b/i.test(t) && !/[áéíóúñ¿¡]/i.test(t);

async function resolveTarget() {
  const text = $('shadowInput').value.trim();
  if (!text) throw new Error('Escribe una frase o elige una reciente.');
  if (text === shadow.en) return;
  if (looksEnglishText(text)) { shadow.en = text; shadow.pron = ''; }
  else {
    $('shadowResult').textContent = 'Pasando a inglés…';
    const r = await window.jmc.say('shadow-' + Date.now(), text, []);
    shadow.en = (r.en || '').trim();
    shadow.pron = (r.pron || '').trim();
    if (!shadow.en) throw new Error('No pude pasarla a inglés.');
    $('shadowInput').value = shadow.en;
  }
  showTarget();
}

async function playEnglish(text) {
  const buf = await window.jmc.voiceTts(text);
  const a = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' })));
  await a.play(); // salida normal (tus audífonos), nunca el micrófono virtual
  await new Promise(r => { a.onended = r; a.onerror = r; });
}

async function shadowPlay() {
  const out = $('shadowResult');
  try { await resolveTarget(); out.textContent = '🔊 Escucha… luego pulsa «Repetir».'; await playEnglish(shadow.en); out.textContent = 'Ahora pulsa «🎤 Repetir» y dila tú.'; }
  catch (err) { out.textContent = '⚠ ' + err.message; }
}

async function shadowRec() {
  const out = $('shadowResult');
  if (!shadow.rec) {
    try { await resolveTarget(); } catch (err) { out.textContent = '⚠ ' + err.message; return; }
    try { shadow.rec = await recordMic(); } catch (err) { out.textContent = 'No pude usar el micrófono: ' + err.message; return; }
    $('shadowRecBtn').textContent = '⏹ Terminé';
    out.textContent = '🎤 Grabando… di la frase y pulsa «Terminé».';
    return;
  }
  const rec = shadow.rec;
  shadow.rec = null;
  $('shadowRecBtn').textContent = '🎤 Repetir';
  out.textContent = 'Escuchando tu grabación…';
  try {
    const heard = await window.jmc.decode(await rec.stop());
    const cmp = await window.jmc.compareWords(shadow.en, heard);
    out.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'score';
    head.textContent = cmp.score >= 85 ? `¡Bien! Se entendió el ${cmp.score} %` : `Se entendió el ${cmp.score} % · repite las palabras en rojo`;
    const words = document.createElement('div');
    words.append(renderWords(cmp));
    const said = document.createElement('div');
    said.className = 'heard';
    said.textContent = 'Se escuchó: ' + (heard || '(nada)');
    out.append(head, words, said);
    window.trackSpeech('mine', heard);
    renderStats();
    window.jmc.log(`PRACTICA repetir ${cmp.score}%`);
  } catch (err) { out.textContent = 'No se pudo evaluar: ' + err.message; }
}

async function makeDaily() {
  const text = $('dailyInput').value.trim();
  const out = $('dailyOut');
  if (!text) { out.textContent = 'Escribe primero qué hiciste y qué harás.'; return; }
  out.textContent = 'Preparando…';
  try {
    const lines = await window.jmc.daily(text);
    out.innerHTML = '';
    if (!lines.length) { out.textContent = 'No salió nada; prueba con más detalle.'; return; }
    for (const l of lines) {
      const row = document.createElement('div');
      const play = document.createElement('button');
      play.type = 'button';
      play.textContent = '▶';
      play.title = 'Escuchar con tu voz';
      play.onclick = () => playEnglish(l.en).catch(err => { out.prepend('⚠ ' + err.message); });
      const rep = document.createElement('button');
      rep.type = 'button';
      rep.textContent = '🎤';
      rep.title = 'Practicar esta frase';
      rep.onclick = () => { $('shadowInput').value = l.en; shadow.en = l.en; shadow.pron = l.pron; showTarget(); $('shadowInput').scrollIntoView({ behavior: 'smooth' }); };
      const en = document.createElement('span');
      en.textContent = ' ' + l.en;
      const pr = document.createElement('div');
      pr.className = 'pron';
      pr.textContent = l.pron;
      row.append(play, rep, en, pr);
      out.append(row);
    }
  } catch (err) { out.textContent = '⚠ ' + err.message; }
}

// ── 🛡 Modo reunión ──
function applyMeeting() {
  $('meetingBtn').classList.toggle('on', !!cfg.meetingMode);
  $('meetingBtn').title = cfg.meetingMode ? 'Modo reunión activo: no se guarda lo que se dice' : 'Modo reunión: revisa que todo esté listo y no guarda lo que se dice ni graba la conversación';
  $('recBadge').classList.toggle('hidden', !cfg.voiceRecord);
}
window.applyMeeting = applyMeeting;

async function openMeeting() {
  cfg = await window.jmc.setConfig({ meetingMode: true, voiceRecord: false });
  applyMeeting();
  const box = $('meetingChecks');
  box.textContent = 'Revisando…';
  $('meeting').showModal();
  try {
    const checks = await window.jmc.meetingCheck();
    box.innerHTML = '';
    for (const c of checks) { const d = document.createElement('div'); d.textContent = (c.ok ? '✅ ' : '⚠️ ') + c.text; box.append(d); }
    const tip = document.createElement('div');
    tip.className = 'note';
    tip.textContent = 'Consejo: enciende «Mi voz» antes de entrar a la reunión y usa audífonos.';
    box.append(tip);
  } catch (err) { box.textContent = '⚠ ' + err.message; }
}

// ── Consumo (en Ajustes) ──
async function renderUsage() {
  const el = $('usageInfo');
  if (!el) return;
  el.textContent = 'Consultando…';
  try {
    const r = await window.jmc.usage();
    const u = r.usage || {};
    const parts = [`Claude: ${u.requests || 0} pedidos, ${(u.claudeIn || 0).toLocaleString()} tokens de entrada y ${(u.claudeOut || 0).toLocaleString()} de salida`, `voz: ${(u.ttsChars || 0).toLocaleString()} caracteres (este mes, en esta app)`];
    if (r.eleven && !r.eleven.error) parts.push(`ElevenLabs plan ${r.eleven.tier}: ${(r.eleven.used || 0).toLocaleString()} de ${(r.eleven.limit || 0).toLocaleString()} caracteres usados`);
    else if (r.eleven && r.eleven.error) parts.push(`(no pude leer tu plan de ElevenLabs: ${r.eleven.error})`);
    el.textContent = parts.join(' · ');
  } catch (err) { el.textContent = '⚠ ' + err.message; }
}

window.addEventListener('DOMContentLoaded', () => {
  setTimeout(applyMeeting, 300);
  $('meetingBtn').onclick = openMeeting;
  $('meetingCloseBtn').onclick = () => $('meeting').close();
  $('meetingOffBtn').onclick = async () => { cfg = await window.jmc.setConfig({ meetingMode: false }); applyMeeting(); $('meeting').close(); };
  $('trainOpenBtn').onclick = () => { renderStats(); renderRecent(); $('trainer').showModal(); };
  $('trainCloseBtn').onclick = () => $('trainer').close();
  $('shadowPlayBtn').onclick = shadowPlay;
  $('shadowRecBtn').onclick = shadowRec;
  $('dailyBtn').onclick = makeDaily;
  $('settingsBtn').addEventListener('click', () => setTimeout(renderUsage, 50));
  const rec = $('voiceRecord');
  if (rec) rec.addEventListener('change', () => setTimeout(applyMeeting, 300));
});
