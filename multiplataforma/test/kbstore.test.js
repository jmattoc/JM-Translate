const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { KbStore, parseFile, fileNameOf, ctxIdOf } = require('../kbstore');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kb-'));
const ctxs = [{ id: 'general', name: 'General' }, { id: 'calidda', name: 'Cálidda' }, { id: 'contasis', name: 'Contasis' }];

test('nombres de archivo válidos en Windows, Mac y Linux', () => {
  assert.strictEqual(fileNameOf('Cálidda'), 'Cálidda.md');
  assert.strictEqual(fileNameOf('Win: proyecto/2027?'), 'Win proyecto 2027.md');
  assert.strictEqual(fileNameOf('CON'), 'CON_.md');          // reservado en Windows
  assert.strictEqual(fileNameOf('Cliente. '), 'Cliente.md');  // Windows no acepta punto/espacio al final
  assert.strictEqual(ctxIdOf('Cálidda'), 'calidda');
  assert.strictEqual(ctxIdOf('CALIDDA'), 'calidda');          // Mac y Windows no distinguen mayúsculas
  for (const n of ['Cálidda', 'Win: x/y', 'CON', 'a*b|c"d<e>f']) assert.ok(!/[\\/:*?"<>|]/.test(fileNameOf(n).replace(/\.md$/, '')), n);
});

test('guarda un archivo por cliente y lo vuelve a leer igual', () => {
  const dir = tmp(), st = new KbStore(dir);
  const until = new Date(2099, 0, 5, 23, 59, 59, 999).getTime();
  st.save(ctxs, [
    { id: 'a', text: 'Mi correo es jmattomanager@gmail.com', ctx: 'general', source: 'typed' },
    { id: 'b', text: 'Pase a producción el lunes 29', ctx: 'calidda', source: 'meeting', confirmed: false, until },
    { id: 'c', text: 'Daily a las 9', ctx: 'contasis', source: 'voice' },
  ]);
  assert.deepStrictEqual(fs.readdirSync(dir).map(f => f.normalize('NFC')).sort((a, b) => a.localeCompare(b, 'es')), ['Cálidda.md', 'Contasis.md', 'General.md']);
  const txt = fs.readFileSync(path.join(dir, 'Cálidda.md'), 'utf8');
  assert.match(txt, /^# Cálidda/);
  assert.match(txt, /- Pase a producción el lunes 29 <!-- id:b hasta:2099-01-05 de:reunion revisar/);
  const r = new KbStore(dir).load();
  assert.deepStrictEqual(r.contexts.map(c => c.name), ['General', 'Cálidda', 'Contasis']);
  const b = r.notes.find(n => n.id === 'b');
  assert.strictEqual(b.ctx, 'calidda'); assert.strictEqual(b.source, 'meeting'); assert.strictEqual(b.confirmed, false); assert.strictEqual(b.until, until);
  assert.strictEqual(r.notes.find(n => n.id === 'c').source, 'voice');
});

test('archivo editado a mano en Windows (\\r\\n y BOM) y líneas sin datos de la app', () => {
  const p = parseFile('\uFEFF# Win\r\n- Reunión con Win el martes\r\n* otra nota\r\nTexto suelto que no es nota\r\n- <!-- id:x -->\r\n', 'win');
  assert.strictEqual(p.name, 'Win');
  assert.deepStrictEqual(p.notes.map(n => n.text), ['Reunión con Win el martes', 'otra nota']);
  assert.ok(p.notes[0].id.startsWith('h-'));                  // id estable aunque no lo tenga
  assert.strictEqual(parseFile('- Reunión con Win el martes', 'win').notes[0].id, p.notes[0].id);
});

test('no pisa notas que llegaron de otra computadora (Drive) mientras la app estaba abierta', () => {
  const dir = tmp(), st = new KbStore(dir);
  st.save(ctxs, [{ id: 'a', text: 'nota local', ctx: 'calidda' }]);
  st.load();
  // Otra computadora agrega una línea al archivo
  fs.appendFileSync(path.join(dir, 'Cálidda.md'), '- nota que vino de la otra PC <!-- id:z de:voz -->\n');
  assert.strictEqual(st.changedOnDisk(), true);
  // Aquí se agrega otra nota sin haber recargado: se juntan las dos
  const out = st.save(ctxs, [{ id: 'a', text: 'nota local', ctx: 'calidda' }, { id: 'n', text: 'nota nueva aquí', ctx: 'calidda' }]);
  assert.strictEqual(out.merged, 1);
  const texts = new KbStore(dir).load().notes.filter(n => n.ctx === 'calidda').map(n => n.text).sort();
  assert.deepStrictEqual(texts, ['nota local', 'nota nueva aquí', 'nota que vino de la otra PC']);
});

test('borrar una nota sí la borra; borrar un cliente lo manda a .papelera', () => {
  const dir = tmp(), st = new KbStore(dir);
  st.load();
  st.save(ctxs, [{ id: 'a', text: 'uno', ctx: 'contasis' }, { id: 'b', text: 'dos', ctx: 'contasis' }]);
  st.save(ctxs, [{ id: 'a', text: 'uno', ctx: 'contasis' }]);
  assert.deepStrictEqual(new KbStore(dir).load().notes.map(n => n.text), ['uno']);
  st.save(ctxs.filter(c => c.id !== 'contasis'), []);
  assert.ok(!fs.existsSync(path.join(dir, 'Contasis.md')));
  assert.strictEqual(fs.readdirSync(path.join(dir, '.papelera')).length, 1);
  assert.ok(!new KbStore(dir).load().contexts.some(c => c.id === 'contasis'));
});

test('las notas vencidas no se cargan ni se guardan; no escribe si nada cambió', () => {
  const dir = tmp(), st = new KbStore(dir);
  const ayer = Date.now() - 24 * 3600 * 1000;
  st.save(ctxs, [{ id: 'v', text: 'vencida', ctx: 'general', until: ayer }, { id: 'ok', text: 'vigente', ctx: 'general' }]);
  assert.deepStrictEqual(new KbStore(dir).load().notes.map(n => n.text), ['vigente']);
  const f = path.join(dir, 'General.md'), m1 = fs.statSync(f).mtimeMs;
  st.save(ctxs, [{ id: 'ok', text: 'vigente', ctx: 'general' }]);
  assert.strictEqual(fs.statSync(f).mtimeMs, m1); // sin cambios: no toca el archivo (Drive no sincroniza de gusto)
  assert.strictEqual(st.changedOnDisk(), false);
});

test('rutas con espacios y tildes (como «Mi unidad» de Google Drive o «Documentos»)', () => {
  const dir = path.join(tmp(), 'Mi unidad', 'JM Copilot', 'Conocimiento Ñandú');
  const st = new KbStore(dir);
  st.save(ctxs, [{ id: 'a', text: 'hola', ctx: 'calidda' }]);
  assert.strictEqual(new KbStore(dir).load().notes[0].text, 'hola');
});

test('Mac guarda nombres con tildes descompuestas (NFD): se reconoce el mismo cliente', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'Cálidda.md'.normalize('NFD')), '# Cálidda\n- nota mac\n');
  const st = new KbStore(dir);
  const r = st.load();
  assert.strictEqual(r.contexts.find(c => c.id === 'calidda').name, 'Cálidda');
  st.save(ctxs, [...r.notes, { id: 'n', text: 'otra', ctx: 'calidda' }]);
  assert.strictEqual(fs.readdirSync(dir).filter(f => f.normalize('NFC') === 'Cálidda.md').length, 1, 'no crea un segundo archivo');
});
