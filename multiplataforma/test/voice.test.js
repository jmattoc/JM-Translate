const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

function server(handler) {
  return new Promise(resolve => { const s = http.createServer(handler); s.listen(0, () => resolve(s)); });
}

test('tts: ElevenLabs con voz clonada y OpenAI arman bien la petición', () => {
  const tts = require('../tts');
  const e = tts.buildElevenRequest({ elevenKey: 'k', elevenVoiceId: 'v1' }, 'Hello');
  assert.match(e.url, /\/v1\/text-to-speech\/v1\?/);
  assert.strictEqual(JSON.parse(e.init.body).model_id, 'eleven_flash_v2_5');
  assert.strictEqual(e.init.headers['xi-api-key'], 'k');
  const d = tts.buildElevenRequest({ elevenKey: 'k' }, 'Hi');
  assert.ok(d.url.includes(tts.ELEVEN_DEFAULT_VOICE));
  const o = tts.buildOpenAiRequest({ openaiKey: 'o' }, 'Hi');
  assert.strictEqual(JSON.parse(o.init.body).voice, 'onyx');
});

test('tts: WAV válido', () => {
  const { pcmToWav } = require('../tts');
  const w = pcmToWav(new Int16Array([0, 1000, -1000]));
  assert.strictEqual(w.toString('ascii', 0, 4), 'RIFF');
  assert.strictEqual(w.length, 44 + 6);
  assert.strictEqual(w.readInt16LE(46), 1000);
});

test('voz: español → inglés → audio (servidores falsos) y SKIP no habla', async () => {
  let claudeReply = 'I have more than ten years with .NET.';
  const claude = await server((req, res) => {
    let b = ''; req.on('data', c => (b += c)); req.on('end', () => {
      const body = JSON.parse(b);
      assert.match(body.messages[0].content, /Translate now: tengo más de diez años/);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ content: [{ type: 'text', text: claudeReply }] }));
    });
  });
  const eleven = await server((req, res) => { res.setHeader('content-type', 'audio/mpeg'); res.end(Buffer.from('ID3fakeMP3')); });
  process.env.JMC_ANTHROPIC_URL = `http://127.0.0.1:${claude.address().port}/v1/messages`;
  process.env.JMC_ELEVEN_URL = `http://127.0.0.1:${eleven.address().port}`;
  for (const m of ['../ai', '../tts']) delete require.cache[require.resolve(m)];
  const ai = require('../ai');
  const tts = require('../tts');
  const cfg = { anthropicKey: 'a', model: 'm', elevenKey: 'e' };
  const r = await ai.speakAs(cfg, 'tengo más de diez años con .NET', ['They: tell me about you']);
  assert.strictEqual(r.en, 'I have more than ten years with .NET.');
  const audio = await tts.synthesize(cfg, r.en);
  assert.strictEqual(Buffer.from(audio).toString(), 'ID3fakeMP3');
  claudeReply = 'SKIP';
  assert.strictEqual((await ai.speakAs(cfg, 'tengo más de diez años eh', [])).en, '');
  claude.close(); eleven.close();
});

test('glosario: llega a la traducción de tu voz', () => {
  const ai = require('../ai');
  assert.ok(ai.GLOSSARY.includes('Jira = Gira'));
  assert.match(ai.buildVoiceRequest('hola', [], 'm').system[0].text, /GLOSSARY/);
});

test('sysmic elige el micrófono virtual correcto', () => {
  const { pickVirtual } = require('../sysmic');
  const inputs = ['Micrófono externo', 'IdeaShare 2ch', 'MacBook Pro Microphone'];
  assert.strictEqual(pickVirtual(inputs, 'IdeaShare 2ch (Virtual)'), 'IdeaShare 2ch');
  assert.strictEqual(pickVirtual(inputs, ''), 'IdeaShare 2ch');
  assert.strictEqual(pickVirtual(['Micrófono externo'], ''), null);
});

