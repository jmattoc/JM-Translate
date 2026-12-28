const test = require('node:test'), assert = require('node:assert');
const { nudge, splitSentences, cleanTags, plain, buildAgentRequest } = require('../agent');

test('Asistente: solo pasan las indicaciones permitidas y nada de formato', () => {
  assert.strictEqual(cleanTags('[Laughs] Ya **pues** [baila] claro'), '[laughs] Ya pues claro');
  assert.strictEqual(plain('[laughs] Ya pues. [sighs] Qué día.'), 'Ya pues. Qué día.');
});
test('Asistente: corta en frases completas, sin partir en puntos suspensivos ni dejar una risa suelta', () => {
  assert.deepStrictEqual(splitSentences('[laughs] ¡Ya pues! Mira... te cuento algo. Y lueg'), [['[laughs] ¡Ya pues!', 'Mira... te cuento algo.'], ' Y lueg']);
});
test('Asistente: sabe tus notas, recuerda la charla y es honesto si le preguntan', () => {
  const r = buildAgentRequest({ name: 'Javier', notes: [{ text: 'El proyecto Alfa sale en enero' }], profile: 'Líder .NET', history: [{ role: 'user', content: 'hola' }, { role: 'assistant', content: 'Habla' }], text: '¿Y Alfa?', cue: 'se ríe', model: 'm' });
  assert.match(r.system[0].text, /Alfa sale en enero/); assert.match(r.system[0].text, /Líder \.NET/); assert.match(r.system[0].text, /di la verdad/);
  assert.deepStrictEqual(r.messages.map(m => m.role), ['user', 'assistant', 'user']); assert.strictEqual(r.messages[2].content, '(se ríe) ¿Y Alfa?');
});

test('Asistente: varía la forma de contestar y la indicación no queda en la memoria', () => {
  assert.match(nudge('Hoy salí con mi hija', 0, () => 0.1), /reacción cortita/);
  assert.strictEqual(nudge('¿Qué hora es?', 0, () => 0.9), '');
  const r = buildAgentRequest({ text: 'Hola', hint: 'corto', model: 'm' });
  assert.match(r.messages[0].content, /Indicación interna/); assert.match(r.system[0].text, /¿me entiendes\?/);
});

test('Asistente: espera a quien todavía está pensando', () => {
  const { stillThinking } = require('../renderer/transcript');
  for (const t of ['A ver, eh...', 'Este...', 'Un momento.', 'Cuéntame de...', 'A ver si yo te preguntara, por ejemplo.', 'Entonces...']) assert.ok(stillThinking(t), t);
  for (const t of ['¿Tienes memoria?', 'Háblame de tus padres.', 'Hola.', 'Cuéntame de ti.', 'No, no es para tanto.']) assert.ok(!stillThinking(t), t);
});
test('Asistente: a cada modelo se le pide pensar poco de la forma que acepta', () => {
  assert.strictEqual(buildAgentRequest({ text: 'a', model: 'claude-haiku-5-5' }).thinking.type, 'disabled');
  const r = buildAgentRequest({ text: 'a', model: 'claude-sonnet-5-6' }); assert.strictEqual(r.thinking.type, 'adaptive'); assert.strictEqual(r.output_config.effort, 'low');
});
test('Asistente en una llamada: sabe que habla con otra persona y cuida los datos', () => {
  const r = buildAgentRequest({ text: 'Aló', call: true, model: 'm' });
  assert.match(r.system[0].text, /LLAMADA/); assert.match(r.system[0].text, /No des direcciones/);
  assert.doesNotMatch(buildAgentRequest({ text: 'a', model: 'm' }).system[0].text, /LLAMADA/);
});
test('Asistente: la voz cambia de tono entre turnos y dentro de la respuesta', () => {
  assert.strictEqual(cleanTags('[Deep, low voice] Oye. [quick, excited] ¡Ya sé!'), '[deep, low voice] Oye. [quick, excited] ¡Ya sé!');
  assert.strictEqual(plain('[deep, low voice] Oye.'), 'Oye.');
  assert.match(buildAgentRequest({ text: 'a', model: 'm' }).system[0].text, /no es el mismo del turno anterior/);
});
test('Asistente en una llamada: el primer saludo es corto y siempre avisa', () => {
  const { openerText } = require('../agent');
  assert.match(openerText('Javier', true), /inteligencia artificial.*grabando/); assert.doesNotMatch(openerText('Javier', false), /grabando/);
  assert.ok(plain(openerText('Javier', true)).split(' ').length <= 22);
});
