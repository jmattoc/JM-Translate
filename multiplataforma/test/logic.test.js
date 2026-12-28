const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { dropOverlap, prosodyStyle, TranscriptState, SentenceJoiner, ContinuousChunker, EarlyCommit, deepgramUrl } = require('../renderer/transcript.js');

const res = (text, is_final, speech_final = false) => ({ type: 'Results', is_final, speech_final, channel: { alternatives: [{ transcript: text }] } });

test('interim, final y fin de turno con UtteranceEnd', () => {
  const s = new TranscriptState();
  assert.deepStrictEqual(s.handle(res('Tell me', false)), [{ type: 'interim', text: 'Tell me' }]);
  assert.deepStrictEqual(s.handle(res('Tell me about', true)), [{ type: 'final', text: 'Tell me about' }]);
  assert.deepStrictEqual(s.handle(res('your last project.', true)), [{ type: 'final', text: 'your last project.' }]);
  const ev = s.handle({ type: 'UtteranceEnd' });
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].question, 'Tell me about your last project.');
  assert.deepStrictEqual(ev[0].context, []);
  assert.deepStrictEqual(s.handle({ type: 'UtteranceEnd' }), [], 'sin texto nuevo no hay otro turno');
});

test('speech_final cierra el turno y el contexto guarda lo anterior', () => {
  const s = new TranscriptState();
  s.handle(res('Hi Javier, thanks for joining.', true, true));
  const ev = s.handle(res('Why did you choose Keycloak?', true, true));
  const turn = ev.find(e => e.type === 'turn-end');
  assert.strictEqual(turn.question, 'Why did you choose Keycloak?');
  assert.deepStrictEqual(turn.context, ['Hi Javier, thanks for joining.']);
  assert.deepStrictEqual(s.handle(res('', true, true)), [], 'resultado vacío sin pendiente');
});

test('responder ya: toma lo dicho aunque no haya pausa', () => {
  const s = new TranscriptState();
  s.handle(res('Tell me about a time', true));
  s.pendingQuestion = (s.pendingQuestion + ' ' + 'you had a conflict').trim(); // lo que hace answerNow con el texto provisional
  const ev = s._turnEnd();
  assert.strictEqual(ev[0].question, 'Tell me about a time you had a conflict');
  assert.deepStrictEqual(s._turnEnd(), []);
});

test('URL de Deepgram con parámetros de streaming', () => {
  const u = new URL(deepgramUrl());
  assert.strictEqual(u.host, 'api.deepgram.com');
  assert.strictEqual(u.searchParams.get('sample_rate'), '16000');
  assert.strictEqual(u.searchParams.get('interim_results'), 'true');
  assert.strictEqual(u.searchParams.get('utterance_end_ms'), '1000');
});

