const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { EngineHost } = require('../engine');

function fake() {
  const made = [];
  const fork = () => { const w = new EventEmitter(); w.sent = []; w.postMessage = m => w.sent.push(m); w.kill = () => { w.killed = true; }; made.push(w); return w; };
  return { made, fork };
}
const ready = (w, ch) => w.emit('message', { type: 'ready', ch, gen: w.sent.filter(m => m.type === 'init' && m.ch === ch).pop().gen });

test('Motor compartido: la reunión y tu micrófono usan un solo proceso y no se mezclan', async () => {
  const { made, fork } = fake(), h = new EngineHost(fork), ellos = [], yo = [];
  const a = h.start('ellos', '/m', {}, m => ellos.push(m)), b = h.start('yo', '/m', {}, m => yo.push(m));
  assert.strictEqual(made.length, 1);
  const w = made[0]; ready(w, 'ellos'); ready(w, 'yo');
  assert.deepStrictEqual([await a, await b], [{ ok: true }, { ok: true }]);
  const gen = ch => w.sent.find(m => m.type === 'init' && m.ch === ch).gen;
  w.emit('message', { type: 'msg', ch: 'yo', gen: gen('yo'), msg: 'hola' });
  w.emit('message', { type: 'msg', ch: 'ellos', gen: gen('ellos'), msg: 'hello' });
  assert.deepStrictEqual([ellos, yo], [['hello'], ['hola']]);
  h.stop('yo');
  w.emit('message', { type: 'msg', ch: 'yo', gen: gen('yo'), msg: 'tarde' });
  assert.deepStrictEqual(yo, ['hola'], 'lo que llega después de apagar se ignora');
  assert.ok(!w.killed, 'la reunión sigue escuchando');
  h.kill();
});

test('Motor compartido: si se cierra, avisa a todos y se puede volver a empezar', async () => {
  const { made, fork } = fake(), h = new EngineHost(fork), errs = [];
  const a = h.start('ellos', '/m', {}, () => {}, e => errs.push(e)); ready(made[0], 'ellos'); await a;
  const b = h.start('yo', '/m', {}, () => {}); const d = h.decode('/m', new ArrayBuffer(2));
  made[0].emit('exit', 9);
  assert.match(errs[0], /se cerró \(9\)/);
  assert.strictEqual((await b).ok, false);
  await assert.rejects(d, /se cerró/);
  const c = h.start('ellos', '/m', {}, () => {}); ready(made[1], 'ellos');
  assert.deepStrictEqual(await c, { ok: true });
  h.kill();
});

test('Motor compartido: sin uso se cierra y devuelve la memoria', async () => {
  const { made, fork } = fake(), h = new EngineHost(fork, { idleMs: 20 });
  const d = h.decode('/m', new ArrayBuffer(2));
  made[0].emit('message', { type: 'decoded', id: made[0].sent[0].id, text: 'listo' });
  assert.strictEqual(await d, 'listo');
  await new Promise(r => { setTimeout(r, 60); });
  assert.ok(made[0].killed);
});

test('Responder por mí: solo cuando te nombran, aunque el reconocedor escriba Xavier', () => {
  const { kbNamed } = require('../renderer/kb');
  for (const t of ['Oye Javier, ¿y cómo está esto?', 'Xavier, can you join?', 'So, Havier, what is the status?', 'What do you think, Matto?']) assert.ok(kbNamed(t, 'Javier Matto'), t);
  for (const t of ['Carlos, ¿cómo va eso?', 'Can you share the numbers?']) assert.ok(!kbNamed(t, 'Javier Matto'), t);
  assert.ok(kbNamed('Can you share the numbers?', ''), 'sin nombre: cualquier pregunta');
});

test('Aprender: lo nuevo reemplaza a la nota vieja solo cuando lo confirmas, y sobrevive al archivo', () => {
  const { kbConfirm } = require('../renderer/kb');
  const { parseFile, renderFile } = require('../kbstore');
  const notes = [{ id: 'a', text: 'El pase es el lunes', source: 'typed', ctx: 'x' }, { id: 'b', text: 'El pase es el jueves', source: 'meeting', confirmed: false, replaces: 'a', ctx: 'x' }];
  const back = parseFile(renderFile({ name: 'X' }, notes), 'x').notes;
  assert.deepStrictEqual(back.map(n => [n.id, n.replaces]), [['a', undefined], ['b', 'a']]);
  const done = kbConfirm(back, ['b']);
  assert.deepStrictEqual(done.map(n => [n.id, n.confirmed, n.replaces]), [['b', true, undefined]]);
  assert.strictEqual(kbConfirm(back, []).length, 2);
});

