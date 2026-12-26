// Simulación de voz: 200 pedazos de una llamada larga contra un ElevenLabs falso que a veces se satura.
const http = require('node:http');
const { prosodyStyle } = require('../renderer/transcript');
const FAIL = Number(process.env.FAIL || 0.05); // 5 % de respuestas 429/500
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

async function run() {
  const voices = [], prevs = [];
  const s = http.createServer((req, res) => {
    let b = ''; req.on('data', c => (b += c)); req.on('end', () => {
      if (rnd() < FAIL) { res.statusCode = rnd() < 0.7 ? 429 : 503; return res.end('{}'); }
      voices.push(req.url.split('/')[3]); prevs.push(JSON.parse(b).previous_text || '');
      res.end(Buffer.from([0, 0]));
    });
  });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  process.env.JMC_ELEVEN_URL = `http://127.0.0.1:${s.address().port}`;
  const tts = require('../tts');
  // Como hace main.js: si la PRO «falla de verdad», se pasa a la instantánea y se queda así.
  let cfg = { elevenKey: 'k', elevenVoiceId: 'PRO', elevenVoicePro: true, elevenInstantId: 'INSTANT' };
  tts.onProFail = () => { cfg = { ...cfg, elevenVoiceId: 'INSTANT', elevenVoicePro: false }; };
  let said = '', errors = 0;
  for (let i = 0; i < 200; i++) {
    const en = `this is piece number ${i} of the conversation`;
    try { await tts.synthesizeStream(cfg, en, () => {}, { pcm: true, prevText: said }); } catch { errors++; }
    said = (said + ' ' + en).split(/\s+/).slice(-60).join(' ');
  }
  s.close();
  const instant = voices.filter(v => v === 'INSTANT').length;
  console.log(`Fallas simuladas: ${(FAIL * 100).toFixed(0)} % de pedidos`);
  console.log(`  Pedazos con tu voz PRO: ${voices.length - instant}/200 · con voz instantánea (robótica): ${instant} · sin audio: ${errors}`);
  console.log(`  Pedazos que recibieron lo ya dicho (entonación continua): ${prevs.slice(1).filter(Boolean).length}/${Math.max(0, prevs.length - 1)}`);
}

function prosodia() {
  // Tú hablando 40 frases: a veces rápido, a veces lento, a veces más fuerte, y la cola de audio a veces atrasada.
  let base = null, speeds = [], tones = new Set(), jumps = 0, prev = null;
  seed = 11;
  for (let i = 0; i < 40; i++) {
    const p = { wps: 2 + rnd() * 3, db: -35 + rnd() * 20, secs: 1 + rnd() * 3 };
    const st = prosodyStyle(p, base, 'calm'); base = st.base;
    const backlog = rnd() * 5;
    const catchUp = backlog > 4 ? 1.08 : backlog > 2.5 ? 1.04 : 1;
    const t = Math.min(1.08, Math.max(catchUp, st.speed)); const l = prev ?? 1; const sp = Math.round(Math.min(l + 0.03, Math.max(l - 0.03, t)) * 100) / 100;
    if (prev !== null && Math.abs(sp - prev) > 0.06) jumps++;
    prev = sp; speeds.push(sp); tones.add(st.tone);
  }
  console.log(`Ritmo (40 frases): velocidad entre ${Math.min(...speeds).toFixed(2)} y ${Math.max(...speeds).toFixed(2)} · saltos bruscos (>6 %) entre pedazos: ${jumps} · tonos usados: ${[...tones].join(', ')}`);
}

prosodia();
run();
