const test = require('node:test'), assert = require('node:assert');
const { splitSentences, cleanTags, plain, buildAgentRequest } = require('../agent');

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
