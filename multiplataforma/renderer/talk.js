// «Conversar con mi asistente»: tú hablas, él contesta con tu voz. Turnos naturales: contesta apenas terminas, y si lo interrumpes se calla.
/* global PcmPlayer, classifyInterruption, speechStyle, ownStyle, openEnd, physicalMicId, usingHeadphones, echoWords, sameRun, friendly */
window.addEventListener('DOMContentLoaded', () => {
  const T = { on: false, id: 0, state: 'off', you: '', cue: [], reply: null, player: null, base: null, timer: null };
  const el = id => document.getElementById(id), norm = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
  const LABEL = { off: 'Pulsa Empezar y háblale normal.', prep: 'Preparando…', listen: '👂 Te escucho', think: '💭 …', speak: '🗣 Hablando (puedes interrumpirlo)' };
  const setState = s => { T.state = s; el('talkState').textContent = LABEL[s] || s; el('talk').dataset.state = s; };
  const bubble = (who, text) => { const d = document.createElement('div'); d.className = 'talk-msg ' + who; d.textContent = text; el('talkLines').append(d); el('talkLines').scrollTop = 1e9; return d; };

  async function start() {
    if (T.on || T.starting) return; T.starting = true;
    el('talkGo').disabled = true; setState('prep'); el('talkLines').textContent = '';
    try {
      if (voice.on) { await stopVoice(); }
      const mic = await physicalMicId();
      T.stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const r = await window.jmc.agentStart(); if (!r.ok) throw new Error(r.error);
      T.player = new PcmPlayer(['']); await T.player.start(); T.player.lead = 0.08;
      T.ctx = new AudioContext({ sampleRate: 16000 }); await T.ctx.audioWorklet.addModule('pcm-worklet.js');
      const node = new AudioWorkletNode(T.ctx, 'pcm-worklet'); node.port.onmessage = e => { if (T.on) window.jmc.agentAudio(e.data); };
      T.ctx.createMediaStreamSource(T.stream).connect(node);
      T.on = true; T.you = ''; T.cue = []; T.base = null; T.tick = setInterval(tick, 80);
      el('talkGo').textContent = '⏹ Terminar';
      ask('(Acaban de empezar a conversar. Saluda corto y con ganas.)', '', true);
    } catch (err) { el('talkState').textContent = '⚠ ' + friendly(err); await stop(true); }
    finally { T.starting = false; el('talkGo').disabled = false; }
  }
  async function stop(keepMsg) {
    T.on = false; clearInterval(T.tick); clearTimeout(T.timer); T.id++; T.reply = null;
    window.jmc.agentStop();
    if (T.stream) T.stream.getTracks().forEach(t => t.stop()); T.stream = null;
    if (T.ctx) T.ctx.close().catch(() => {}); T.ctx = null;
    if (T.player) T.player.close(); T.player = null;
    el('talkGo').textContent = '▶ Empezar'; if (!keepMsg) setState('off');
  }

  /** Pide la respuesta. Hasta que se confirma que terminaste de hablar, el audio se guarda sin sonar. */
  function ask(text, cue, go) {
    const R = T.reply = { id: ++T.id, user: text, key: norm(text), go: !!go, held: [], text: '', bytes: 0, startAt: 0, ended: false, hidden: text.startsWith('(Acaban') };
    if (go) commit(R);
    window.jmc.agentSay(R.id, text, cue).then(r => { if (T.reply !== R || !r) return; if (r.error) { bubble('sys', '⚠ ' + friendly(r.error)); T.reply = null; setState('listen'); } else if (r.raw) R.raw = r.raw; }).catch(() => {});
  }
  function commit(R) {
    R.go = true; if (!R.hidden && !R.shown) { R.shown = bubble('you', R.user); }
    if (T.state !== 'speak') setState('think');
    R.held.splice(0).forEach(u => play(R, u));
  }
  function play(R, u) {
    if (!T.player) return;
    if (!R.startAt) { R.startAt = performance.now(); setState('speak'); R.line = bubble('him', R.text || '…'); T.player.fresh = true; }
    T.player.push(u); R.bytes += u.length;
  }
  function forget() { if (T.reply) { window.jmc.agentCancel(); T.id++; T.reply = null; } }
  /** Se acabó de decir, o lo interrumpiste: queda en la memoria solo lo que se alcanzó a oír. */
  function finish(cut) {
    const R = T.reply; if (!R) return; T.reply = null; clearTimeout(T.timer);
    let heard = R.raw || R.text;
    if (cut) {
      const total = R.bytes / 48000, f = total ? Math.min(1, (performance.now() - R.startAt) / 1000 / total) : 0, w = heard.split(/\s+/);
      heard = w.slice(0, Math.max(1, Math.round(w.length * f))).join(' ') + '—'; T.player.fadeStop(120); window.jmc.agentCancel(); T.id++;
      if (R.line) R.line.textContent = heard.replace(/\[[^\]]*\]\s*/g, '');
    }
    window.jmc.agentRemember(R.user, heard); T.you = ''; setState('listen');
  }
  function tick() {
    const R = T.reply;
    if (R && R.startAt && R.ended && T.player.backlog() < 0.05) finish(false);
  }

  window.jmc.onAgent((type, d) => {
    if (type === 'agent:stt') return hear(d);
    const R = T.reply; if (!R || d.id !== R.id) return;
    if (type === 'agent:audio') { const u = new Uint8Array(d.buf); if (R.go) play(R, u); else R.held.push(u); }
    else if (type === 'agent:text') { R.text = d.text; if (R.line) R.line.textContent = d.text; el('talkLines').scrollTop = 1e9; }
    else if (type === 'agent:plain') { if (!T.warned) { T.warned = true; bubble('sys', 'La voz expresiva no respondió; sigo con tu voz normal, sin risas.'); } }
    else if (type === 'agent:end') R.ended = true;
  });

  const isOwnEcho = text => { const w = echoWords(text), R = T.reply; return !!R && w.length > 0 && sameRun(w, echoWords(R.text)) >= 0.7; };
  function hear(m) {
    if (!T.on) return;
    if (m.type === 'NonSpeech' && m.kind === 'risa') { // se rió
      if (T.state === 'speak') return;
      T.cue.push('se ríe'); clearTimeout(T.timer);
      if (T.state === 'listen' && !T.you) T.timer = setTimeout(() => { if (T.state === 'listen' && !T.you && T.cue.length) { const c = T.cue.join(', '); T.cue = []; ask(`(${c})`, '', true); } }, 1100);
      return;
    }
    if (m.type !== 'Results') return;
    const text = (m.channel.alternatives[0].transcript || '').trim(); if (!text) return;
    const R = T.reply, speaking = R && R.startAt;
    if (speaking) {
      if (isOwnEcho(text)) return;
      const k = classifyInterruption(text);
      if (k === 'no') return;                                   // «ajá», «sí»: sigue hablando
      if (k === 'maybe' && !m.is_final) { T.player.duck(0.4, 900); return; }
      finish(true);
    } else if (R && !m.guess && !m.is_final && norm(joined(text)) !== R.key) forget(); // seguías hablando: esa respuesta ya no va
    if (!m.is_final && !m.guess) { clearTimeout(T.timer); el('talkInterim').textContent = joined(text); setState('listen'); return; }
    const full = joined(text), think = stillThinking(text), open = think || (m.pcm && /,$/.test(openEnd(text, m.pcm, m.cut)));
    const now = T.reply;
    if (m.guess) { if (!open && (!now || norm(full) !== now.key)) { if (now) forget(); ask(full, cueOf(m, text, false), false); } return; }
    // Fin de frase confirmado
    el('talkInterim').textContent = ''; const cue = cueOf(m, text, true); T.you = full;
    clearTimeout(T.timer);
    const send = () => { const r = T.reply; if (r && r.key === norm(T.you)) commit(r); else { if (r) forget(); ask(T.you, cue, true); } };
    if (open) T.timer = setTimeout(send, think ? 2500 : 800); else send();     // la idea quedó abierta: espera un poquito por si sigue
  }
  const joined = t => (T.you ? T.you.replace(/[.,]$/, ',') + ' ' : '') + t;
  /** Cómo lo dijo, comparado con su forma normal de hablar. */
  function cueOf(m, text, learn) {
    const c = [...T.cue]; if (learn) T.cue = [];
    if (m.laughing) c.push('riéndose');
    if (m.pcm && m.pcm.length > 16000 * 1.3) {
      const r = ownStyle(speechStyle(m.pcm, text, 15, false), T.base, 15, text); if (learn) T.base = r.base;
if (r.base.n > 3 && r.style.lively > 0.95) c.push('habla con mucho ánimo');
    }
    return [...new Set(c)].join(', ');
  }

  el('talkVoice').onchange = async () => { cfg = await window.jmc.setConfig({ talkVoice: el('talkVoice').value }); if (T.on) { await stop(); start(); } };
  el('homeTalk').onclick = el('talkBtn').onclick = () => { el('talkVoice').value = cfg.talkVoice === 'instant' ? 'instant' : 'pro'; el('talkVoiceRow').classList.toggle('hidden', !cfg.elevenVoicePro || !cfg.elevenInstantId); el('talk').showModal(); setState('off'); };
  el('talkGo').onclick = () => (T.on ? stop() : start());
  el('talkClose').onclick = () => el('talk').close();
  el('talk').addEventListener('close', () => { if (T.on) stop(); });
  window.talkDebug = T;
});