test('prefiere la voz profesional ya entrenada', () => {
  const { pickClonedVoice } = require('../tts');
  const inst = { name: 'JM Copilot - mi voz', voice_id: 'i1', category: 'cloned' };
  const proTraining = { name: 'JM Copilot - mi voz PRO', voice_id: 'p1', category: 'professional', fine_tuning: { state: { eleven_flash_v2_5: 'fine_tuning' } } };
  const proReady = { ...proTraining, fine_tuning: { state: { eleven_flash_v2_5: 'fine_tuned' } } };
  assert.deepStrictEqual(pickClonedVoice([inst, proTraining]), { stsVoice: 'i1', id: 'i1', pro: false, model: '', instantId: 'i1' });
  assert.deepStrictEqual(pickClonedVoice([inst, proReady]), { stsVoice: 'i1', id: 'p1', pro: true, model: 'eleven_flash_v2_5', instantId: 'i1' });
  const proV4 = { ...proTraining, fine_tuning: { state: { eleven_flash_v2_5: 'not_started', eleven_v4: 'fine_tuned' } } };
  assert.deepStrictEqual(pickClonedVoice([inst, proV4]), { stsVoice: 'i1', id: 'p1', pro: true, model: 'eleven_v4', instantId: 'i1' });
  assert.strictEqual(pickClonedVoice([{ name: 'Otra', voice_id: 'x' }]), null);
});

test('pulsar para hablar: endNow termina la frase sin esperar el silencio', () => {
  const { LocalStt } = require('../local-stt');
  let queue = [];
  const fake = {
    OfflineRecognizer: class { createStream() { return { acceptWaveform() {} }; } decode() {} getResult() { return { text: 'hola equipo' }; } },
    Vad: class {
      acceptWaveform() {} isDetected() { return true; } isEmpty() { return queue.length === 0; }
      front() { return { samples: new Float32Array(10) }; } pop() { queue.shift(); }
      flush() { queue.push(1); } reset() {}
    },
  };
  const msgs = [];
  const stt = new LocalStt('/x', m => msgs.push(m), fake);
  stt.feed(new Int16Array(1000));
  stt.endNow();
  assert.ok(msgs.some(m => m.type === 'Results' && m.is_final && m.channel.alternatives[0].transcript === 'hola equipo'));
  assert.deepStrictEqual(msgs[msgs.length - 1], { type: 'UtteranceEnd', forced: true });
});

test('sysmic vuelve a un micrófono real, nunca al virtual', () => {
  const { pickReal } = require('../sysmic');
  assert.strictEqual(pickReal(['IdeaShare 2ch', 'Microsoft Teams Audio Device', 'Micrófono de MacBook Pro']), 'Micrófono de MacBook Pro');
  assert.strictEqual(pickReal(['IdeaShare 2ch', 'Micrófono externo']), 'Micrófono externo');
  assert.strictEqual(pickReal(['IdeaShare 2ch']), null);
});

test('sysmic: un nombre ilegible (IdeaShare) no cuenta como micrófono real', () => {
  const { isRealCurrent } = require('../sysmic');
  const list = ['Micrófono de MacBook Pro', 'IdeaShare 2ch', 'Microsoft Teams Audio Device'];
  assert.strictEqual(isRealCurrent('Micrófono de MacBook Pro', list), true);
  assert.strictEqual(isRealCurrent('PJz??C?N?-', list), false);
  assert.strictEqual(isRealCurrent('IdeaShare 2ch', list), false);
});

test('modo continuo: el pedazo nuevo recibe lo ya dicho para no repetirlo', () => {
  const ai = require('../ai');
  const r = ai.buildVoiceRequest('porque no responde', [], 'm', 'The server we set up yesterday');
  assert.match(r.messages[0].content, /Already spoken aloud just now.*The server we set up yesterday/);
  assert.match(r.messages[0].content, /Translate now: porque no responde/);
  assert.doesNotMatch(ai.buildVoiceRequest('hola', [], 'm').messages[0].content, /Already spoken/);
});

test('modo continuo: ElevenLabs y OpenAI entregan PCM crudo (sin huecos entre pedazos)', async () => {
  const tts = require('../tts');
  let url = '', body = null;
  const s = await server((req, res) => {
    url = req.url; let b = ''; req.on('data', c => (b += c)); req.on('end', () => { body = JSON.parse(b); res.end(Buffer.from([1, 2, 3, 4])); });
  });
  process.env.JMC_ELEVEN_URL = `http://127.0.0.1:${s.address().port}`;
  delete require.cache[require.resolve('../tts')];
  const t2 = require('../tts');
  const got = [];
  await t2.synthesizeStream({ elevenKey: 'k', elevenVoiceId: 'v1', voiceSpeed: 1.1 }, 'Hello', u => got.push(...u), { pcm: true });
  assert.match(url, /\/v1\/text-to-speech\/v1\/stream\?output_format=pcm_24000/);
  assert.strictEqual(body.voice_settings.speed, 1.1);
  assert.deepStrictEqual(got, [1, 2, 3, 4]);
  assert.strictEqual(t2.PCM_RATE, 24000);
  s.close();
  delete process.env.JMC_ELEVEN_URL;
  delete require.cache[require.resolve('../tts')];
  void tts;
});