test('copiloto en streaming, traducción y preparación contra una API simulada', async () => {
  const seen = [];
  const server = http.createServer((req, resp) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      const r = JSON.parse(body);
      seen.push({ key: req.headers['x-api-key'], ver: req.headers['anthropic-version'], r });
      const sys = r.system.map ? r.system.map(b => b.text).join('') : r.system;
      let text;
      if (sys.includes('30 questions')) text = 'Here: [{"q":"Tell me about yourself","qes":"Háblame de ti","en":"I am a Tech Lead.","pron":"ai am a TEK lid","es":"Soy Tech Lead."}]';
      else if (sys.includes('PROFILE')) text = 'KEYS: team of ten → Contasis\nEN: I lead a team of ten people.\nPRON: ai lid a tim ov ten PI-pol\nES: Lidero un equipo de diez personas.\nHINT: tamaño del equipo';
      else text = 'Cuéntame de tu último proyecto.';
      if (r.stream) {
        resp.writeHead(200, { 'content-type': 'text/event-stream' });
        for (let i = 0; i < text.length; i += 7) {
          resp.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 7) } })}\n\n`);
        }
        resp.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
      } else {
        resp.end(JSON.stringify({ content: [{ type: 'text', text }] }));
      }
    });
  });
  await new Promise(r => server.listen(0, r));
  process.env.JMC_ANTHROPIC_URL = `http://127.0.0.1:${server.address().port}`;
  delete require.cache[require.resolve('../ai.js')];
  const ai = require('../ai.js');
  const cfg = { anthropicKey: 'k', model: 'claude-haiku-5-5', profile: 'Tech Lead at Contasis, team of 10.', job: 'Tech Lead .NET AWS' };

  const partials = [];
  const c = await ai.copilot(cfg, 'How big is your team?', ['Hello'], p => partials.push(p));
  assert.strictEqual(c.en, 'I lead a team of ten people.');
  assert.strictEqual(c.pron, 'ai lid a tim ov ten PI-pol');
  assert.strictEqual(c.es, 'Lidero un equipo de diez personas.');
  assert.strictEqual(c.hint, 'tamaño del equipo');
  assert.strictEqual(c.keys, 'team of ten → Contasis');
  assert.ok(partials.length > 3, 'llegó en varios trozos');
  assert.ok(partials.some(p => p.en && p.en.length < c.en.length), 'el inglés se vio a medias antes de terminar');
  const sys = seen[0].r.system[0];
  assert.ok(sys.text.includes('PROFILE:\nTech Lead at Contasis') && sys.text.includes('TARGET JOB:\nTech Lead .NET AWS'));
  assert.deepStrictEqual(sys.cache_control, { type: 'ephemeral' });
  assert.match(seen[0].r.messages[0].content, /- Hello[\s\S]*Interviewer now: How big is your team\?/);
  assert.strictEqual(seen[0].key, 'k');
  assert.strictEqual(seen[0].ver, '2023-06-01');

  assert.strictEqual(await ai.translate(cfg, 'Tell me about your last project.'), 'Cuéntame de tu último proyecto.');
  const prep = await ai.prepare(cfg);
  assert.strictEqual(prep.length, 1);
  assert.strictEqual(prep[0].qes, 'Háblame de ti');
  await assert.rejects(ai.copilot({ ...cfg, anthropicKey: '' }, 'x', []), /Falta la clave/);
  server.close();
});

test('lectura de la respuesta: completa, a medias, SKIP y sin formato', () => {
  const { parseCopilotReply } = require('../ai.js');
  assert.deepStrictEqual(parseCopilotReply('KEYS: hi → hello\nEN: Hi there.\nPRON: jai der\nES: Hola.\nHINT: saludo'), { keys: 'hi → hello', en: 'Hi there.', pron: 'jai der', es: 'Hola.', hint: 'saludo', skip: false });
  assert.deepStrictEqual(parseCopilotReply('KEYS: one → tw'), { keys: 'one → tw', en: '', pron: '', es: '', hint: '', skip: false });
  assert.deepStrictEqual(parseCopilotReply('KEYS: a\nEN: I have mor'), { keys: 'a', en: 'I have mor', pron: '', es: '', hint: '', skip: false });
  assert.strictEqual(parseCopilotReply('SKIP').skip, true);
  assert.strictEqual(parseCopilotReply('Just text').en, 'Just text');
});

test('comparación de palabras para el entrenador', () => {
  const { compareWords } = require('../ai.js');
  const r = compareWords('I have more than 13 years of experience.', 'i have more then 13 years of experience');
  assert.strictEqual(r.score, 88);
  assert.deepStrictEqual(r.words.filter(w => !w.ok).map(w => w.w), ['than']);
  assert.strictEqual(compareWords('Hello team', '').score, 0);
});

