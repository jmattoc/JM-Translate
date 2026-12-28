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
/** Notas que valen ahora: las del cliente activo + las de «General» (mismo orden que usa el proceso principal). */
function kbVisible(notes, ctx = 'general', now = Date.now()) { return kbActive(notes, now).filter(n => [ctx || 'general', 'general'].includes(n.ctx || 'general')); }
/** Id de cliente por nombre (igual que en los archivos): «Cálidda» → «calidda». */
function kbCtxId(name) {
  const id = String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return id || 'general';
}
/** Busca un contexto por nombre, sin importar mayúsculas ni tildes («calidda» = «Cálidda»). */
function kbFindCtx(contexts, name) {
  const norm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const k = norm(name);
  return (contexts || []).find(c => norm(c.name) === k) || (k.length >= 3 ? (contexts || []).find(c => norm(c.name).includes(k) || k.includes(norm(c.name))) : null) || null;
}
function kbUntilLabel(n) {
  if (!n.until) return 'siempre';
  const d = new Date(n.until), today = new Date();
  if (d.toDateString() === today.toDateString()) return 'solo hoy';
  return 'hasta el ' + d.toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'short' });
}

/**
 * «Oye Jarvis …»: separa lo que va antes (se traduce normal) de la orden para Jarvis (no se traduce).
 * El reconocedor puede escribir «Jarvis», «Yarvis», «Jarbis», «Oye J.M.», «oye jota eme».
 */
const KB_WAKE = /(?:^|[\s,.¡!¿?])(?:(?:oye|hey|ok|okay|hola)[\s,]+)?(?:[jy][aá]r[bv][ií]s|jarvi)\b[\s,.:;!¡]*|(?:^|[\s,.])(?:oye|hey)[\s,]+(?:j\.?\s?m\.?|jota\s?eme|jotaeme)\b[\s,.:;!¡]*/i;
function kbSplitWake(text) {
  const t = String(text || '');
  const m = KB_WAKE.exec(t);
  if (!m) return null;
  return { before: t.slice(0, m.index).trim(), command: t.slice(m.index + m[0].length).trim() };
}

/**
 * ¿Te nombraron? Sin nombre configurado, cualquier pregunta cuenta. El reconocedor escribe «Javier», «Xavier», «Havier»…:
 * se compara sin tildes y tratando j/x/h iniciales como iguales. Vale tu nombre o tu apellido.
 */
