// Cambia el micrófono predeterminado del sistema al micrófono virtual mientras «Mi voz» está activa,
// y lo devuelve al apagarla. Así Meet, Teams, WhatsApp o Zoom (con su micrófono en «Predeterminado»)
// reciben tu voz en inglés sin tocar nada en cada app.
// macOS: usa SwitchAudioSource (brew install switchaudio-osx). Si falta, lo instala con Homebrew.
const fs = require('fs');
const { execFile, execFileSync } = require('child_process');

const VIRTUAL_RE = /ideashare|blackhole|cable output|vb-audio/i;
const BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

const run = (bin, args, timeout = 8000) => new Promise(resolve => {
  execFile(bin, args, { timeout }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || '').trim(), err: err ? String(stderr || err.message).trim() : '' }));
});

const findBin = name => BIN_DIRS.map(d => `${d}/${name}`).find(p => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } });

// Elige el micrófono virtual: el que se parezca a la salida elegida en «Mi voz»; si no, el primero conocido.
function pickVirtual(inputs, hint) {
  const clean = s => String(s || '').replace(/\s*\(.*\)$/, '').trim().toLowerCase();
  const h = clean(hint);
  return (h && inputs.find(n => n.toLowerCase() === h)) || inputs.find(n => VIRTUAL_RE.test(n)) || null;
}

let installing = null;
async function ensureBin(log) {
  if (process.platform !== 'darwin') return null;
  let bin = findBin('SwitchAudioSource');
  if (bin) return bin;
  const brew = findBin('brew');
  if (!brew) return null;
  if (!installing) {
    log('SYSMIC instalando switchaudio-osx con Homebrew…');
    installing = run(brew, ['install', 'switchaudio-osx'], 300000).then(r => { log('SYSMIC instalación ' + (r.ok ? 'ok' : 'error ' + r.err.slice(0, 200))); installing = null; });
  }
  await installing;
  return findBin('SwitchAudioSource');
}

// Activa el micrófono virtual como predeterminado. Devuelve { ok, previous, virtual, error }.
async function useVirtual(hint, log = () => {}) {
  if (process.platform !== 'darwin') return { ok: false, error: 'solo-mac' };
  const bin = await ensureBin(log);
  if (!bin) return { ok: false, error: 'No encontré SwitchAudioSource ni Homebrew para instalarlo.' };
  const cur = await run(bin, ['-c', '-t', 'input']);
  const list = await run(bin, ['-a', '-t', 'input']);
  const inputs = list.out.split('\n').map(s => s.trim()).filter(Boolean);
  const virtual = pickVirtual(inputs, hint);
  if (!virtual) return { ok: false, error: 'No hay micrófono virtual (IdeaShare/BlackHole) en la lista: ' + inputs.join(', ') };
  // Solo se guarda como «anterior» un micrófono real que esté en la lista (nunca el virtual ni un nombre ilegible).
  const previous = (!VIRTUAL_RE.test(cur.out) && inputs.includes(cur.out)) ? cur.out : null;
  if (cur.out !== virtual) {
    const r = await run(bin, ['-s', virtual, '-t', 'input']);
    if (!r.ok) return { ok: false, error: r.err };
  }
  log(`SYSMIC predeterminado: ${cur.out} → ${virtual}`);
  return { ok: true, previous, virtual };
}

// Un micrófono real para volver si el guardado ya no existe: el de la Mac primero.
function pickReal(inputs) {
  const real = inputs.filter(n => !VIRTUAL_RE.test(n) && !/teams|zoom|aggregate|agregado/i.test(n));
  return real.find(n => /macbook|built-in|integrado/i.test(n)) || real[0] || null;
}

// Devuelve el micrófono que había antes; si no se puede, uno real (nunca se queda en el virtual).
async function restore(previous, log = () => {}) {
  if (process.platform !== 'darwin') return { ok: true };
  const bin = findBin('SwitchAudioSource');
  if (!bin) return { ok: false, error: 'sin SwitchAudioSource' };
  const cur = (await run(bin, ['-c', '-t', 'input'])).out;
  if (!VIRTUAL_RE.test(cur) && !previous) return { ok: true }; // ya está en uno real
  const inputs = (await run(bin, ['-a', '-t', 'input'])).out.split('\n').map(s => s.trim()).filter(Boolean);
  const target = (previous && inputs.includes(previous)) ? previous : pickReal(inputs);
  if (!target) return { ok: false, error: 'no hay micrófono real' };
  const r = await run(bin, ['-s', target, '-t', 'input']);
  log(`SYSMIC devuelto a ${target} ${r.ok ? 'ok' : 'error ' + r.err}`);
  return r;
}

// Versión síncrona para cuando la app se está cerrando.
function restoreSync(previous) {
  if (process.platform !== 'darwin') return;
  const bin = findBin('SwitchAudioSource');
  if (!bin) return;
  try {
    const sh = args => execFileSync(bin, args, { timeout: 4000, encoding: 'utf8' }).trim();
    if (!VIRTUAL_RE.test(sh(['-c', '-t', 'input']))) return;
    const inputs = sh(['-a', '-t', 'input']).split('\n').map(s => s.trim()).filter(Boolean);
    const target = (previous && inputs.includes(previous)) ? previous : pickReal(inputs);
    if (target) execFileSync(bin, ['-s', target, '-t', 'input'], { timeout: 4000 });
  } catch { /* sin cambios */ }
}

module.exports = { useVirtual, restore, restoreSync, pickVirtual, pickReal, VIRTUAL_RE };