test('teleprompter: exige el código y envía la respuesta al celular', async () => {
  const { PhoneServer } = require('../phone.js');
  const ps = new PhoneServer(0);
  ps.port = 0;
  await new Promise(r => { ps.start().then(r); });
  const port = ps.server.address().port;
  const bad = await fetch(`http://127.0.0.1:${port}/?t=nope`);
  assert.strictEqual(bad.status, 403);
  const page = await fetch(`http://127.0.0.1:${port}/?t=${ps.token}`);
  assert.match(await page.text(), /EventSource/);
  const ctrl = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/events?t=${ps.token}`, { signal: ctrl.signal });
  const reader = res.body.getReader();
  await new Promise(r => setTimeout(r, 50));
  ps.push({ en: 'I lead a team of ten people.' });
  let got = '';
  while (!got.includes('ten people')) got += new TextDecoder().decode((await reader.read()).value);
  assert.match(got, /data: \{"en":"I lead a team of ten people\."\}/);
  ctrl.abort();
  ps.stop();
});

test('resumen y corrección contra una API simulada', async () => {
  const server = http.createServer((req, resp) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      const r = JSON.parse(body);
      const sys = Array.isArray(r.system) ? r.system.map(b => b.text).join('') : r.system;
      const text = sys.includes('pronunciation and speaking coach')
        ? 'SCORE: 72\nES: Bien. Repite "experience": ex-PI-rien-s.\nBETTER: I have thirteen years of experience.'
        : '## Qué te preguntaron\n- Tell me about yourself';
      if (r.stream) {
        resp.writeHead(200, { 'content-type': 'text/event-stream' });
        resp.end(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } })}\n\n`);
      } else resp.end(JSON.stringify({ content: [{ type: 'text', text }] }));
    });
  });
  await new Promise(r => server.listen(0, r));
  process.env.JMC_ANTHROPIC_URL = `http://127.0.0.1:${server.address().port}`;
  delete require.cache[require.resolve('../ai.js')];
  const ai = require('../ai.js');
  const cfg = { anthropicKey: 'k', model: 'm', profile: 'p' };
  assert.match(await ai.summarize(cfg, { heard: ['Tell me about yourself'], answers: [] }), /Qué te preguntaron/);
  const fb = await ai.feedback(cfg, 'Experience?', 'I have 13 years.', 'i have tirtin years');
  assert.deepStrictEqual(fb, { score: 72, es: 'Bien. Repite "experience": ex-PI-rien-s.', better: 'I have thirteen years of experience.' });
  server.close();
});

test('mi voz: junta trozos cortados hasta tener la frase completa', () => {
  const j = new SentenceJoiner(12);
  assert.strictEqual(j.add('Trabajé cinco años con'), null);
  assert.strictEqual(j.pending, 'Trabajé cinco años con');
  assert.strictEqual(j.add('.NET y AWS.'), 'Trabajé cinco años con .NET y AWS.');
  assert.strictEqual(j.pending, '');
  assert.strictEqual(j.add('¿Me escuchan bien?'), '¿Me escuchan bien?');
  assert.strictEqual(j.add('   '), null);
  assert.strictEqual(j.add('uno dos tres cuatro cinco seis'), null);
  assert.strictEqual(j.add('siete ocho nueve diez once doce'), 'uno dos tres cuatro cinco seis siete ocho nueve diez once doce');
  assert.strictEqual(j.add('y luego migramos la base'), null);
  assert.strictEqual(j.flush(), 'y luego migramos la base');
  assert.strictEqual(j.flush(), null);
});

test('modo continuo: envía cada pedazo que se entiende solo, espera si queda colgando', () => {
  const c = new ContinuousChunker();
  assert.strictEqual(c.add('ayer configuramos el servidor'), 'ayer configuramos el servidor');
  assert.strictEqual(c.add('el servidor que'), null);                 // colgando: falta el resto
  assert.strictEqual(c.add('configuramos ayer'), 'el servidor que configuramos ayer');
  assert.strictEqual(c.add('porque'), null);
  assert.strictEqual(c.add('no responde.'), 'porque no responde.');
  assert.strictEqual(c.add('hola,'), null);                           // muy corto: se junta con lo que sigue
  assert.strictEqual(c.add('sí'), null);
  assert.strictEqual(c.flush(), 'hola, sí');                           // (el temporizador corto lo envía)
  assert.strictEqual(c.add('les comento que el despliegue,'), 'les comento que el despliegue,'); // coma con idea completa
  assert.ok(ContinuousChunker.dangling('trabajamos con'));
  assert.ok(!ContinuousChunker.dangling('trabajamos con AWS'));
  assert.ok(!ContinuousChunker.dangling('pero,'));
  const long = new ContinuousChunker(4, 6);
  assert.strictEqual(long.add('uno dos tres cuatro cinco de'), 'uno dos tres cuatro cinco de'); // tope de palabras
});

