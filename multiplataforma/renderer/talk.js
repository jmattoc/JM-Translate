// «Conversar con mi asistente»: tú hablas, él contesta con tu voz. Turnos naturales: contesta apenas terminas, y si lo interrumpes se calla.
/* global getAudioStream, session, wantListening, stillThinking, PcmPlayer, classifyInterruption, speechStyle, ownStyle, openEnd, physicalMicId, usingHeadphones, echoWords, sameRun, friendly */
window.addEventListener('DOMContentLoaded', () => {
  const T = { on: false, id: 0, state: 'off', you: '', cue: [], reply: null, player: null, base: null, timer: null };
  const el = id => document.getElementById(id), norm = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
  const LABEL = { off: 'Pulsa Empezar y háblale normal.', prep: 'Preparando…', wait: '📞 Listo. Llama ya: contesto cuando la otra persona hable.', listen: '👂 Te escucho', think: '💭 …', speak: '🗣 Hablando (puedes interrumpirlo)' };
  const setState = s => { T.state = s; el('talkState').textContent = LABEL[s] || s; el('talk').dataset.state = s; };
  const bubble = (who, text) => { const d = document.createElement('div'); d.className = 'talk-msg ' + who; d.textContent = text; el('talkLines').append(d); el('talkLines').scrollTop = 1e9; return d; };

  async function start() {
    if (T.on || T.starting) return; T.starting = true;
    el('talkGo').disabled = true; setState('prep'); el('talkLines').textContent = '';
    try {
      if (voice.on) { await stopVoice(); }
      T.call = el('talkWith').value === 'call'; T.last = null; T.spoke = T.heard = false;
      if (T.call) {
        if (!(await window.pickVirtualMic())) throw new Error('Falta el micrófono virtual. Revísalo en ⚙ Ajustes.');
      }
      if (session || wantListening) window.stop(); // los subtítulos no hacen falta y le quitan fuerza a la computadora
      const mic = T.call ? '' : await physicalMicId();
      T.stream = T.call ? await getAudioStream() : await navigator.mediaDevices.getUserMedia({ audio: { ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const r = await window.jmc.agentStart({ call: T.call, who: T.call ? el('talkWho').value : '', aware: el('talkAware').checked, rec: T.call && el('talkRec').checked }); if (!r.ok) throw new Error(r.error);
      T.player = new PcmPlayer([T.call ? cfg.voiceOutput : '']); await T.player.start(); T.player.lead = 0.08;
      T.ctx = new AudioContext({ sampleRate: 16000 }); await T.ctx.audioWorklet.addModule('pcm-worklet.js');
      const node = new AudioWorkletNode(T.ctx, 'pcm-worklet'); node.port.onmessage = e => { if (!T.on) return; if (T.call && !T.heard) ringing(e.data); window.jmc.agentAudio(e.data); };
      T.ring = { on: 0, off: 0, rang: false };
      const src = T.ctx.createMediaStreamSource(T.stream); src.connect(node);
      if (T.call && el('talkRec').checked) record(src);
      T.on = true; T.you = ''; T.cue = []; T.base = null; T.tick = setInterval(tick, 80);
      el('talkGo').textContent = '⏹ Terminar';
      window.jmc.log('CHARLA empieza ' + (T.call ? 'en una llamada' + (T.rec ? ', grabando' : '') + (el('talkAware').checked ? ', la persona ya está avisada' : '') : 'aquí'));
      if (T.call) setState('wait'); // llama y espera el «aló»
      else ask('(Acaban de empezar a conversar. Saluda en menos de seis palabras, normal.)', '', true);
    } catch (err) { el('talkState').textContent = '⚠ ' + friendly(err); await stop(true); }
    finally { T.starting = false; el('talkGo').disabled = false; }
  }
  /** Timbra «tuuu… tuuu…» y de pronto deja de timbrar: contestaron. Si nadie dice «aló», habla él primero (si no, los dos esperan callados). */
  function ringing(buf) {
    if (T.reply || (T.last && performance.now() - T.last.at < 1500)) { T.ring = { on: 0, off: 0, rang: false }; return; } // eso es su propia voz
    const x = new Int16Array(buf), r = T.ring, s = x.length / 16000; let e = 0; for (const v of x) e += v * v;
    if (Math.sqrt(e / (x.length || 1)) > 400) { r.on += s; r.off = 0; return; }
    r.off += s; if (r.off > 0.3) { if (r.on > 1.2) r.rang = true; r.on = 0; }
    // Ya había saludado al aire y volvió a timbrar: era otra llamada, el saludo (y el aviso) no lo oyó nadie.
    if (T.spoke && r.rang && r.off > 3 && !T.reply) { T.spoke = false; T.last = null; window.jmc.agentRemember(null); window.jmc.log('CHARLA volvió a timbrar: empieza de nuevo'); }
    if (r.rang && r.off > 5.5 && !T.reply) { r.rang = false; window.jmc.log('CHARLA dejó de timbrar y nadie habla: saluda primero'); ask('(Contestaron, pero todavía nadie habla.)', '', true); }
  }
  /** Graba a los dos: lo que suena en la llamada y la voz del asistente. */
  function record(src) {
    const chunks = [], n = new AudioWorkletNode(T.ctx, 'pcm-worklet'), out = T.player.outs[0], d = out.ctx.createMediaStreamDestination();
    n.port.onmessage = e => chunks.push(new Int16Array(e.data));
    out.gain.connect(d); src.connect(n); T.ctx.createMediaStreamSource(d.stream).connect(n); T.rec = chunks;
  }
  async function saveRec() {
    const c = T.rec; T.rec = null; if (!c || !c.length) return;
    const all = new Int16Array(c.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of c) { all.set(x, o); o += x.length; }
    try { const f = await window.jmc.voiceSaveRec(all.buffer); bubble('sys', '💾 Grabación en Documentos/JM Copilot: ' + f.split(/[\\/]/).pop()); window.jmc.log('CHARLA grabación guardada'); } catch (err) { bubble('sys', '⚠ No pude guardar la grabación: ' + friendly(err)); }
  }
  async function stop(keepMsg) {
    T.on = false; saveRec(); clearInterval(T.tick); clearTimeout(T.timer); T.id++; T.reply = null;
    window.jmc.agentStop();
    if (T.stream) T.stream.getTracks().forEach(t => t.stop()); T.stream = null;
    if (T.ctx) T.ctx.close().catch(() => {}); T.ctx = null;
    if (T.player) T.player.close(); T.player = null;
    el('talkGo').textContent = '▶ Empezar'; if (!keepMsg) setState('off');
  }

  /** Pide la respuesta. Hasta que se confirma que terminaste de hablar, el audio se guarda sin sonar. */
  function ask(text, cue, go) {
    const R = T.reply = { id: ++T.id, user: text, key: norm(text), go: !!go, held: [], text: '', bytes: 0, startAt: 0, ended: false, hidden: /^\((Acaban|Contestaron)/.test(text) };
    if (go) commit(R);
    window.jmc.agentSay(R.id, text, cue).then(r => { if (T.reply !== R || !r) return; if (r.error) { bubble('sys', '⚠ ' + friendly(r.error)); T.reply = null; setState('listen'); } else if (r.raw) R.raw = r.raw; }).catch(() => {});
  }
  function commit(R) {
    R.go = true; T.spoke = true; if (!R.hidden && !R.shown) { R.shown = bubble('you', R.user); }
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
    const R = T.reply; if (!R) return; T.reply = null; T.last = { text: R.text, at: performance.now() }; clearTimeout(T.timer);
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

  const isOwnEcho = (text, pcm) => {
    const w = echoWords(text), said = [T.reply && T.reply.text, T.last && performance.now() - T.last.at < 6000 && T.last.text].filter(Boolean), same = w.length ? Math.max(0, ...said.map(s => sameRun(w, echoWords(s)))) : 0;
    if (T.reply && T.reply.startAt && same >= 0.7) return true;
    if (T.call && w.length >= 3 && same >= 0.8) return true;
    // Su propia voz vuelve por el teléfono del otro o por los parlantes: se compara el sonido, así alguien que lo imita sí cuenta.
    return !!(pcm && said.length && (T.call || same >= 0.5) && window.echoGuard.check(pcm, same));
  };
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
    if ((speaking || T.call || T.last) && isOwnEcho(text, m.pcm)) return;
    if (speaking) {
      if (T.call && /^(al[oó]|hal[oó]|hola|s[ií])$/i.test(text.replace(/[¿?¡!.,\s]/g, ''))) return; // «¿aló?» encima de su voz: se cruzaron, no lo está callando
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
    T.heard = true;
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
      if (r.base.n > 6 && r.style.lively >= 1) c.push('habla con mucho ánimo'); // «apagado» se equivocaba seguido y él lo comentaba
    }
    return [...new Set(c)].join(', ');
  }

  el('talkVoice').onchange = async () => { cfg = await window.jmc.setConfig({ talkVoice: el('talkVoice').value }); if (T.on) { await stop(); start(); } };
  el('homeTalk').onclick = el('talkBtn').onclick = () => { el('talkVoice').value = cfg.talkVoice === 'instant' ? 'instant' : 'pro'; el('talkVoiceRow').classList.toggle('hidden', !cfg.elevenVoicePro || !cfg.elevenInstantId); el('talk').showModal(); if (el('talkWith').value === 'call') el('talkWith').onchange(); setState('off'); };
  // La marca «ya le avisé» es por persona y por llamada: al cambiar de persona se borra.
  el('talkWho').onchange = () => { el('talkAware').checked = false; el('talkAwareRow').classList.toggle('hidden', !el('talkWho').value); };
  el('talkWith').onchange = () => {
    const call = el('talkWith').value === 'call'; el('talkCall').classList.toggle('hidden', !call); if (T.on) stop();
    if (call) { // las personas de «Lo que sé» → Personas: «Mamá Mery (mamita): cariñoso, tranquilo.»
      const keep = el('talkWho').value, opts = (cfg.kbNotes || []).filter(n => n.ctx === 'personas' && /:/.test(n.text)).map(n => new Option(n.text.split(/[(:]/)[0].trim(), n.text));
      el('talkWho').replaceChildren(...opts, new Option('Otra persona', '')); if (opts.some(o => o.value === keep)) el('talkWho').value = keep; el('talkWho').onchange();
    }
    if (call) window.pickVirtualMic().then(async () => { const d = (await navigator.mediaDevices.enumerateDevices()).find(x => x.kind === 'audiooutput' && x.deviceId === cfg.voiceOutput); if (d && d.label) el('talkMic').textContent = '«' + d.label.replace(/\s*\(.*\)$/, '').replace('CABLE Input', 'CABLE Output') + '»'; });
  };
  el('talkGo').onclick = () => (T.on ? stop() : start());
  el('talkClose').onclick = () => el('talk').close();
  el('talk').addEventListener('close', () => { if (T.on) stop(); });
  window.talkDebug = T;
});