test('Quién habla: se cambia con la voz encendida, sin reiniciar el motor', async () => {
  const { made, fork } = fake(), h = new EngineHost(fork);
  h.setVoice('yo', { voicePrint: [1] }); // apagado: no hace nada
  const a = h.start('yo', '/m', {}, () => {}); ready(made[0], 'yo'); await a;
  h.setVoice('yo', {}); h.setVoice('yo', { voicePrint: [1, 2], minScore: 0.34 });
  assert.deepStrictEqual(made[0].sent.filter(m => m.type === 'voice').map(m => m.voicePrint), [null, [1, 2]]);
  assert.strictEqual(made.length, 1);
  h.kill();
});

test('Español en vivo: los pedazos cubren toda la voz, sin huecos ni repetidos', () => {
  const { LocalStt } = require('../local-stt');
  const out = [], s = Object.create(LocalStt.prototype);
  Object.assign(s, { live: true, speech: [], speechLen: 0, onMessage: m => out.push(m), decode: () => 'hola a todos' });
  const total = 16000 * 4, wave = Float32Array.from({ length: total }, (_, i) => (i % 30000) / 32768);
  for (let o = 0; o + 512 <= total; o += 512) { s.speech.push(wave.slice(o, o + 512)); s.speechLen += 512; s.livePush(false); }
  s.livePush(true);
  const joined = []; out.forEach(m => joined.push(...m.pcm.subarray(m.ctx)));
  assert.strictEqual(joined.length, s.speechLen);
  assert.ok(joined.every((v, i) => Math.abs(v - Math.round(wave[i] * 32767)) <= 1), 'mismo audio, en orden');
  assert.deepStrictEqual([out[0].first, out[1].first, out.at(-1).pause], [true, false, true]);
});

test('Deepgram en el micrófono: pone sus palabras, en orden; si falla o trae de menos, queda el texto de la computadora', async () => {
  const Real = globalThis.WebSocket, socks = [];
  globalThis.WebSocket = class { constructor() { this.readyState = 1; this.sent = []; socks.push(this); setTimeout(() => this.onopen && this.onopen(), 0); } send(x) { this.sent.push(x); } close() {} };
  try {
    const { MicStream } = require('../deepgram');
    const d = new MicStream('k'), out = [], msg = (t, a, b) => ({ type: 'Results', is_final: true, at: [a * 16000, b * 16000], pcm: 1, channel: { alternatives: [{ transcript: t }] } });
    await new Promise(r => setTimeout(r, 5));
    d.audio(new Int16Array(16000 * 6).buffer);
    const words = l => l.map(([w, s, e]) => ({ word: w, punctuated_word: w, start: s, end: e }));
    const reply = (from_finalize, start, duration, l) => socks[0].onmessage({ data: JSON.stringify({ type: 'Results', is_final: true, from_finalize, start, duration, channel: { alternatives: [{ words: words(l) }] } }) });
    d.handle(msg('ola como estas', 0, 2), m => out.push(m.channel.alternatives[0].transcript));
    d.handle({ type: 'UtteranceEnd' }, m => out.push(m.type));
    setTimeout(() => reply(true, 0, 2, [['Hola,', 0.2, 0.6], ['¿cómo', 0.7, 1], ['estás?', 1, 1.5]]), 30);
    await d.chain;
    assert.deepStrictEqual(out, ['Hola, ¿cómo estás?', 'UtteranceEnd']);
    d.handle(msg('mañana vamos todos al parque', 2.2, 4), m => out.push(m.channel.alternatives[0].transcript));
    setTimeout(() => reply(true, 2, 2, [['mañana', 2.3, 2.8]]), 30);
    await d.chain;
    assert.strictEqual(out[2], 'mañana vamos todos al parque');
    socks[0].readyState = 3;
    d.handle(msg('sin internet también sale', 4.2, 6), m => out.push(m.channel.alternatives[0].transcript));
    await d.chain; d.close();
    assert.strictEqual(out[3], 'sin internet también sale');
  } finally { globalThis.WebSocket = Real; }
});