test('modo continuo: envía temprano lo seguro mientras sigues hablando, y al final solo lo que faltaba', () => {
  const e = new EarlyCommit();
  assert.strictEqual(e.interim('ayer en la noche configuramos'), null);                 // primera vez: nada es seguro aún
  assert.strictEqual(e.interim('ayer en la noche configuramos el servidor de'), 'ayer en la noche configuramos'); // repetido = seguro
  assert.strictEqual(e.interim('ayer en la noche configuramos el servidor de producción y'), null); // poco nuevo
  assert.strictEqual(e.final('Ayer en la noche configuramos el servidor de producción y no respondía.'), 'el servidor de producción y no respondía.');
  assert.strictEqual(e.final('Hola a todos.'), 'Hola a todos.');                        // sin envío temprano: todo
  const d = new EarlyCommit();
  d.interim('les comento que el despliegue de');
  assert.strictEqual(d.interim('les comento que el despliegue de hoy salió bien'), 'les comento que el despliegue'); // no deja «de» colgando
});

test('solo mi voz: con huella guardada, otra voz no se traduce', () => {
  const { LocalStt, cosine } = require('../local-stt');
  // motor falso: el «embedding» es el primer valor del audio (1 = tú, -1 = otra persona)
  const fake = {
    OfflineRecognizer: class { createStream() { return { acceptWaveform() {} }; } decode() {} getResult() { return { text: 'hola equipo' }; } },
    Vad: class {},
    SpeakerEmbeddingExtractor: class { createStream() { const s = { acceptWaveform: o => { s.v = o.samples[0]; }, inputFinished() {} }; return s; } compute(s) { return [s.v, 1]; } },
  };
  const out = [];
  const stt = new LocalStt('/no', m => out.push(m), fake, { voicePrint: [1, 1], minScore: 0.5 });
  const me = stt.isMe(new Float32Array(16000).fill(1));
  const other = stt.isMe(new Float32Array(16000).fill(-1));
  assert.strictEqual(me.me, true);
  assert.strictEqual(other.me, false);
  assert.strictEqual(stt.isMe(new Float32Array(3000).fill(-1)), null); // muy corto: no se juzga
  assert.strictEqual(new LocalStt('/no', () => {}, fake, {}).isMe(new Float32Array(16000)), null); // sin huella: todo pasa
  assert.ok(Math.abs(cosine([1, 0], [1, 0]) - 1) < 1e-9);
});

test('tu forma de hablar: rápido/lento cambia un poco la velocidad; el tono elegido se mantiene', () => {
  let r = prosodyStyle({ wps: 3, db: -25, secs: 2 }, null, 'calm');
  assert.deepStrictEqual([r.speed, r.tone], [1, 'calm']);                 // primera frase: es tu forma normal
  let base = r.base;
  for (let i = 0; i < 5; i++) base = prosodyStyle({ wps: 3, db: -25, secs: 2 }, base, 'normal').base;
  r = prosodyStyle({ wps: 4.5, db: -25, secs: 2 }, base, 'normal');
  assert.ok(r.speed > 1.03 && r.speed <= 1.06, 'un poco más rápido');
  assert.strictEqual(r.tone, 'normal');
  r = prosodyStyle({ wps: 2, db: -33, secs: 2 }, base, 'normal');
  assert.ok(r.speed < 1, 'más pausado');
  assert.strictEqual(r.tone, 'normal');                                     // el tono no salta entre pedazos
  r = prosodyStyle({ wps: 3, db: -17, secs: 2 }, base, 'normal');
  assert.strictEqual(r.tone, 'normal');
  assert.strictEqual(prosodyStyle({ wps: 3, db: -20, secs: 0.3 }, base, 'calm').speed, 1); // tramo muy corto: no se ajusta
});

test('medir cómo hablaste: palabras por segundo y volumen', () => {
  const { prosody } = require('../local-stt');
  const p = prosody(new Float32Array(32000).fill(0.1), 'uno dos tres cuatro');
  assert.strictEqual(p.wps, 2);
  assert.strictEqual(p.db, -20);
  assert.strictEqual(p.secs, 2);
});

test('risa y sonidos sin palabras: pasan tal cual, no se traducen', () => {
  const { isNonSpeech } = require('../local-stt');
  for (const t of ['', 'jajaja', 'Jaja, ja.', 'haha', 'Ha ha ha!', 'mmm', 'Hmm.', 'ah', 'Oh.', 'eh', 'jejeje', 'mhm'])
    assert.ok(isNonSpeech(t), 'debería pasar: ' + t);
  for (const t of ['ja, está bien', 'hola', 'oh, qué bueno', 'ya', 'hay que ver', 'me', 'mal'])
    assert.ok(!isNonSpeech(t), 'debería traducirse: ' + t);
});

