// Deepgram para el micrófono. Por ahora: la prueba que lo compara con el motor de la computadora, usando las grabaciones de prueba.
const BASE = process.env.JMC_DEEPGRAM_URL || 'wss://api.deepgram.com', REST = process.env.JMC_DEEPGRAM_REST || 'https://api.deepgram.com';
const RATE = 16000, STEP = 1280; // 80 ms por envío
// mip_opt_out: el audio no se usa para entrenar sus modelos.
const URLS = {
  'nova-3': (lang = 'es') => `${BASE}/v1/listen?` + new URLSearchParams({ model: 'nova-3', language: lang, encoding: 'linear16', sample_rate: String(RATE), channels: '1', interim_results: 'true', punctuate: 'true', smart_format: 'true', endpointing: 'false', mip_opt_out: 'true' }),
  flux: (lang = 'es') => `${BASE}/v2/listen?` + new URLSearchParams({ model: 'flux-general-multi', language_hint: lang, encoding: 'linear16', sample_rate: String(RATE), mip_opt_out: 'true' }),
};
const rms = x => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };

/** Manda una grabación a la velocidad real, como si la persona hablara, y mide cuánto tarda cada frase desde que se calla. */
function streamFile(key, model, pcm, speed = 1) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URLS[model](), ['token', key]); ws.binaryType = 'arraybuffer';
    const texts = [], waits = []; let timer = null, quiet = 0, talking = false, lastVoice = 0, asked = 0, loud = 300, done = false;
    const end = err => { if (done) return; done = true; clearInterval(timer); clearTimeout(limit); try { ws.close(); } catch { /* ya cerró */ } if (err && !texts.length) reject(err); else resolve({ text: texts.join(' '), parts: texts.length, waits }); };
    const limit = setTimeout(() => end(new Error('tardó demasiado')), pcm.length / RATE / speed * 1000 + 20000);
    ws.onerror = e => end(new Error((e && e.message) || 'no se pudo conectar (¿clave correcta?)'));
    ws.onclose = e => end(new Error(`se cerró (${e.code}${e.reason ? ' ' + e.reason : ''})`));
    ws.onopen = () => {
      let o = 0; const t0 = Date.now(), tail = RATE; // 1 s de silencio al final
      timer = setInterval(() => {
        while (o < pcm.length + tail && o / RATE * 1000 / speed <= Date.now() - t0) {
          const c = new Int16Array(STEP); if (o < pcm.length) c.set(pcm.subarray(o, Math.min(pcm.length, o + STEP)));
          ws.send(c.buffer); o += STEP;
          const r = rms(c); loud = Math.max(r, loud * 0.995);
          if (r > loud * 0.12) { quiet = 0; talking = true; lastVoice = Date.now(); }
          else if ((quiet += 80) >= 400 && talking) { talking = false; if (model === 'nova-3') { asked = Date.now(); ws.send(JSON.stringify({ type: 'Finalize' })); } }
        }
        if (o >= pcm.length + tail) { clearInterval(timer); ws.send(JSON.stringify({ type: 'CloseStream' })); setTimeout(() => end(), 4000); }
      }, 20);
    };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'Error' || m.type === 'FatalError') return end(new Error(m.description || m.code || 'error'));
      if (m.type === 'Results' && m.is_final) { const t = (m.channel.alternatives[0].transcript || '').trim(); if (t) texts.push(t); if (m.from_finalize && asked) { waits.push(Date.now() - asked); asked = 0; } }
      if (m.type === 'TurnInfo' && m.event === 'EndOfTurn') { const t = (m.transcript || '').trim(); if (t) { texts.push(t); waits.push(Date.now() - lastVoice); } }
    };
  });
}

/** Saldo de la cuenta. Solo si la clave tiene permiso para verlo. */
async function balance(key) {
  try {
    const get = async p => { const r = await fetch(REST + p, { headers: { authorization: 'Token ' + key }, signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };
    const id = (await get('/v1/projects')).projects[0].project_id;
    return (await get(`/v1/projects/${id}/balances`)).balances.reduce((n, b) => n + Number(b.amount || 0), 0);
  } catch { return null; }
}
module.exports = { streamFile, balance, URLS };
