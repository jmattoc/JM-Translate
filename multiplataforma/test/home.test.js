const test = require('node:test');
const assert = require('node:assert');
const { friendly, setupStep, VIRTUAL_MIC } = require('../renderer/home');
const ai = require('../ai');

test('Guía inicial: pide solo lo que falta', () => {
  assert.strictEqual(setupStep({}, true), 1);
  assert.strictEqual(setupStep({ anthropicKey: 'a' }, true), 1);
  assert.strictEqual(setupStep({ anthropicKey: 'a', elevenKey: 'b' }, false), 2);
  assert.strictEqual(setupStep({ anthropicKey: 'a', elevenKey: 'b' }, true), 0);
  assert.strictEqual(setupStep({ anthropicKey: 'a', elevenKey: 'b', setupSkipMic: true }, false), 0);
  assert.strictEqual(setupStep({ anthropicKey: 'a', ttsProvider: 'openai', openaiKey: 'c' }, true), 0);
  assert.ok(VIRTUAL_MIC.test('BlackHole 2ch (Virtual)') && VIRTUAL_MIC.test('CABLE Input (VB-Audio Virtual Cable)') && !VIRTUAL_MIC.test('MacBook Pro Speakers'));
});
test('Errores en palabras simples', () => {
  assert.match(friendly(new Error("Error invoking remote method 'ai:translate': Error: La API respondió 401: invalid x-api-key")), /clave de Anthropic no es válida/);
  assert.match(friendly('ElevenLabs respondió 401: x'), /clave de ElevenLabs/);
  assert.match(friendly('TypeError: fetch failed'), /internet/);
  assert.strictEqual(friendly('Error: algo raro'), 'algo raro');
});
test('Salida en español: solo se traduce lo que está claramente en inglés', () => {
  for (const t of ['Can you show me the report?', 'We need to finish this today']) assert.ok(ai.looksEnglish(t), t);
  for (const t of ['Hola, ¿cómo están?', 'Vamos a hacer el deploy en producción', 'El backend está listo', 'Sí', 'No me funciona el login']) assert.ok(!ai.looksEnglish(t), t);
});