test('risa detectada por el sonido: pasa sola o después de tu frase traducida', () => {
  const { LocalStt } = require('../local-stt');
  const out = [];
  const fake = {
    OfflineRecognizer: class { createStream() { return { acceptWaveform() {} }; } decode() {} getResult() { return { text: 'qué bueno' }; } },
    Vad: class { constructor() { this.q = []; } isEmpty() { return !this.q.length; } front() { return this.q[0]; } pop() { this.q.shift(); } },
    AudioTagging: class { createStream() { const s = { acceptWaveform: o => { s.n = o.samples.length; s.v = o.samples[0]; } }; return s; } compute(s) { return [{ name: s.v > 0.5 ? 'Laughter' : 'Speech', prob: 0.9 }]; } },
  };
  const stt = new LocalStt('/no', m => out.push(m), fake, { passNonSpeech: true });
  stt.laugh = { score: x => (x[0] > 0.5 ? 0.9 : x[x.length - 1] > 0.5 ? 0.6 : 0.1), region: x => [Math.floor(x.length * 0.6), x.length] };
  // palabras + risa al final: se traduce «qué bueno» y la risa va después
  const seg = new Float32Array(32000).fill(0.1); seg.fill(0.9, 20000);
  stt.vad.q.push({ samples: seg });
  stt.flushSegments();
  assert.deepStrictEqual(out.map(m => m.type), ['Results', 'NonSpeech']);
  assert.strictEqual(out[1].where, 'despues');
  assert.ok(out[0].laughing);
});

test('solo mi voz: una voz ya descartada (celular, tele) no vuelve a colarse aunque se parezca', () => {
  const { LocalStt } = require('../local-stt');
  // «embedding» = [x, y] según el primer valor del audio: 1 = tú, -1 = celular claro, 0.5 = celular parecido a ti
  const emb = v => (v > 0.9 ? [1, 0] : v < -0.9 ? [0, 1] : [0.55, 0.835]);
  const fake = {
    OfflineRecognizer: class { createStream() { return { acceptWaveform() {} }; } decode() {} getResult() { return { text: 'hola' }; } },
    Vad: class {},
    SpeakerEmbeddingExtractor: class { createStream() { const s = { acceptWaveform: o => { s.v = o.samples[0]; }, inputFinished() {} }; return s; } compute(s) { return emb(s.v); } },
  };
  const stt = new LocalStt('/no', () => {}, fake, { voicePrint: [1, 0], minScore: 0.34 });
  assert.strictEqual(stt.isMe(new Float32Array(16000).fill(1)).me, true);
  assert.strictEqual(stt.isMe(new Float32Array(16000).fill(-1)).me, false);     // el celular, claro: se aprende
  const r = stt.isMe(new Float32Array(16000).fill(0.5));                         // el celular de nuevo, pero parecido a ti (0.55)
  assert.strictEqual(r.me, false, 'se parece más a la voz del celular que ya conoce');
  assert.strictEqual(stt.isMe(new Float32Array(16000).fill(1)).me, true);       // tú sigues pasando
});

test('no traducir dos veces cuando dos trozos se pisan', () => {
  assert.strictEqual(dropOverlap('¿Qué tal? ¿Cómo va todo?', 'tal cómo va todo? Quisiera saber la cadena'), 'Quisiera saber la cadena');
  assert.strictEqual(dropOverlap('hola equipo', 'buenos días a todos'), 'buenos días a todos');
  assert.strictEqual(dropOverlap('vamos a revisar', 'revisar el código'), 'revisar el código'); // una sola palabra no basta
});

test('Español: idea abierta termina en coma, frase cerrada en punto, y un tramo largo sin comas se corta en buen lugar', () => {
  const { openEnd, EarlyCommit } = require('../renderer/transcript');
  assert.strictEqual(openEnd('Fuimos a la casa de.', null), 'Fuimos a la casa de,');
  assert.strictEqual(openEnd('Fuimos a la casa ayer.', null), 'Fuimos a la casa ayer.');
  assert.strictEqual(openEnd('Fuimos a la casa ayer.', null, true), 'Fuimos a la casa ayer,');
  assert.strictEqual(openEnd('¿Vienes?', null), '¿Vienes?');
  const c = new EarlyCommit(), t = 'mi abuela cocinaba arroz con pollo todos los domingos por la tarde y mi abuelo contaba historias de cuando trabajaba';
  assert.strictEqual(c.clause(t), null);
  assert.strictEqual(c.clause(t), 'mi abuela cocinaba arroz con pollo todos los domingos por la tarde');
  assert.strictEqual(c.final(t + ' en el puerto.'), 'y mi abuelo contaba historias de cuando trabajaba en el puerto.');
});

