// Simulación: el reconocedor manda lo que dice el otro por partes (cada ~0,5 s, una palabra más).
// Mientras tu voz en inglés suena, se ve qué hace la app con cada parte: sigue, baja volumen o se calla.
const { classifyInterruption } = require('../renderer/transcript');
const cases = [
  // [lo que dice el otro, lo que DEBERÍA pasar]  sigue | baja | calla
  ['yeah', 'sigue'], ['okay', 'sigue'], ['uh-huh', 'sigue'], ['uh huh', 'sigue'], ['mm-hmm', 'sigue'], ['mhm', 'sigue'],
  ['hmm', 'sigue'], ['aha', 'sigue'], ['a ha', 'sigue'], ['yeah yeah', 'sigue'], ['okay okay', 'sigue'], ['right', 'sigue'],
  ['I see', 'sigue'], ['got it', 'sigue'], ['sure', 'sigue'], ['oh nice', 'sigue'], ['oh really', 'sigue'], ['wow', 'sigue'],
  ['that makes sense', 'sigue'], ['sounds good', 'sigue'], ['I agree', 'sigue'], ['of course', 'sigue'], ['for sure', 'sigue'],
  ['go ahead', 'sigue'], ['go on', 'sigue'], ['no problem', 'sigue'], ['I see what you mean', 'sigue'], ['yes exactly', 'sigue'],
  ['okay perfect', 'sigue'], ['great great', 'sigue'], ['ajá', 'sigue'], ['sí claro', 'sigue'], ['ya ya', 'sigue'], ['ok listo', 'sigue'],
  ['wait', 'calla'], ['sorry', 'calla'], ['hold on', 'calla'], ['sorry to interrupt', 'calla'], ['espera un momento', 'calla'],
  ['what about the budget', 'calla'], ['can you repeat that', 'calla'], ['yeah but the client wants it by Friday', 'calla'],
  ['okay so what is the timeline', 'calla'], ['I have a question', 'calla'], ['how many people are on the team', 'calla'],
  ['no no that is not what I meant', 'calla'], ['sounds good but who will deploy it', 'calla'],
];
const act = k => (k === 'no' ? 'sigue' : k === 'maybe' ? 'baja' : 'calla');
let ok = 0; const bad = [];
for (const [text, want] of cases) {
  const words = text.split(' ');
  let final = 'sigue', when = '', trace = [];
  for (let i = 1; i <= words.length; i++) {
    const part = words.slice(0, i).join(' ');
    const a = act(classifyInterruption(part));
    trace.push(a[0]);
    if (a === 'calla') { final = 'calla'; when = `en «${part}» (${(i * 0.5).toFixed(1)} s)`; break; }
    if (a === 'baja' && final === 'sigue') final = 'baja';
  }
  // «baja» solo baja el volumen un momento: para una muletilla cuenta como seguir hablando
  const good = want === 'calla' ? final === 'calla' : final !== 'calla';
  if (good) ok++; else bad.push(`  ✗ «${text}» → ${final}${when ? ' ' + when : ''} (debía: ${want})`);
  if (process.argv.includes('-v')) console.log(`${good ? '✓' : '✗'} ${text.padEnd(42)} → ${final.padEnd(5)} ${when}  [${trace.join('')}]`);
}
console.log(`Interrupciones: ${ok}/${cases.length} correctas`);
if (bad.length) console.log(bad.join('\n'));
process.exitCode = bad.length ? 1 : 0;