test('pedido de respaldo: si la IA se traba, gana el segundo pedido', async () => {
  let n = 0;
  const s = await server((req, res) => {
    const me = ++n;
    let b = ''; req.on('data', c => (b += c)); req.on('end', () => {
      const reply = () => { if (res.destroyed) return; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ content: [{ type: 'text', text: 'pedido ' + me }] })); };
      if (me === 1) setTimeout(reply, 3000); else reply(); // el primero se traba 3 s
    });
  });
  process.env.JMC_ANTHROPIC_URL = `http://127.0.0.1:${s.address().port}/v1/messages`;
  delete require.cache[require.resolve('../ai')];
  const ai2 = require('../ai');
  const t0 = Date.now();
  const out = await ai2.translate({ anthropicKey: 'k', model: 'm' }, 'hello there friend');
  assert.strictEqual(out, 'pedido 2');
  assert.ok(Date.now() - t0 < 2800, 'no esperó al pedido trabado');
  s.closeAllConnections(); s.close();
  delete require.cache[require.resolve('../ai')];
});

test('interrupciones: una muletilla no corta tu frase; hablar en serio o «wait» sí', () => {
  const { classifyInterruption: c } = require('../renderer/transcript');
  for (const t of ['yeah', 'okay', 'uh-huh', 'mhm', 'I see', 'right right', 'yes yes okay', 'got it', 'oh really', 'ajá', 'sí claro', 'makes sense'])
    assert.strictEqual(c(t), 'no', t);
  assert.strictEqual(c('okay so'), 'maybe');
  assert.strictEqual(c('what about'), 'maybe');
  for (const t of ['wait', 'sorry', 'hold on a second', 'espera un momento']) assert.strictEqual(c(t), 'stop', t);
  for (const t of ['what about the budget', 'can you repeat that please', 'yeah but the client wants it'])
    assert.strictEqual(c(t), 'real', t);
});

test('voz: ElevenLabs recibe lo ya dicho, y una falla pasajera reintenta con tu voz (no cambia a la instantánea)', async () => {
  const bodies = [], voices = [];
  let n = 0;
  const s = await server((req, res) => {
    voices.push(req.url.split('/')[3]);
    let b = ''; req.on('data', c => (b += c)); req.on('end', () => {
      bodies.push(JSON.parse(b));
      if (++n === 1) { res.statusCode = 429; return res.end('{}'); }
      res.end(Buffer.from([1, 2]));
    });
  });
  process.env.JMC_ELEVEN_URL = `http://127.0.0.1:${s.address().port}`;
  delete require.cache[require.resolve('../tts')];
  const t2 = require('../tts');
  let proFail = 0; t2.onProFail = () => proFail++;
  await t2.synthesizeStream({ elevenKey: 'k', elevenVoiceId: 'pro', elevenVoicePro: true, elevenInstantId: 'inst' }, 'and then we ship it', () => {}, { pcm: true, prevText: 'We finished the API' });
  assert.deepStrictEqual(voices, ['pro', 'pro'], 'reintentó con la PRO');
  assert.strictEqual(proFail, 0);
  assert.strictEqual(bodies[1].previous_text, 'We finished the API');
  assert.strictEqual(bodies[1].voice_settings.stability, 0.6);
  s.closeAllConnections(); s.close();
  delete process.env.JMC_ELEVEN_URL;
  delete require.cache[require.resolve('../tts')];
});

test('prosodia: cambios suaves de velocidad y el mismo tono siempre', () => {
  const { prosodyStyle } = require('../renderer/transcript');
  let base = null;
  for (let i = 0; i < 6; i++) base = prosodyStyle({ wps: 2.5, db: -30, secs: 2 }, base, 'calm').base;
  const fast = prosodyStyle({ wps: 5, db: -15, secs: 2 }, base, 'calm');
  assert.ok(fast.speed <= 1.06, 'no más de 6 % más rápido');
  assert.strictEqual(fast.tone, 'calm');
});