function kbNamed(text, myName) {
  const norm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).map(w => w.replace(/^[xh](?=[aeiou])/, 'j'));
  const names = norm(myName).filter(w => w.length >= 3);
  if (!names.length) return true;
  const said = new Set(norm(text));
  return names.some(n => said.has(n));
}
/** Aplica lo confirmado: si una nota nueva actualiza otra, la vieja se va. ids: cuáles confirmar. */
function kbConfirm(notes, ids) {
  const ok = new Set(ids), gone = new Set(notes.filter(n => ok.has(n.id) && n.replaces).map(n => n.replaces));
  return notes.filter(n => !gone.has(n.id)).map(n => { if (!ok.has(n.id)) return n; const { replaces, ...rest } = n; void replaces; return { ...rest, confirmed: true }; });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const kb = { busy: false, lastAnswer: '', lastAt: 0, cmd: null, heard: [], learnedUpTo: 0, ctxFrom: 0, learning: false };
  const el = id => document.getElementById(id);

  const ctxId = () => cfg.kbCtx || 'general';
  const ctxList = () => (cfg.kbContexts && cfg.kbContexts.length ? cfg.kbContexts : [{ id: 'general', name: 'General' }]);
  const ctxName = () => (ctxList().find(c => c.id === ctxId()) || { name: 'General' }).name;
  function kbRender() {
    const notes = kbVisible(cfg.kbNotes, ctxId());
    const sel = el('kbCtx'); sel.textContent = '';
    ctxList().forEach(c => { const o = document.createElement('option'); o.value = c.id; o.textContent = c.name; sel.append(o); });
    const nw = document.createElement('option'); nw.value = '__new'; nw.textContent = '＋ Nuevo cliente…'; sel.append(nw);
    sel.value = ctxId();
    el('kbCtxDel').classList.toggle('hidden', ctxId() === 'general');
    const ul = el('kbList'); ul.textContent = '';
    if (!notes.length) { const li = document.createElement('li'); li.className = 'note'; li.textContent = 'Todavía no hay nada. Escribe arriba lo que la IA debe saber.'; ul.append(li); }
    notes.slice().reverse().forEach(n => {
      const li = document.createElement('li');
      const t = document.createElement('span'); t.textContent = n.text;
      const w = document.createElement('small'); w.textContent = ' · ' + kbUntilLabel(n) + ((n.ctx || 'general') === 'general' && ctxId() !== 'general' ? ' · general' : '');
      const del = document.createElement('button'); del.type = 'button'; del.textContent = '🗑'; del.title = 'Borrar esta nota';
      del.onclick = () => kbSave({ kbNotes: (cfg.kbNotes || []).filter(x => x.id !== n.id) });
      if (n.source === 'voice') t.textContent = '🎙 ' + n.text;
      if (n.source === 'meeting' && !n.confirmed) {
        li.classList.add('kb-learned');
        const old = n.replaces && (cfg.kbNotes || []).find(x => x.id === n.replaces);
        t.textContent = '🎧 ' + n.text + (old ? ` (reemplaza: «${old.text}»)` : '');
        t.title = 'Aprendido de una conversación. Confírmalo para que «Responder por mí» también lo use.';
        const ok = document.createElement('button'); ok.type = 'button'; ok.textContent = '✓'; ok.title = 'Está bien: confirmar';
        ok.onclick = () => kbSave({ kbNotes: kbConfirm(cfg.kbNotes || [], [n.id]) });
        li.append(t, w, ok, del);
      } else li.append(t, w, del);
      ul.append(li);
    });
    el('kbSuggest').checked = cfg.kbSuggest !== false;
    el('kbAutoAnswer').checked = !!cfg.kbAutoAnswer;
    el('kbLearn').checked = !!cfg.kbLearn;
    el('kbWeb').checked = cfg.kbWeb !== false;
    const pending = notes.filter(n => n.source === 'meeting' && !n.confirmed).length;
    el('kbPending').textContent = pending ? `🎧 ${pending} aprendido${pending > 1 ? 's' : ''} por revisar: toca ✓ si está bien o 🗑 si no.` : '';
    el('kbPendingRow').classList.toggle('hidden', !pending);
    el('kbNameRow').classList.toggle('hidden', !cfg.kbAutoAnswer);
    if (document.activeElement !== el('kbMyName')) el('kbMyName').value = cfg.kbMyName || '';
    const on = !!cfg.kbAutoAnswer;
    el('kbBadge').classList.toggle('hidden', !on);
    el('kbBtn').classList.toggle('on', on);
    el('kbBtn').textContent = '🧠 ' + (ctxId() === 'general' ? 'Lo que sé' : ctxName()) + (pending ? ` · ${pending} por revisar` : notes.length ? ` (${notes.length})` : '');
    el('kbBtn').title = `🧠 Lo que sé · contexto: ${ctxName()} (${notes.length} nota${notes.length === 1 ? '' : 's'}). Toca para ver, agregar o cambiar de cliente`;
  }
  const kbId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  async function kbSave(patch) {
    try { cfg = await window.jmc.setConfig(patch); }
    catch (err) { el('kbFolderInfo').textContent = '⚠ ' + err.message; window.jmc.log('BASE error al guardar ' + err.message); }
    kbRender();
  }
  async function kbFolderRender() {
    try {
      const f = await window.jmc.kbFolder();
      el('kbFolderPath').textContent = f.dir;
      el('kbFolderPath').title = f.dir;
      el('kbFolderInfo').textContent = f.isDefault ? 'Para tenerlas en todas tus computadoras, elige una carpeta dentro de Google Drive, OneDrive o Dropbox.' : '';
    } catch { /* */ }
  }

  function kbAdd() {
    const text = el('kbText').value.trim();
    if (!text) { el('kbText').focus(); return; }
    const notes = kbActive(cfg.kbNotes); // de paso se limpian las vencidas
    const list = kbParseList(text);
    if (list) { // pegaste una lista: cada línea es una nota; si empieza con «# Nombre», va a ese grupo
      const contexts = [...(cfg.kbContexts || [])], id = list.name ? kbCtxId(list.name) : ctxId();
      if (list.name && !contexts.some(c => c.id === id)) contexts.push({ id, name: list.name });
      const have = new Set(notes.filter(n => (n.ctx || 'general') === id).map(n => n.text.trim()));
      const fresh = list.lines.filter(t => !have.has(t));
      for (const t of fresh) notes.push({ id: kbId(), text: t, at: Date.now(), until: null, source: 'typed', ctx: id });
      el('kbText').value = '';
      kbSave({ kbContexts: contexts, kbNotes: notes });
      el('kbPending').textContent = '';
      window.jmc.log(`BASE lista agregada (${fresh.length} notas en ${list.name || id})`);
      return;
    }
    notes.push({ id: kbId(), text, at: Date.now(), until: kbUntil(el('kbScope').value), source: 'typed', ctx: ctxId() });
    el('kbText').value = '';
    kbSave({ kbNotes: notes });
    window.jmc.log('BASE nota agregada (' + el('kbScope').value + ')');
  }

  /** El otro terminó de hablar: ¿tus notas lo responden? */
  window.kbOnQuestion = async (question, context) => {
    const notes = kbVisible(cfg.kbNotes, ctxId());
    if (!notes.length || (!cfg.kbSuggest && !cfg.kbAutoAnswer) || kb.busy) return false;
    const named = kbNamed(question, cfg.kbMyName);
    if (String(question || '').split(/\s+/).filter(Boolean).length < 3) return false;
    kb.busy = true;
    const askedAt = Date.now();
    try {
      const speakMode = cfg.kbAutoAnswer && named && !voice.muted && typeof voice !== 'undefined' && voice.on;
      // Para hablar con tu voz solo usa lo que tú escribiste o confirmaste; para mostrar en pantalla, todo.
      let r = await window.jmc.kbAnswer(question, context, speakMode);
      let strictHit = speakMode && r.found;
      if (!r.found && speakMode && cfg.kbSuggest !== false && notes.some(n => n.source === 'meeting' && !n.confirmed)) { r = await window.jmc.kbAnswer(question, context, false); strictHit = false; }
      window.jmc.log(`BASE [${question}] => ${r.found ? r.answer : '(no está en tus notas)'} (${r.ms} ms${r.why ? ', ' + r.why : ''})`);
      if (!r.found) return false;
      const box = el('copilotBox');
      box.dataset.from = 'kb';
      box.classList.remove('hidden');
      const voiceOn = typeof voice !== 'undefined' && voice.on;
      const willSpeak = cfg.kbAutoAnswer && voiceOn && strictHit;
      el('copilotHint').textContent = willSpeak ? '🧠🗣 Respondí por ti con lo que sé' : '🧠 Con lo que sé puedes responder' + (cfg.kbAutoAnswer && !voiceOn ? ' (prende «Mi voz» para que responda por ti)' : '');
      showAnswer({ es: r.answer, keys: r.why });
      if (!willSpeak) return true;
      // No contestar encima de nadie: si el otro siguió hablando, o tú estás hablando, no se dice.
      await new Promise(res => setTimeout(res, 700));
      const otherKept = typeof cont !== 'undefined' && cont.otherAt > askedAt + 300;
      const meTalking = voice.playing || (el('voiceInterim') && el('voiceInterim').textContent.trim());
      if (otherKept || meTalking) { window.jmc.log('BASE no respondí: ' + (otherKept ? 'el otro siguió hablando' : 'estabas hablando')); el('copilotHint').textContent = '🧠 Con lo que sé puedes responder (no hablé para no interrumpir)'; return true; }
      if (voice.muted || !cfg.kbAutoAnswer) return true; // lo callaste mientras pensaba
      if (r.answer === kb.lastAnswer && Date.now() - kb.lastAt < 60000) return true; // no repetir lo mismo
      kb.lastAnswer = r.answer; kb.lastAt = Date.now();
      window.jmc.log('BASE respondí por ti: ' + r.answer);
      box.classList.add('hidden'); // la respuesta ya se ve en la conversación
      // Si te preguntaron en español, se responde en español; si no, sale en inglés como siempre.
      if (typeof contOn === 'function' && contOn()) contSend(r.answer, isSpanishText(question) ? 'es' : 'en'); else sendVoice(r.answer);
      return true;
    } catch (err) {
      window.jmc.log('BASE error ' + err.message);
      return false;
    } finally { kb.busy = false; }
  };

  // ── Jarvis por voz ──
  function kbShow(hint, text) {
    el('copilotBox').dataset.from = 'kb';
    el('copilotBox').classList.remove('hidden');
    el('copilotHint').textContent = hint;
    showAnswer({ es: text || '' });
  }
  /** Lo que acabas de decir: si empieza (o sigue) una orden para Jarvis, se la queda y devuelve solo lo que sí se traduce. */
  window.kbSplit = text => !!kb.cmd || !!kbSplitWake(text); // ¿es una orden para Jarvis? (no se adelanta su voz)
  window.kbIntercept = text => {
    if (kb.cmd && Date.now() - kb.cmd.last < 1800) { // sigues dictando la orden
      kb.cmd.parts.push(text); kb.cmd.last = Date.now();
      clearTimeout(kb.cmd.timer); kb.cmd.timer = setTimeout(kbRunCommand, 1600);
      return '';
    }
    const w = kbSplitWake(text);
    if (!w) return text;
    kb.cmd = { parts: w.command ? [w.command] : [], last: Date.now(), timer: null };
    kb.cmd.timer = setTimeout(kbRunCommand, w.command ? 1600 : 3000);
    kbShow('🧠 Jarvis te escucha… (esto no se traduce)', w.command);
    window.jmc.log('JARVIS escuchando');
    return w.before;
  };
  async function kbRunCommand() {
    const c = kb.cmd; kb.cmd = null;
    const command = c ? c.parts.join(' ').trim() : '';
    if (!command) { kbShow('🧠 Jarvis: no te escuché la orden', ''); return; }
    window.jmc.log('JARVIS orden: ' + command);
    kbShow('🧠 Jarvis pensando…', command);
    try {
      const notes = kbVisible(cfg.kbNotes, ctxId());
      const r = await window.jmc.kbCommand(command);
      if (r.action === 'add' && r.note) {
        const scope = ['today', 'week', 'always'].includes(r.scope) ? r.scope : 'always';
        await kbSave({ kbNotes: [...kbActive(cfg.kbNotes), { id: kbId(), text: r.note, at: Date.now(), until: kbUntil(scope), source: 'voice', ctx: ctxId() }] });
        kbShow('🧠 Anotado en ' + ctxName() + ' (' + { today: 'solo hoy', week: 'esta semana', always: 'siempre' }[scope] + ')', r.note);
        if (typeof playDoneTone === 'function') playDoneTone();
        window.jmc.log('JARVIS anotó: ' + r.note);
      } else if (r.action === 'remove' && notes[r.index]) {
        const gone = notes[r.index];
        await kbSave({ kbNotes: (cfg.kbNotes || []).filter(x => x.id !== gone.id) });
        kbShow('🧠 Borrado', gone.text);
        window.jmc.log('JARVIS borró: ' + gone.text);
      } else if (r.action === 'context' && r.name) {
        let c = kbFindCtx(ctxList(), r.name);
        if (!c) { const nm = String(r.name).trim().replace(/^./, x => x.toUpperCase()); c = { id: kbCtxId(nm), name: nm }; await kbSave({ kbContexts: [...ctxList(), c] }); }
        kbCloseCtx();
        await kbSave({ kbCtx: c.id });
        kbShow('🧠 Ahora estás en: ' + c.name, `${kbVisible(cfg.kbNotes, c.id).length} notas de ${c.name} y General`);
        if (typeof playDoneTone === 'function') playDoneTone();
        window.jmc.log('JARVIS contexto: ' + c.name);
      } else if (r.action === 'ask' || r.action === 'none') {
        const q = r.question || command;
        kbShow(cfg.kbWeb !== false ? '🧠 Jarvis buscando…' : '🧠 Jarvis pensando…', q);
        const a = await window.jmc.kbAsk(q, (typeof state !== 'undefined' ? state.context.slice(-6) : []));
        kbShow('🧠 Jarvis' + (a.web ? ' · 🌐 buscó en internet' : '') + ` · ${(a.ms / 1000).toFixed(1)} s`, a.answer + (a.sources && a.sources.length ? '\n' + a.sources.join('\n') : ''));
        window.jmc.log(`JARVIS respondió (${a.ms} ms${a.web ? ', internet' : ''}): ${a.answer}`);
        if (window.sayEs && a.answer) window.sayEs(a.answer, true); // solo en tus audífonos, nunca a la reunión
      }
    } catch (err) {
      kbShow('🧠 Jarvis no pudo: ' + err.message, command);
      window.jmc.log('JARVIS error ' + err.message);
    }
  }

  // ── Aprender de tus conversaciones ──
  window.kbHear = (who, text) => {
    if (!text || !String(text).trim()) return;
    kb.heard.push({ who, text: String(text).trim(), t: Date.now() });
    if (kb.heard.length > 120) { const cut = kb.heard.length - 120; kb.heard.splice(0, cut); kb.learnedUpTo = Math.max(0, kb.learnedUpTo - cut); kb.ctxFrom = Math.max(0, kb.ctxFrom - cut); }
  };
  async function kbLearnTick(force) {
    if (!cfg.kbLearn || cfg.meetingMode || kb.learning) return;
    const fresh = kb.heard.length - kb.learnedUpTo;
    const idle = kb.heard.length && Date.now() - kb.heard[kb.heard.length - 1].t > 90000; // la charla se calmó
    if (fresh < (force ? 2 : idle ? 3 : 12)) return;
    kb.learning = true;
    const upTo = kb.heard.length;
    const lines = kb.heard.slice(Math.max(kb.ctxFrom, kb.learnedUpTo - 6), upTo); // un poco de contexto de antes
    try {
      // Se guarda en el cliente que estaba activo al empezar a resumir, aunque cambies de cliente mientras tanto.
      const ctx = ctxId(), sent = kbVisible(cfg.kbNotes, ctx).map(n => n.id);
      const facts = await window.jmc.kbLearn(lines);
      kb.learnedUpTo = Math.max(kb.learnedUpTo, upTo);
      if (facts && facts.length) {
        const notes = kbActive(cfg.kbNotes);
        const known = new Set(notes.map(n => n.text.toLowerCase()));
        const add = facts.filter(f => !known.has(f.text.toLowerCase())).map(f => ({ id: kbId(), text: f.text.trim(), at: Date.now(), until: kbUntil(['today', 'week', 'always'].includes(f.scope) ? f.scope : 'week'), source: 'meeting', confirmed: false, ctx, ...(Number.isInteger(f.replaces) && sent[f.replaces] ? { replaces: sent[f.replaces] } : {}) }));
        if (add.length) { await kbSave({ kbNotes: [...notes, ...add] }); window.jmc.log('JARVIS aprendió: ' + add.map(a => a.text).join(' | ')); }
      }
    } catch (err) { window.jmc.log('JARVIS aprender error ' + err.message); }
    finally { kb.learning = false; }
  }
  setInterval(() => kbLearnTick(false), 30000);
  window.kbLearnNow = () => kbLearnTick(true);
  /** Cambio de cliente: lo hablado hasta aquí se resume para el cliente anterior y no se mezcla con el nuevo. */
  function kbCloseCtx() { kbLearnTick(true); kb.learnedUpTo = kb.ctxFrom = kb.heard.length; }

  window.addEventListener('DOMContentLoaded', async () => {
    if (!el('kb')) return;
    cfg = Object.keys(cfg || {}).length ? cfg : await window.jmc.getConfig();
    kbRender();
    const open = () => { kbRender(); kbFolderRender(); el('kb').showModal(); el('kbText').focus(); };
    el('kbBtn').onclick = open;
    // Un toque apaga «Responder por mí» y corta lo que esté diciendo.
    el('kbBadge').onclick = () => { kbSave({ kbAutoAnswer: false }); if (voice.on) hushVoice(); };
    el('kbAddBtn').onclick = kbAdd;
    el('kbText').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); kbAdd(); } });
    el('kbSuggest').onchange = () => kbSave({ kbSuggest: el('kbSuggest').checked });
    el('kbAutoAnswer').onchange = () => kbSave({ kbAutoAnswer: el('kbAutoAnswer').checked });
    el('kbLearn').onchange = () => kbSave({ kbLearn: el('kbLearn').checked });
    el('kbCtx').onchange = () => {
      if (el('kbCtx').value === '__new') { el('kbNewCtx').classList.remove('hidden'); el('kbNewName').value = ''; el('kbNewName').focus(); el('kbCtx').value = ctxId(); return; }
      const to = el('kbCtx').value;
      kbCloseCtx();
      kbSave({ kbCtx: to });
    };
    const createCtx = () => {
      const name = el('kbNewName').value.trim();
      if (!name) return el('kbNewName').focus();
      const found = kbFindCtx(ctxList(), name);
      const c = found || { id: kbCtxId(name), name };
      el('kbNewCtx').classList.add('hidden');
      kbCloseCtx();
      kbSave(found ? { kbCtx: c.id } : { kbContexts: [...ctxList(), c], kbCtx: c.id });
    };
    el('kbNewBtn').onclick = createCtx;
    el('kbNewName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); createCtx(); } if (e.key === 'Escape') el('kbNewCtx').classList.add('hidden'); });
    el('kbCtxDel').onclick = () => {
      const id = ctxId(), n = (cfg.kbNotes || []).filter(x => x.ctx === id).length;
      if (!window.confirm(`¿Borrar el cliente «${ctxName()}»${n ? ` y sus ${n} notas` : ''}?`)) return;
      kbSave({ kbContexts: ctxList().filter(c => c.id !== id), kbNotes: (cfg.kbNotes || []).filter(x => x.ctx !== id), kbCtx: 'general' });
    };
    el('kbMyName').onchange = () => kbSave({ kbMyName: el('kbMyName').value.trim() });
    el('kbOkAll').onclick = () => kbSave({ kbNotes: kbConfirm(cfg.kbNotes || [], kbVisible(cfg.kbNotes, ctxId()).filter(n => n.source === 'meeting' && !n.confirmed).map(n => n.id)) });
    el('kbWeb').onchange = () => kbSave({ kbWeb: el('kbWeb').checked });
    el('kbCloseBtn').onclick = () => el('kb').close();
    el('kbFolderBtn').onclick = async () => {
      const r = await window.jmc.kbChooseFolder();
      if (r && r.changed) { cfg = { ...cfg, kbNotes: r.kbNotes, kbContexts: r.kbContexts, kbCtx: r.kbCtx }; kbRender(); }
      kbFolderRender();
    };
    el('kbOpenBtn').onclick = () => window.jmc.kbOpenFolder();
    // Cambió por fuera (otra computadora vía Drive/OneDrive, o editaste el archivo): se actualiza solo.
    window.jmc.onKbChanged(d => { cfg = { ...cfg, ...d }; kbRender(); });
    kbFolderRender();
    setInterval(() => { if (!el('kb').open) kbRender(); }, 60000); // las notas «solo hoy» se van solas
  });
}

/** Una lista pegada («# Personal» y líneas «- …») → { name, lines }, o null si es una nota suelta. */
function kbParseList(text) {
  const rows = String(text || '').split(/\r?\n/).map(r => r.trim()).filter(Boolean);
  const name = /^#\s+/.test(rows[0] || '') ? rows[0].replace(/^#\s+/, '').trim() : '';
  const lines = rows.filter(r => /^[-*•]\s+/.test(r)).map(r => r.replace(/^[-*•]\s+/, '').trim()).filter(Boolean);
  return lines.length >= 2 ? { name, lines } : null;
}

if (typeof module !== 'undefined') module.exports = { kbParseList, kbCtxId, kbUntil, kbActive, kbVisible, kbFindCtx, kbUntilLabel, kbSplitWake, kbNamed, kbConfirm };
