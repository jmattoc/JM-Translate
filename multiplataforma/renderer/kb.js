// «🧠 Lo que sé»: notas que le das a la IA (base de conocimiento) y «Responder por mí».
//   Cuando el otro te pregunta algo que está en tus notas: lo muestra en pantalla y, si activaste
//   «Responder por mí» (y «Mi voz» está encendida), lo dice con tu voz. Si no está en tus notas, no dice nada.

/** Hasta cuándo vale una nota: 'today' → fin del día, 'week' → 7 días, 'always' → sin vencimiento. */
function kbUntil(scope, now = new Date()) {
  if (scope === 'today') { const d = new Date(now); d.setHours(23, 59, 59, 999); return d.getTime(); }
  if (scope === 'week') return now.getTime() + 7 * 24 * 3600 * 1000;
  return null;
}
function kbActive(notes, now = Date.now()) { return (notes || []).filter(n => !n.until || n.until > now); }
function kbUntilLabel(n) {
  if (!n.until) return 'siempre';
  const d = new Date(n.until), today = new Date();
  if (d.toDateString() === today.toDateString()) return 'solo hoy';
  return 'hasta el ' + d.toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'short' });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const kb = { busy: false, lastAnswer: '', lastAt: 0 };
  const el = id => document.getElementById(id);

  function kbRender() {
    const notes = kbActive(cfg.kbNotes);
    const ul = el('kbList'); ul.textContent = '';
    if (!notes.length) { const li = document.createElement('li'); li.className = 'note'; li.textContent = 'Todavía no hay nada. Escribe arriba lo que la IA debe saber.'; ul.append(li); }
    notes.slice().reverse().forEach(n => {
      const li = document.createElement('li');
      const t = document.createElement('span'); t.textContent = n.text;
      const w = document.createElement('small'); w.textContent = ' · ' + kbUntilLabel(n);
      const del = document.createElement('button'); del.type = 'button'; del.textContent = '🗑'; del.title = 'Borrar esta nota';
      del.onclick = () => kbSave({ kbNotes: (cfg.kbNotes || []).filter(x => x.id !== n.id) });
      li.append(t, w, del); ul.append(li);
    });
    el('kbSuggest').checked = cfg.kbSuggest !== false;
    el('kbAutoAnswer').checked = !!cfg.kbAutoAnswer;
    const on = !!cfg.kbAutoAnswer;
    el('kbBadge').classList.toggle('hidden', !on);
    el('kbBtn').classList.toggle('on', on);
    el('kbBtn').textContent = '🧠' + (notes.length ? ' ' + notes.length : '');
  }
  async function kbSave(patch) { cfg = await window.jmc.setConfig(patch); kbRender(); }

  function kbAdd() {
    const text = el('kbText').value.trim();
    if (!text) { el('kbText').focus(); return; }
    const notes = kbActive(cfg.kbNotes); // de paso se limpian las vencidas
    notes.push({ id: Date.now().toString(36), text, at: Date.now(), until: kbUntil(el('kbScope').value) });
    el('kbText').value = '';
    kbSave({ kbNotes: notes });
    window.jmc.log('BASE nota agregada (' + el('kbScope').value + ')');
  }

  /** El otro terminó de hablar: ¿tus notas lo responden? */
  window.kbOnQuestion = async (question, context) => {
    const notes = kbActive(cfg.kbNotes);
    if (!notes.length || (!cfg.kbSuggest && !cfg.kbAutoAnswer) || kb.busy) return false;
    if (String(question || '').split(/\s+/).filter(Boolean).length < 3) return false;
    kb.busy = true;
    const askedAt = Date.now();
    try {
      const r = await window.jmc.kbAnswer(question, context);
      window.jmc.log(`BASE [${question}] => ${r.found ? r.answer : '(no está en tus notas)'} (${r.ms} ms${r.why ? ', ' + r.why : ''})`);
      if (!r.found) return false;
      const box = el('copilotBox');
      box.classList.remove('hidden');
      const voiceOn = typeof voice !== 'undefined' && voice.on;
      const willSpeak = cfg.kbAutoAnswer && voiceOn;
      el('copilotHint').textContent = willSpeak ? '🧠🗣 Respondí por ti con lo que sé' : '🧠 Con lo que sé puedes responder' + (cfg.kbAutoAnswer && !voiceOn ? ' (prende «Mi voz» para que responda por ti)' : '');
      showAnswer({ es: r.answer, keys: r.why });
      if (!willSpeak) return true;
      // No contestar encima de nadie: si el otro siguió hablando, o tú estás hablando, no se dice.
      await new Promise(res => setTimeout(res, 700));
      const otherKept = typeof cont !== 'undefined' && cont.otherAt > askedAt + 300;
      const meTalking = voice.playing || (el('voiceInterim') && el('voiceInterim').textContent.trim());
      if (otherKept || meTalking) { window.jmc.log('BASE no respondí: ' + (otherKept ? 'el otro siguió hablando' : 'estabas hablando')); el('copilotHint').textContent = '🧠 Con lo que sé puedes responder (no hablé para no interrumpir)'; return true; }
      if (r.answer === kb.lastAnswer && Date.now() - kb.lastAt < 60000) return true; // no repetir lo mismo
      kb.lastAnswer = r.answer; kb.lastAt = Date.now();
      window.jmc.log('BASE respondí por ti: ' + r.answer);
      if (typeof contOn === 'function' && contOn()) contSend(r.answer); else sendVoice(r.answer);
      return true;
    } catch (err) {
      window.jmc.log('BASE error ' + err.message);
      return false;
    } finally { kb.busy = false; }
  };

  window.addEventListener('DOMContentLoaded', async () => {
    if (!el('kb')) return;
    cfg = Object.keys(cfg || {}).length ? cfg : await window.jmc.getConfig();
    kbRender();
    const open = () => { kbRender(); el('kb').showModal(); el('kbText').focus(); };
    el('kbBtn').onclick = open;
    el('kbBadge').onclick = open;
    el('kbAddBtn').onclick = kbAdd;
    el('kbText').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); kbAdd(); } });
    el('kbSuggest').onchange = () => kbSave({ kbSuggest: el('kbSuggest').checked });
    el('kbAutoAnswer').onchange = () => kbSave({ kbAutoAnswer: el('kbAutoAnswer').checked });
    el('kbCloseBtn').onclick = () => el('kb').close();
    setInterval(() => { if (!el('kb').open) kbRender(); }, 60000); // las notas «solo hoy» se van solas
  });
}

if (typeof module !== 'undefined') module.exports = { kbUntil, kbActive, kbUntilLabel };