test('Lo que sé: las notas «solo hoy» vencen a medianoche; «siempre» no vence', () => {
  const { kbUntil, kbActive, kbUntilLabel } = require('../renderer/kb');
  const now = new Date(2026, 11, 26, 22, 0);
  const today = kbUntil('today', now);
  assert.strictEqual(new Date(today).getDate(), 26);
  assert.strictEqual(new Date(today).getHours(), 23);
  assert.strictEqual(kbUntil('always', now), null);
  const notes = [{ id: 'a', text: 'hoy no voy', until: today }, { id: 'b', text: 'mi correo', until: null }];
  assert.deepStrictEqual(kbActive(notes, today - 1).map(n => n.id), ['a', 'b']);
  assert.deepStrictEqual(kbActive(notes, today + 1).map(n => n.id), ['b']); // al día siguiente ya no está
  assert.strictEqual(kbUntilLabel({ until: null }), 'siempre');
});

test('Lo que sé: la IA recibe tus notas y la hora, y solo responde si están ahí', async () => {
  const ai = require('../ai');
  const body = ai.buildKbRequest('Will you join the 4pm meeting today?', [], [{ text: 'Hoy no puedo ir a la reunión de las 4', at: Date.now() }], 'm', new Date(2026, 11, 26, 15, 0));
  assert.match(body.system[0].text, /Hoy no puedo ir a la reunión de las 4/);
  assert.match(body.system[0].text, /diciembre de 2026/);
  assert.match(body.system[0].text, /Never invent/);
  let reply = '{"found": true, "answer": "Hoy no voy a poder estar, lo siento.", "why": "nota de hoy"}';
  const s = await server((req, res) => { let b = ''; req.on('data', c => (b += c)); req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ content: [{ type: 'text', text: reply }] })); }); });
  process.env.JMC_ANTHROPIC_URL = `http://127.0.0.1:${s.address().port}/v1/messages`;
  delete require.cache[require.resolve('../ai')];
  const ai2 = require('../ai');
  const notes = [{ text: 'Hoy no puedo ir a la reunión de las 4' }];
  let r = await ai2.answerFromKb({ anthropicKey: 'k', model: 'm' }, 'Will you join the meeting at 4?', [], notes);
  assert.strictEqual(r.found, true);
  assert.strictEqual(r.answer, 'Hoy no voy a poder estar, lo siento.');
  reply = '{"found": false, "answer": ""}';
  r = await ai2.answerFromKb({ anthropicKey: 'k', model: 'm' }, 'What is the budget?', [], notes);
  assert.strictEqual(r.found, false);
  r = await ai2.answerFromKb({ anthropicKey: 'k', model: 'm' }, 'Anything?', [], []);
  assert.strictEqual(r.found, false, 'sin notas no pregunta a la IA');
  s.closeAllConnections(); s.close();
  delete process.env.JMC_ANTHROPIC_URL;
  delete require.cache[require.resolve('../ai')];
});

test('Jarvis: detecta «Oye Jarvis» como lo escribe el reconocedor y no confunde frases normales', () => {
  const { kbSplitWake: w } = require('../renderer/kb');
  for (const t of ['Oye Jarvis, anota que mañana estoy de vacaciones', 'oye yarvis anota que mañana', 'Jarbis, ¿qué quedamos con el cliente?', 'Hey Jarvis cambia a Cálidda', 'oye jota eme anota esto', 'Oye J.M., borra lo de la reunión'])
    assert.ok(w(t), t);
  assert.strictEqual(w('Oye Jarvis, anota que mañana estoy de vacaciones').command, 'anota que mañana estoy de vacaciones');
  const mid = w('Perfecto, gracias. Oye Jarvis, anota que el lunes hay demo');
  assert.strictEqual(mid.before, 'Perfecto, gracias.');
  assert.strictEqual(mid.command, 'anota que el lunes hay demo');
  for (const t of ['oye, ¿me escuchas bien?', 'el jardín está listo', 'vamos a revisar el servicio', 'jamás lo vi así']) assert.strictEqual(w(t), null, t);
});

