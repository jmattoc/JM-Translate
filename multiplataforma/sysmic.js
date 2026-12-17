// Cambia el micrófono predeterminado del sistema al micrófono virtual mientras «Mi voz» está activa,
// y lo devuelve al apagarla. Así Meet, Teams, WhatsApp o Zoom (con su micrófono en «Predeterminado»)
// reciben tu voz en inglés sin tocar nada en cada app.
// macOS: usa SwitchAudioSource (brew install switchaudio-osx). Si falta, lo instala con Homebrew.
const fs = require('fs');
const { execFile, execFileSync } = require('child_process');
const os = require('os');
const path = require('path');

// «Latido»: mientras «Mi voz» está encendida, la app toca este archivo. Si el micrófono de la Mac queda
// en el virtual y no hay latido reciente, el vigilante lo devuelve a uno real (aunque la app esté cerrada).
const GUARD_DIR = path.join(os.homedir(), '.jm-copilot');
const HEARTBEAT = path.join(GUARD_DIR, 'mivoz.heartbeat');
const GUARD_SCRIPT = path.join(GUARD_DIR, 'mic-guard.sh');
const GUARD_LABEL = 'com.jmcopilot.micguard';
const GUARD_PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', GUARD_LABEL + '.plist');

function beat() { try { fs.mkdirSync(GUARD_DIR, { recursive: true }); fs.writeFileSync(HEARTBEAT, String(Date.now())); } catch { /* sin latido */ } }
function stopBeat() { try { fs.unlinkSync(HEARTBEAT); } catch { /* ya no estaba */ } }

const GUARD_SH = `#!/bin/bash
# Vigilante de JM Copilot: si el micrófono de la Mac quedó en el virtual sin «Mi voz» encendida, lo devuelve.
SAS=/opt/homebrew/bin/SwitchAudioSource; [ -x "$SAS" ] || SAS=/usr/local/bin/SwitchAudioSource; [ -x "$SAS" ] || exit 0
CUR=$("$SAS" -c -t input)
ALL=$("$SAS" -a -t input)
# IdeaShare devuelve su nombre ilegible: si el actual no es un real de la lista, está trabado en el virtual.
if ! echo "$CUR" | grep -qiE 'ideashare|blackhole|cable output|vb-audio'; then
  echo "$ALL" | grep -viE 'ideashare|blackhole|cable output|vb-audio' | grep -qxF "$CUR" && exit 0
fi
HB="$HOME/.jm-copilot/mivoz.heartbeat"
if [ -f "$HB" ]; then AGE=$(( $(date +%s) - $(stat -f %m "$HB") )); [ "$AGE" -lt 45 ] && exit 0; fi
LIST=$(echo "$ALL" | grep -viE 'ideashare|blackhole|cable output|vb-audio|teams|zoom|aggregate|agregado')
REAL=$(echo "$LIST" | grep -iE 'macbook|built-in|integrado' | head -1); [ -z "$REAL" ] && REAL=$(echo "$LIST" | head -1)
[ -n "$REAL" ] && "$SAS" -s "$REAL" -t input >/dev/null && echo "$(date) devuelto a $REAL" >> "$HOME/.jm-copilot/mic-guard.log"
`;

const GUARD_PLIST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${GUARD_LABEL}</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>${GUARD_SCRIPT}</string></array>
  <key>StartInterval</key><integer>20</integer>
  <key>RunAtLoad</key><true/>
</dict></plist>
`;

/** Instala (o actualiza) el vigilante en la Mac: corre cada 20 s, aunque JM Copilot esté cerrado. */
function installGuard(log = () => {}) {
  if (process.platform !== 'darwin') return;
  try {
    fs.mkdirSync(GUARD_DIR, { recursive: true });
    fs.mkdirSync(path.dirname(GUARD_PLIST), { recursive: true });
    const same = (p, c) => { try { return fs.readFileSync(p, 'utf8') === c; } catch { return false; } };
    const changed = !same(GUARD_SCRIPT, GUARD_SH) || !same(GUARD_PLIST, GUARD_PLIST_XML);
    if (changed) {
      fs.writeFileSync(GUARD_SCRIPT, GUARD_SH, { mode: 0o755 });
      fs.writeFileSync(GUARD_PLIST, GUARD_PLIST_XML);
    }
    const uid = process.getuid();
    let loaded = true;
    try { execFileSync('/bin/launchctl', ['print', `gui/${uid}/${GUARD_LABEL}`], { stdio: 'ignore' }); } catch { loaded = false; }
    if (changed && loaded) { try { execFileSync('/bin/launchctl', ['bootout', `gui/${uid}/${GUARD_LABEL}`], { stdio: 'ignore' }); } catch { /* */ } loaded = false; }
    if (!loaded) execFileSync('/bin/launchctl', ['bootstrap', `gui/${uid}`, GUARD_PLIST], { stdio: 'ignore' });
    log(`SYSMIC vigilante ${changed || !loaded ? 'instalado' : 'activo'}`);
  } catch (err) { log('SYSMIC vigilante error ' + err.message); }
}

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

// ¿El micrófono actual es uno real? IdeaShare a veces devuelve su nombre ilegible: si no está en la lista, no es real.
const isRealCurrent = (cur, inputs) => !VIRTUAL_RE.test(cur) && inputs.includes(cur);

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
  const inputs = (await run(bin, ['-a', '-t', 'input'])).out.split('\n').map(s => s.trim()).filter(Boolean);
  if (isRealCurrent(cur, inputs) && !previous) return { ok: true }; // ya está en uno real
  if (isRealCurrent(cur, inputs) && cur === previous) return { ok: true };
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
    const inputs = sh(['-a', '-t', 'input']).split('\n').map(s => s.trim()).filter(Boolean);
    if (isRealCurrent(sh(['-c', '-t', 'input']), inputs)) return;
    const target = (previous && inputs.includes(previous)) ? previous : pickReal(inputs);
    if (target) execFileSync(bin, ['-s', target, '-t', 'input'], { timeout: 4000 });
  } catch { /* sin cambios */ }
}

module.exports = { isRealCurrent, useVirtual, restore, restoreSync, pickVirtual, pickReal, installGuard, beat, stopBeat, GUARD_SH, VIRTUAL_RE };
