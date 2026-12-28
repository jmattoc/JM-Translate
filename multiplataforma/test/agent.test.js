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