test('Clientes: solo valen las notas del cliente activo y las de General', () => {
  const { kbVisible, kbFindCtx } = require('../renderer/kb');
  const notes = [{ text: 'correo', ctx: 'general' }, { text: 'demo Cálidda lunes', ctx: 'cal' }, { text: 'deploy Contasis', ctx: 'con' }, { text: 'vieja sin ctx' }];
  assert.deepStrictEqual(kbVisible(notes, 'cal').map(n => n.text), ['correo', 'demo Cálidda lunes', 'vieja sin ctx']);
  assert.deepStrictEqual(kbVisible(notes, 'general').map(n => n.text), ['correo', 'vieja sin ctx']);
  const ctxs = [{ id: 'general', name: 'General' }, { id: 'cal', name: 'Cálidda' }, { id: 'con', name: 'Contasis' }];
  assert.strictEqual(kbFindCtx(ctxs, 'calidda').id, 'cal');
  assert.strictEqual(kbFindCtx(ctxs, 'CONTASIS').id, 'con');
  assert.strictEqual(kbFindCtx(ctxs, 'Win'), null);
});

test('Jarvis: la orden y el aprendizaje llevan las notas, los clientes y fechas absolutas', () => {
  const ai = require('../ai');
  const cmd = ai.buildJarvisCommandRequest('cambia a Cálidda', [{ text: 'correo' }], 'm', new Date(2026, 11, 27, 11), ['General', 'Cálidda', 'Win']);
  assert.match(cmd.system[0].text, /General, Cálidda, Win/);
  assert.match(cmd.system[0].text, /"action":"context"/);
  assert.match(cmd.system[0].text, /absolute dates/);
  const learn = ai.buildLearnRequest([{ who: 'them', text: 'We go live on January 15' }, { who: 'me', text: 'Perfecto, yo preparo el despliegue' }], [{ text: 'ya sabido' }], 'm');
  assert.match(learn.messages[0].content, /Other: We go live on January 15/);
  assert.match(learn.messages[0].content, /Javier: Perfecto/);
  assert.match(learn.system[0].text, /ya sabido/);
  assert.match(learn.system[0].text, /passwords/);
});

test('Español: sale por partes solo en comas y puntos, y el adelanto coincide con lo que falta', () => {
  const { EarlyCommit } = require('../renderer/transcript');
  const e = new EarlyCommit();
  const a = 'Bueno, ahora vamos a revisar el informe, y después te';
  assert.strictEqual(e.clause(a), null, 'la primera vez no es seguro');
  assert.strictEqual(e.clause(a + ' llamo yo'), 'Bueno, ahora vamos a revisar el informe,');
  const fin = 'Bueno, ahora vamos a revisar el informe, y después te llamo yo mismo.';
  assert.strictEqual(e.peek(fin), 'y después te llamo yo mismo.');
  assert.strictEqual(e.final(fin), 'y después te llamo yo mismo.');
  const f = new EarlyCommit();
  f.clause('quiero que me ayudes con esto porque no sale'); assert.strictEqual(f.clause('quiero que me ayudes con esto porque no sale bien'), null, 'sin puntuación espera');
});

test('Español natural: manda el audio crudo al convertidor de voz y entrega PCM por pedazos', async () => {
  let got = null;
  const s = await server((req, res) => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => { got = { url: req.url, type: req.headers['content-type'], body: Buffer.concat(c) }; res.end(Buffer.alloc(9600, 1)); }); });
  process.env.JMC_ELEVEN_URL = `http://127.0.0.1:${s.address().port}`;
  delete require.cache[require.resolve('../tts')];
  const tts = require('../tts');
  const pcm = new Int16Array(16000).fill(7);
  let n = 0; await tts.convertStream({ elevenKey: 'k', elevenVoiceId: 'v1' }, new Uint8Array(pcm.buffer), u => (n += u.length));
  assert.strictEqual(n, 9600);
  assert.match(got.url, /speech-to-speech\/v1\/stream\?output_format=pcm_24000/);
  const text = got.body.toString('latin1');
  assert.match(text, /eleven_multilingual_sts_v2/);
  assert.match(tts.buildConvertRequest({ elevenKey: 'k', stsModel: 'eleven_voice_changer_v2' }, new Uint8Array(4)).init.body.toString('latin1'), /eleven_voice_changer_v2/); assert.match(text, /pcm_s16le_16/);
  const head = text.indexOf('octet-stream\r\n\r\n') + 16, tail = text.lastIndexOf('\r\n--');
  assert.strictEqual(tail - head, 32000 + 2 * 2560, 'audio completo más el respiro');
  s.closeAllConnections(); s.close(); delete process.env.JMC_ELEVEN_URL; delete require.cache[require.resolve('../tts')];
});

