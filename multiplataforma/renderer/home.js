// Pantalla de inicio, botón «Empezar», botón rojo «Callar mi voz» y guía inicial de tres pasos.
// La idea: quien abre la app por primera vez la usa sin que nadie se la explique.

/** Mensajes de error en palabras simples: qué pasó y qué hacer. */
function friendly(err) {
  const raw = String((err && err.message) || err || '').replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(\w*Error:\s*)+/, '');
  const who = /ElevenLabs/i.test(raw) ? 'ElevenLabs' : /OpenAI/i.test(raw) ? 'OpenAI' : 'Anthropic';
  if (/\b401\b|invalid x-api-key|authentication/i.test(raw)) return `La clave de ${who} no es válida. Revísala en Ajustes.`;
  if (/credit|quota|billing|\b402\b/i.test(raw)) return `Tu cuenta de ${who} se quedó sin saldo.`;
  if (/\b429\b|\b529\b|overloaded/i.test(raw)) return `${who} está ocupado. Se reintenta con la próxima frase.`;
  if (/fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|network|timeout|aborted/i.test(raw)) return 'No hay conexión a internet o está muy lenta.';
  return raw;
}
/** ¿Falta algo para poder hablar? Devuelve el paso de la guía (1 claves, 2 micrófono) o 0. */
function setupStep(c, hasVirtualMic) {
  const voiceKey = (c.ttsProvider || 'elevenlabs') === 'openai' ? c.openaiKey : c.elevenKey;
  if (!c.anthropicKey || !voiceKey) return 1;
  return hasVirtualMic || c.setupSkipMic ? 0 : 2;
}
const VIRTUAL_MIC = /blackhole|ideashare|cable input|vb-audio/i;

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const outputs = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications');

  /** Elige solo el micrófono virtual si aún no hay uno elegido o el guardado ya no existe (otra computadora). */
  async function pickVirtualMic() {
    let list = await outputs();
    if (!list.some(d => d.label)) { // sin permiso de micrófono no hay nombres
      try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); list = await outputs(); } catch { /* sin permiso */ }
    }
    if (cfg.voiceOutput && list.some(d => d.deviceId === cfg.voiceOutput)) return true;
    const v = list.find(d => VIRTUAL_MIC.test(d.label));
    if (v || cfg.voiceOutput) cfg = await window.jmc.setConfig({ voiceOutput: v ? v.deviceId : '' });
    return !!v;
  }

  window.pickVirtualMic = pickVirtualMic;

  const LANG = { en: 'inglés', es: 'español' };
  const lang = () => (cfg.voiceLang === 'es' ? 'es' : 'en');
  const onlyMe = () => cfg.onlyMyVoice !== false && !!cfg.voicePrint;

  window.renderHome = () => {
    document.body.classList.toggle('has-talk', !!$('lines').firstElementChild);
    document.querySelectorAll('[data-lang]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === lang())));
    document.querySelectorAll('[data-who]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.who === 'me') === onlyMe())));
    $('homeWhoNote').textContent = onlyMe() ? (lang() === 'es' ? 'Sale tu voz real, al instante y sin cambios.' : 'Si habla otra persona cerca, se ignora.') : 'Quien hable por esta computadora saldrá con tu voz. Avisen en la reunión quién está hablando.';
    $('langBtn').textContent = '🔊 Sale en ' + LANG[lang()];
    $('meetBtn').textContent = voice.on ? '⏹ Terminar' : voice.starting ? 'Preparando…' : '▶ Empezar';
    $('meetBtn').classList.toggle('primary', !voice.on);
    $('meetBtn').disabled = $('homeStart').disabled = !!voice.starting;
    $('homeStart').textContent = voice.starting ? 'Preparando…' : '▶ Empezar a hablar';
    $('muteBtn').classList.toggle('hidden', !voice.on);
    $('muteBtn').classList.toggle('on', !!voice.muted);
    $('muteBtn').textContent = voice.muted ? '🎙 Volver a hablar' : '🔇 Callar mi voz';
    // Fuera de la pantalla de inicio, idioma y quién habla siguen a la vista y se cambian de un toque.
    const home = !voice.on && !$('lines').firstElementChild;
    $('whoBtn').textContent = onlyMe() ? '👤 Habla solo yo' : '👥 Habla cualquiera';
    for (const id of ['langBtn', 'whoBtn']) $(id).classList.toggle('hidden', home);
    $('motorSel').value = cfg.micEngine === 'deepgram' ? 'deepgram' : 'local';
    $('motorBox').classList.toggle('hidden', !cfg.deepgramKey || lang() !== 'es' || onlyMe());
    if (!voice.on || !onlyMe()) $('otherVoice').classList.add('hidden');
  };

  async function setLang(l) {
    cfg = await window.jmc.setConfig({ voiceLang: l }); renderHome(); contLiveSync();
    if (voice.on && contOn() && ((lang() === 'es') !== !!voice.captureNatural || directEs() !== !!voice.captureDirect)) { await stopVoice(); const p = startVoice(); renderHome(); await p; renderHome(); } // el micrófono se abre distinto en cada idioma
  }

  /** Un solo botón: enciende los subtítulos y tu voz, o apaga todo. */
  window.toggleMeeting = async () => {
    if (voice.starting) return;
    $('noHead').classList.add('hidden');
    if (voice.on) { await stopVoice(); if (session || wantListening) stop(); renderHome(); return; }
    const step = setupStep(cfg, await pickVirtualMic());
    if (step) return openSetup(step);
    voice.muted = false;
    if (!session && !wantListening) start(); // los subtítulos cargan a la vez; si fallan, tu voz igual funciona
    const p = startVoice(); renderHome();
    try { await p; } finally { renderHome(); }
    $('noHead').classList.toggle('hidden', !voice.on || !!voice.headset);
  };

  // Conectaste o quitaste los audífonos en plena llamada: el micrófono se vuelve a abrir solo, con los ajustes que tocan.
  let devTimer = null;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    clearTimeout(devTimer);
    devTimer = setTimeout(async () => {
      if (!voice.on || voice.starting) return;
      const now = await usingHeadphones();
      if (now === !!voice.headset) return;
      const muted = voice.muted;
      window.jmc.log(`MIVOZ ${now ? 'audífonos conectados' : 'audífonos desconectados'}: reabro el micrófono`);
      await stopVoice(); const p = startVoice(); renderHome(); await p;
      if (muted) window.setMuted(true);
      $('noHead').classList.toggle('hidden', !voice.on || now); renderHome();
    }, 1200);
  });

  /** Botón rojo: corta al instante lo que suena y no manda nada más hasta que lo vuelvas a pulsar. */
  window.setMuted = on => {
    if (!voice.on) return;
    voice.muted = on;
    if (voice.direct) voice.direct.gain.gain.value = on ? 0 : 1;
    if (on) { hushVoice(); voiceUi('🔇 Tu voz está callada: la reunión no te escucha.', 'error'); }
    else voiceUi('🟢 Habla con naturalidad.', 'live');
    renderHome();
  };

  // «Solo yo» descartó una frase de otra persona: se dice en pantalla, con el botón para permitirla.
  let otherAt = [];
  window.noteOtherVoice = text => {
    if (String(text || '').trim().split(/\s+/).length < 2) return;
    otherAt = [...otherAt.filter(t => Date.now() - t < 20000), Date.now()];
    if (otherAt.length >= 2 && !voice.muted) $('otherVoice').classList.remove('hidden');
  };

  // ── Comparar voces ──
  let cmpRec = null, cmpCtx = null;
  const playPcm = (u8, rate) => {
    if (cmpCtx) cmpCtx.close().catch(() => {});
    cmpCtx = new AudioContext({ sampleRate: rate });
    const s = new Int16Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength - (u8.byteLength % 2))), b = cmpCtx.createBuffer(1, s.length, rate), c = b.getChannelData(0);
    for (let i = 0; i < s.length; i++) c[i] = s[i] / 32768;
    const src = cmpCtx.createBufferSource(); src.buffer = b; src.connect(cmpCtx.destination); src.start();
  };
  async function compareRec() {
    const btn = $('cmpRec'), msg = $('cmpMsg');
    if (!cmpRec) {
      if (voice.on) { await stopVoice(); renderHome(); }
      try { cmpRec = await recordMic(); } catch (err) { msg.textContent = 'Micrófono: ' + friendly(err); return; }
      btn.textContent = '⏹ Listo'; msg.textContent = 'Habla unos 8 segundos, con ganas.'; $('cmpList').textContent = ''; return;
    }
    const rec = cmpRec; cmpRec = null; btn.textContent = '🎙 Grabar otra vez'; btn.disabled = true;
    try {
      const buf = await rec.stop();
      if (buf.byteLength < 16000 * 2 * 3) { msg.textContent = 'Muy corto: habla al menos 4 segundos.'; return; }
      msg.textContent = 'Preparando las opciones…';
      const pcm = levelPcm(new Int16Array(buf)), r = await window.jmc.compareRun(pcm);
      msg.textContent = r.options.length ? 'Escucha cada una y elige la que más se parezca a ti.' : 'Ninguna opción respondió. Revisa la clave de ElevenLabs.';
      const row = (label, play, pick) => { const d = document.createElement('div'); d.className = 'cmp-row'; const p = document.createElement('button'); p.type = 'button'; p.textContent = '▶ ' + label; p.onclick = play; d.append(p); if (pick) { const k = document.createElement('button'); k.type = 'button'; k.textContent = 'Usar esta'; k.onclick = pick; d.append(k); } $('cmpList').append(d); };
      row('Tu grabación original', () => playPcm(new Uint8Array(pcm.buffer), 16000));
      r.options.forEach((o, i) => row(`Opción ${i + 1} · ${(o.ms / 1000).toFixed(1)} s`, () => playPcm(o.pcm, 24000), async () => {
        cfg = await window.jmc.setConfig({ esMethod: { kind: o.kind, model: o.model, voice: o.voice } });
        window.jmc.log(`COMPARAR elegida: opción ${i + 1} ${o.kind} ${o.model}`); msg.textContent = `✅ Listo: el español usará la opción ${i + 1}.`;
      }));
    } catch (err) { msg.textContent = '⚠ ' + friendly(err); }
    finally { btn.disabled = false; }
  }

  // ── Grabar prueba de voz: el mismo micrófono y los mismos ajustes que usa la salida en español, con un texto conocido ──
  let testing = null;
  async function testRecGo() {
    const msg = $('testRecMsg'), btn = $('testRecGo');
    if (testing) return testing.stop();
    btn.disabled = true;
    try {
      if (voice.on) { await stopVoice(); renderHome(); }
      const head = await usingHeadphones(), mic = await physicalMicId();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: !head, noiseSuppression: false, autoGainControl: true } });
      const ctx = new AudioContext({ sampleRate: 16000 }), chunks = [], t0 = Date.now(), label = stream.getAudioTracks()[0].label;
      await ctx.audioWorklet.addModule('pcm-worklet.js');
      const node = new AudioWorkletNode(ctx, 'pcm-worklet');
      node.port.onmessage = e => chunks.push(new Int16Array(e.data));
      ctx.createMediaStreamSource(stream).connect(node);
      const show = () => { msg.textContent = `🔴 Grabando… ${Math.round((Date.now() - t0) / 1000)} s. Lee el texto y pulsa Terminar.`; };
      const timer = setInterval(() => { show(); if (Date.now() - t0 > 90000) testing && testing.stop(); }, 500);
      show(); btn.textContent = '⏹ Terminar';
      testing = { stop: async (keep = true) => {
        testing = null; clearInterval(timer); btn.textContent = '🎙 Grabar a otra persona';
        await new Promise(r => setTimeout(r, 300)); // que entre la última palabra
        stream.getTracks().forEach(t => t.stop()); ctx.close().catch(() => {});
        const all = new Int16Array(chunks.reduce((n, c) => n + c.length, 0)); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
        if (!keep) return;
        if (all.length < 16000 * 5) { msg.textContent = 'Muy corto. Pulsa Grabar y lee el texto completo.'; return; }
        try {
          const name = await window.jmc.testRecSave(all.buffer);
          window.jmc.log(`PRUEBA guardada ${name} (${Math.round(all.length / 16000)} s, ${label}, ${head ? 'audífonos' : 'parlantes'})`);
          msg.textContent = '✅ Guardada. Si falta otra persona, que pulse Grabar.';
        } catch (err) { msg.textContent = '⚠ ' + friendly(err); }
      } };
    } catch (err) { msg.textContent = 'Micrófono: ' + friendly(err); }
    finally { btn.disabled = false; }
  }

  // ── Guía inicial ──
  let step = 1;
  function openSetup(n = 1) {
    $('setupAnthropic').value = cfg.anthropicKey || ''; $('setupEleven').value = cfg.elevenKey || '';
    $('setupMsg').textContent = '';
    show(n);
    if (!$('setup').open) $('setup').showModal();
  }
  window.openSetup = openSetup;
  function show(n) {
    step = n;
    $('setupProgress').textContent = `Paso ${n} de 3`;
    for (let i = 1; i <= 3; i++) $('setup' + i).classList.toggle('hidden', i !== n);
    $('setupBack').classList.toggle('hidden', n === 1);
    $('setupNext').textContent = n === 3 ? 'Listo' : 'Continuar';
    $('setupMsg').textContent = '';
    if (n === 2) checkMic();
    if (n === 3) $('setupMicName').textContent = micName();
  }
  const mac = window.jmc.platform === 'darwin';
  const micName = () => (mac ? 'BlackHole 2ch' : 'CABLE Output');
  async function checkMic() {
    const ok = await pickVirtualMic();
    $('setupMicOk').textContent = ok ? '✅ Ya está instalado. No tienes que hacer nada.' : 'Todavía no está instalado en esta computadora.';
    $('setupMicHow').classList.toggle('hidden', ok);
    $('setupMicSteps').textContent = mac
      ? 'Se llama BlackHole 2ch y es gratis. Descárgalo, instálalo y reinicia la Mac si lo pide.'
      : 'Se llama VB-CABLE y es gratis. Descárgalo, descomprime la carpeta, abre el instalador como administrador y reinicia la computadora.';
    return ok;
  }
  async function next() {
    if (step === 1) {
      const anthropicKey = $('setupAnthropic').value.trim(), elevenKey = $('setupEleven').value.trim();
      const openai = cfg.ttsProvider === 'openai';
      if (!anthropicKey || (!elevenKey && !openai)) { $('setupMsg').textContent = 'Faltan las claves: pega las dos para continuar.'; return; }
      $('setupNext').disabled = true; $('setupMsg').textContent = 'Comprobando…';
      const r = await window.jmc.checkKeys({ anthropicKey, elevenKey }).catch(err => ({ ai: friendly(err) }));
      $('setupNext').disabled = false;
      if (r.ai) { $('setupMsg').textContent = '⚠ ' + friendly(r.ai); return; }
      if (r.voice && !openai) { $('setupMsg').textContent = '⚠ ' + friendly(r.voice); return; }
      cfg = await window.jmc.setConfig({ anthropicKey, elevenKey });
      show(2);
      $('setupMsg').textContent = openai ? '' : r.cloned ? '✅ Encontré tu voz clonada.' : 'Las claves funcionan. Aún no hay una voz clonada: se usará una estándar hasta que clones la tuya en Ajustes.';
    } else if (step === 2) {
      if (!(await checkMic())) cfg = await window.jmc.setConfig({ setupSkipMic: true });
      show(3);
    } else { $('setup').close(); renderHome(); }
  }

  window.addEventListener('DOMContentLoaded', () => {
    $('meetBtn').onclick = $('homeStart').onclick = () => window.toggleMeeting();
    $('muteBtn').onclick = () => setMuted(!voice.muted);
    $('compareBtn').onclick = () => $('compare').showModal();
    $('cmpRec').onclick = compareRec;
    $('cmpClose').onclick = () => $('compare').close();
    window.jmc.onCompareStep(d => { $('cmpMsg').textContent = `Preparando las opciones… ${d.done} de ${d.total}`; });
    $('replayBtn').onclick = () => window.replayLast();
    $('motorSel').options[0].textContent = `Tu ${mac ? 'Mac' : 'computadora'} (gratis)`;
    $('motorSel').onchange = async () => {
      cfg = await window.jmc.setConfig({ micEngine: $('motorSel').value }); renderHome();
      if (voice.on && !voice.starting) { await stopVoice(); const p = startVoice(); renderHome(); await p; renderHome(); }
    };
    $('langBtn').onclick = () => setLang(lang() === 'en' ? 'es' : 'en');
    $('homeListen').onclick = () => $('startBtn').click();
    document.querySelectorAll('[data-lang]').forEach(b => { b.onclick = () => setLang(b.dataset.lang); });
    $('whoBtn').onclick = () => setWho(onlyMe() ? 'any' : 'me');
    $('noHeadOk').onclick = () => $('noHead').classList.add('hidden');
    $('testRecBtn').onclick = () => { $('testRecMsg').textContent = 'Ponte los audífonos y pulsa Grabar.'; $('testRec').showModal(); };
    $('testRecGo').onclick = testRecGo;
    $('testRecClose').onclick = () => $('testRec').close();
    $('testRec').addEventListener('close', () => { if (testing) testing.stop(false); });
    $('testRecCmp').onclick = async () => {
      if (testing) return;
      const b = $('testRecCmp'), msg = $('testRecMsg'); b.disabled = $('testRecGo').disabled = true;
      msg.textContent = '⏳ Enviando las dos últimas grabaciones a Deepgram. Tarda lo mismo que duran, poco más de un minuto…';
      const r = await window.jmc.testRecCompare().catch(err => ({ error: friendly(err) }));
      msg.textContent = r.error ? '⚠ ' + r.error : `✅ Comparación lista.${typeof r.saldo === 'number' ? ` Saldo en Deepgram: ${r.saldo.toFixed(2)} dólares.` : ''}`;
      b.disabled = $('testRecGo').disabled = false;
    };
    $('testRecDel').onclick = async () => { const n = await window.jmc.testRecDelete(); $('testRecMsg').textContent = n ? `Borré ${n}.` : 'No hay grabaciones.'; };
    $('otherVoiceOk').onclick = () => setWho('any');
    document.querySelectorAll('[data-who]').forEach(b => { b.onclick = () => setWho(b.dataset.who); });
    async function setWho(who) {
      if (who === 'me' && !cfg.voicePrint) { $('settingsBtn').click(); setTimeout(() => { $('enrollInfo').textContent = 'Para reconocerte, primero pulsa «Registrar mi voz» y habla 20 segundos.'; $('enrollBtn').focus(); }, 600); return; }
      cfg = await window.jmc.setConfig({ onlyMyVoice: who === 'me' }); renderHome(); contLiveSync();
      if (voice.on && contOn() && directEs() !== !!voice.captureDirect) { await stopVoice(); const p = startVoice(); renderHome(); await p; renderHome(); }
    }
    $('setupNext').onclick = next;
    $('setupBack').onclick = () => show(step - 1);
    $('setupClose').onclick = () => $('setup').close();
    $('setupMicGet').onclick = () => window.jmc.openVirtualMic();
    $('setupMicCheck').onclick = checkMic;
    $('setupAgain').onclick = () => { $('settings').close(); openSetup(1); };
    $('setupTest').onclick = async () => {
      $('setupMsg').textContent = 'Preparando tu voz…';
      try {
        const buf = await window.jmc.voiceTts(lang() === 'es' ? 'Hola, así me van a escuchar en la reunión.' : 'Hi, this is how people will hear me in the meeting.', lang());
        const a = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' }))); // por tus audífonos, no por la reunión
        await a.play(); $('setupMsg').textContent = '✅ Está sonando por tus audífonos.';
      } catch (err) { $('setupMsg').textContent = '⚠ ' + friendly(err); }
    };
    $('settings').addEventListener('close', () => setTimeout(renderHome, 400));
    new MutationObserver(renderHome).observe($('lines'), { childList: true });
    setTimeout(() => { renderHome(); if (setupStep(cfg, true)) openSetup(1); }, 500);
  });
}

if (typeof module !== 'undefined') module.exports = { friendly, setupStep, VIRTUAL_MIC };