test('EarlyCommit: si el texto final cambia palabras, no repite ni pierde lo que falta', () => {
  const { EarlyCommit } = require('../renderer/transcript');
  const run = (sent, fin) => { const c = new EarlyCommit(); c.sentWords = sent.split(' '); c.sent = c.sentWords.length; return c.final(fin); };
  assert.strictEqual(run('¿Qué pasó el jueves, don de mi abuela?', '¿Qué pasó? El jueves, donde mi abuela. Después jugamos a las cartas.'), 'Después jugamos a las cartas.');
  assert.strictEqual(run('porque tenía que llevar unos papeles al colegio', 'que tenía que llevar unos papeles al colegio. Y cuando llegué llovía.'), 'Y cuando llegué llovía.');
  assert.strictEqual(run('hola buenas tardes', 'Hola, buenas tardes.'), null);
  const c = new EarlyCommit(); c.sentWords = 'tenía que llevar unos papeles al colegio'.split(' '); c.sent = 7;
  assert.strictEqual(c.final('tenía que llevar unos papeles', true), null);
  assert.strictEqual(c.final('al colegio y cuando llegué llovía.'), 'y cuando llegué llovía.');
});

test('Voz pareja: el estilo cambia de a poco en una misma idea', () => {
  const { easeStyle } = require('../renderer/transcript');
  let e = { speed: 1, lively: 0.4 };
  e = easeStyle(e, { speed: 0.85, lively: 1 }, true); assert.deepStrictEqual(e, { speed: 0.98, lively: 0.48 });
  e = easeStyle(e, { speed: 1.15, lively: 1 }, false); assert.deepStrictEqual(e, { speed: 1.04, lively: 0.78 });
});
test('Lo que dijo el otro se quita del borde de la frase, solo si el sonido también es eco', () => {
  const { dropHeardEdge } = require('../renderer/transcript');
  const heard = [['hola', 'rachel', 'como', 'estas']];
  assert.strictEqual(dropHeardEdge('Hola, hola, Hola, Rachel, ¿cómo estás?', heard, () => true), 'Hola, hola,');
  assert.strictEqual(dropHeardEdge('Hola, Rachel, ¿cómo estás? Bien, papá.', heard, () => true), 'Bien, papá.');
  assert.strictEqual(dropHeardEdge('Hola, hola, Hola, Rachel, ¿cómo estás?', heard, () => false), 'Hola, hola, Hola, Rachel, ¿cómo estás?');
  assert.strictEqual(dropHeardEdge('Voy a comer pan', heard, () => true), 'Voy a comer pan');
});

test('El entusiasmo se mide contra la propia persona: normal queda como la voz elegida', () => {
  const { ownStyle } = require('../renderer/transcript');
  let base; const say = (span, rate, t = '') => { const r = ownStyle({ span, rate }, base, 15, t); base = r.base; return r.style; };
  for (let i = 0; i < 12; i++) say(13, 15); // una niña: sube y baja mucho siempre
  assert.ok(Math.abs(say(13, 15).lively - 0.4) < 0.08);
  assert.ok(say(18, 15).lively > 0.8, 'más alegre que de costumbre');
  assert.ok(say(13, 20).speed > 1.1, 'más rápido que de costumbre');
  assert.ok(say(13, 11).speed < 0.92);
});

test('Lo que sé: una lista pegada se vuelve varias notas en su grupo', () => {
  const { kbParseList } = require('../renderer/kb');
  assert.deepStrictEqual(kbParseList('# Personal\n\n- Nací en Lima.\n- Tengo tres hijos.\n'), { name: 'Personal', lines: ['Nací en Lima.', 'Tengo tres hijos.'] });
  assert.strictEqual(kbParseList('Hoy no puedo ir a la reunión'), null);
});