test('Voz a voz: usa la profesional solo si está entrenada para ese modelo; si no, el clon instantáneo', () => {
  const { pickClonedVoice, CLONE_NAME } = require('../tts');
  const inst = { voice_id: 'i', name: CLONE_NAME, category: 'cloned' };
  const pro = st => ({ voice_id: 'p', name: CLONE_NAME + ' PRO', category: 'professional', fine_tuning: { state: st } });
  const a = pickClonedVoice([inst, pro({ eleven_flash_v2_5: 'fine_tuned' })]);
  assert.deepStrictEqual([a.id, a.stsVoice], ['p', 'i']);
  assert.strictEqual(pickClonedVoice([inst, pro({ eleven_flash_v2_5: 'fine_tuned', eleven_multilingual_sts_v2: 'fine_tuned' })]).stsVoice, 'p');
});

test('Español: sigue el ritmo y el entusiasmo de quien habla', () => {
  const { speechStyle } = require('../renderer/transcript');
  const tone = (secs, f) => { let ph = 0; return Int16Array.from({ length: 16000 * secs }, (_, i) => { ph += 2 * Math.PI * f(i / 16000) / 16000; return 9000 * (Math.sin(ph) + 0.4 * Math.sin(2 * ph)); }); };
  const flat = tone(3, () => 130), wide = tone(3, t => 260 * 2 ** (Math.sin(t * 5) * 0.4)); // plano · sube y baja mucho (voz aguda)
  const t45 = 'a'.repeat(45);
  const a = speechStyle(flat, t45, 15), b = speechStyle(wide, t45, 15);
  assert.ok(a.lively < 0.15 && b.lively > 0.6, JSON.stringify([a, b]));
  assert.ok(Math.abs(a.speed - 1) < 0.05);
  assert.strictEqual(speechStyle(flat, 'a'.repeat(70), 15).speed, 1.15);
  assert.strictEqual(speechStyle(flat, 'a'.repeat(25), 15).speed, 0.85);
  const { stabilityFor } = require('../tts');
  assert.deepStrictEqual([0.1, 0.4, 0.7, 1].map(stabilityFor), [0.6, 0.6, 0.49, 0.38], 'normal = la voz elegida, sin cambios');
  const r = JSON.parse(require('../tts').buildElevenRequest({ elevenKey: 'k', ttsLang: 'es', voiceStability: 0.4, voiceSpeed: 1.1 }, 'hola').init.body);
  assert.deepStrictEqual([r.voice_settings.stability, r.voice_settings.speed, r.language_code], [0.4, 1.1, 'es']);
});

test('Eco por sonido: reconoce lo que ya sonó aunque vuelva bajito, y no confunde a otra persona', () => {
  const { EchoGuard } = require('../renderer/echo');
  // «Voces» sintéticas: sílabas con tono, fuerza y duración propias.
  const speak = (seed, secs) => { let r = seed; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647); const out = []; while (out.length < secs * 16000) { const n = Math.round((0.08 + rnd() * 0.18) * 16000), f = 110 + rnd() * 160, k = 3 + Math.floor(rnd() * 9), a = 2000 + rnd() * 7000; for (let i = 0; i < n; i++) { let v = 0; for (let h = 1; h <= 14; h++) v += Math.sin(2 * Math.PI * f * h * i / 16000) / (1 + Math.abs(h - k)); out.push(v * a * Math.sin(Math.PI * i / n) / 2); } for (let i = 0; i < rnd() * 1200; i++) out.push(0); } return Int16Array.from(out); };
  const a = speak(7, 4), b = speak(99, 4), g = new EchoGuard();
  g.add('mia', a);
  const back = a.map((v, i) => 0.3 * v + 0.12 * (a[i - 900] || 0) + ((i * 7919) % 200 - 100));
  assert.strictEqual((g.check(back) || {}).kind, 'mia');
  assert.strictEqual(g.check(b), null);
  assert.strictEqual(g.check(a.slice(0, 4000)), null, 'muy corto: no se juzga');
});
