const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { TranscriptState, deepgramUrl } = require('../renderer/transcript.js');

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

test('URL de Deepgram con parámetros de streaming', () => {
  const u = new URL(deepgramUrl());
  assert.strictEqual(u.host, 'api.deepgram.com');
  assert.strictEqual(u.searchParams.get('sample_rate'), '16000');
  assert.strictEqual(u.searchParams.get('interim_results'), 'true');
  assert.strictEqual(u.searchParams.get('utterance_end_ms'), '1000');
});

test('copiloto y traducción contra una API simulada', async () => {
  const seen = [];
  const server = http.createServer((req, resp) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      const r = JSON.parse(body);
      seen.push({ key: req.headers['x-api-key'], ver: req.headers['anthropic-version'], r });
      const text = r.system.includes('PROFILE')
        ? 'Sure:\n```json\n{"en":"I lead a team of ten people.","es":"Lidero un equipo de diez personas.","hint":"tamaño del equipo"}\n```'
        : 'Cuéntame de tu último proyecto.';
      resp.end(JSON.stringify({ content: [{ type: 'text', text }] }));
    });
  });
  await new Promise(r => server.listen(0, r));
  process.env.JMC_ANTHROPIC_URL = `http://127.0.0.1:${server.address().port}`;
  delete require.cache[require.resolve('../ai.js')];
  const ai = require('../ai.js');
  const cfg = { anthropicKey: 'k', model: 'claude-haiku-5-5', profile: 'Tech Lead at Contasis, team of 10.' };

  const c = await ai.copilot(cfg, 'How big is your team?', ['Hello']);
  assert.strictEqual(c.en, 'I lead a team of ten people.');
  assert.strictEqual(c.hint, 'tamaño del equipo');
  assert.ok(seen[0].r.system.endsWith('Tech Lead at Contasis, team of 10.'));
  assert.match(seen[0].r.messages[0].content, /- Hello[\s\S]*Interviewer now: How big is your team\?/);
  assert.strictEqual(seen[0].key, 'k');
  assert.strictEqual(seen[0].ver, '2023-06-01');

  assert.strictEqual(await ai.translate(cfg, 'Tell me about your last project.'), 'Cuéntame de tu último proyecto.');
  await assert.rejects(ai.copilot({ ...cfg, anthropicKey: '' }, 'x', []), /Falta la clave/);
  server.close();
});

test('respuesta sin JSON se muestra igual', () => {
  const { parseCopilotReply } = require('../ai.js');
  assert.deepStrictEqual(parseCopilotReply('Just text'), { en: 'Just text', es: '', pron: '', hint: '', skip: false });
  assert.strictEqual(parseCopilotReply('{"skip": true}').skip, true);
});
