// «🧠 Lo que sé» en archivos: un archivo de texto por cliente (General.md, Cálidda.md, Contasis.md…) en una carpeta
// que tú eliges. Si esa carpeta está en Google Drive para escritorio, OneDrive o Dropbox, se sincroniza sola entre
// tus computadoras (Mac, Windows o Linux) y se puede compartir con tu equipo. También puede ser una carpeta de Git.
//
// Formato (se puede editar a mano con cualquier editor; una nota por línea que empieza con «- »):
//   # Cálidda
//   - El pase a producción quedó para el lunes 29 de diciembre. <!-- id:k3x9 hasta:2026-12-29 de:reunion revisar -->
//   - Una nota escrita a mano también vale, sin nada más.
// Lo que va entre <!-- --> es para la app: id, hasta cuándo vale, de dónde vino y si falta revisarla.

const fs = require('fs');
const path = require('path');

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i; // nombres prohibidos en Windows
const TRASH = '.papelera';

/** Id estable de un cliente a partir del nombre: «Cálidda» → «calidda». Igual en Mac y Windows (no distinguen mayúsculas). */
function ctxIdOf(name) {
  const id = String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return id || 'general';
}

/** Nombre de archivo válido en cualquier sistema: sin \ / : * ? " < > |, sin punto o espacio al final, sin nombres reservados. */
function fileNameOf(name) {
  let base = String(name || 'General').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (!base) base = 'Cliente';
  if (RESERVED.test(base)) base += '_';
  if (base.length > 80) base = base.slice(0, 80).trim();
  return base + '.md';
}

const day = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const SRC_OUT = { meeting: 'reunion', voice: 'voz', typed: 'escrito' };
const SRC_IN = { reunion: 'meeting', voz: 'voice', escrito: 'typed' };

function noteLine(n) {
  const meta = [`id:${n.id}`];
  if (n.until) meta.push(`hasta:${day(n.until)}`);
  if (n.source && SRC_OUT[n.source]) meta.push(`de:${SRC_OUT[n.source]}`);
  if (n.source === 'meeting' && !n.confirmed) { meta.push('revisar'); if (n.replaces) meta.push(`reemplaza:${n.replaces}`); }
  if (n.at) meta.push(`el:${day(n.at)}`);
  const text = String(n.text || '').replace(/\r?\n+/g, ' ').replace(/<!--|-->/g, '').trim();
  return `- ${text} <!-- ${meta.join(' ')} -->`;
}

/** Convierte el texto de un archivo en notas. Acepta saltos de línea de Windows (\r\n) y BOM. */
function parseFile(text, ctxId) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  let name = null;
  const notes = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!name && /^#\s+/.test(line)) { name = line.replace(/^#\s+/, '').trim(); continue; }
    const m = /^[-*•]\s+(.*)$/.exec(line);
    if (!m) continue;
    let body = m[1];
    const meta = {};
    const c = /<!--(.*?)-->\s*$/.exec(body);
    if (c) {
      body = body.slice(0, c.index);
      for (const tok of c[1].trim().split(/\s+/)) { const i = tok.indexOf(':'); if (i > 0) meta[tok.slice(0, i)] = tok.slice(i + 1); else if (tok) meta[tok] = true; }
    }
    const textN = body.trim();
    if (!textN) continue;
    let until = null;
    if (meta.hasta && /^\d{4}-\d{2}-\d{2}$/.test(meta.hasta)) { const [y, mo, d] = meta.hasta.split('-').map(Number); until = new Date(y, mo - 1, d, 23, 59, 59, 999).getTime(); }
    let at = null;
    if (meta.el && /^\d{4}-\d{2}-\d{2}$/.test(meta.el)) { const [y, mo, d] = meta.el.split('-').map(Number); at = new Date(y, mo - 1, d, 12).getTime(); }
    const source = SRC_IN[meta.de] || 'typed';
    notes.push({ id: meta.id || 'h-' + hash(ctxId + '|' + textN), text: textN, until, at, source, confirmed: source === 'meeting' ? !meta.revisar : undefined, ctx: ctxId, ...(meta.revisar && meta.reemplaza ? { replaces: meta.reemplaza } : {}) });
  }
  return { name, notes };
}

function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); }

function renderFile(ctx, notes) {
  const head = `# ${ctx.name}\n<!-- JM Copilot · «Lo que sé» de ${ctx.name}. Una nota por línea que empieza con «- ». Puedes editar este archivo a mano. -->\n\n`;
  return head + notes.map(noteLine).join('\n') + (notes.length ? '\n' : '');
}

/** Escribe sin dejar el archivo a medias (archivo temporal + renombrar). Si Drive o un antivirus lo tienen tomado (Windows), reintenta y si no, escribe directo. */
function writeSafe(file, text) {
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, text, 'utf8');
  for (let i = 0; i < 3; i++) {
    try { fs.renameSync(tmp, file); return; } catch (err) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err.code) || i === 2) {
        try { fs.writeFileSync(file, text, 'utf8'); } finally { try { fs.unlinkSync(tmp); } catch { /* */ } }
        return;
      }
      const until = Date.now() + 60; while (Date.now() < until) { /* espera corta */ }
    }
  }
}

class KbStore {
  constructor(dir) { this.setDir(dir); }
  setDir(dir) { this.dir = dir; this.known = new Map(); this.sigs = new Map(); }

  _list() {
    try { return fs.readdirSync(this.dir).filter(f => /\.md$/i.test(f) && !f.startsWith('.') && !/\.tmp-/.test(f)); } catch { return []; }
  }

  /** Lee toda la carpeta: clientes y notas. Las notas vencidas no se cargan. */
  load(now = Date.now()) {
    fs.mkdirSync(this.dir, { recursive: true });
    const contexts = [], notes = [];
    const seen = new Set();
    for (const f of this._list()) {
      const file = path.join(this.dir, f);
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
      const fromFile = f.replace(/\.md$/i, '');
      const id = ctxIdOf(fromFile);
      if (seen.has(id)) continue; // mismo cliente en dos archivos (p. ej. «calidda.md» y «Cálidda.md»): se usa el primero
      seen.add(id);
      const p = parseFile(text, id);
      contexts.push({ id, name: id === 'general' ? 'General' : (p.name || fromFile), file: f });
      this.known.set(id, new Set(p.notes.map(n => n.id)));
      this.sigs.set(id, this._sig(file));
      notes.push(...p.notes.filter(n => !n.until || n.until > now));
    }
    if (!seen.has('general')) contexts.unshift({ id: 'general', name: 'General', file: 'General.md' });
    contexts.sort((a, b) => (a.id === 'general' ? -1 : b.id === 'general' ? 1 : a.name.localeCompare(b.name, 'es')));
    return { contexts, notes };
  }

  _sig(file) { try { const s = fs.statSync(file); return `${s.mtimeMs}:${s.size}`; } catch { return ''; } }

  /** ¿Algún archivo cambió por fuera (otra computadora vía Drive, o lo editaste a mano)? */
  changedOnDisk() {
    const files = this._list();
    if (files.length !== this.sigs.size) return true;
    for (const f of files) { const id = ctxIdOf(f.replace(/\.md$/i, '')); if (this.sigs.get(id) !== this._sig(path.join(this.dir, f))) return true; }
    return false;
  }

  /**
   * Guarda clientes y notas. Antes de escribir cada archivo lee lo que hay en disco y conserva las notas que llegaron
   * por fuera (otra computadora o a mano) y que esta app todavía no conocía, para no pisarlas.
   * Un cliente borrado no se elimina: su archivo va a la carpeta «.papelera».
   */
  save(contexts, notes, now = Date.now()) {
    fs.mkdirSync(this.dir, { recursive: true });
    const byCtx = new Map();
    for (const c of contexts) byCtx.set(c.id, []);
    if (!byCtx.has('general')) byCtx.set('general', []);
    for (const n of notes) { if (n.until && n.until <= now) continue; const id = byCtx.has(n.ctx || 'general') ? (n.ctx || 'general') : 'general'; byCtx.get(id).push({ ...n, ctx: id }); }
    const existing = new Map(this._list().map(f => [ctxIdOf(f.replace(/\.md$/i, '')), f]));
    const out = { contexts: [], notes: [], merged: 0 };
    for (const [id, list] of byCtx) {
      const ctx = contexts.find(c => c.id === id) || { id, name: 'General' };
      const fname = existing.get(id) || fileNameOf(ctx.name);
      const file = path.join(this.dir, fname);
      let all = list;
      try {
        const disk = parseFile(fs.readFileSync(file, 'utf8'), id).notes;
        const known = this.known.get(id) || new Set();
        const mine = new Set(list.map(n => n.id));
        const extra = disk.filter(n => !known.has(n.id) && !mine.has(n.id) && (!n.until || n.until > now));
        if (extra.length) { all = [...list, ...extra]; out.merged += extra.length; }
      } catch { /* aún no existe */ }
      const text = renderFile(ctx, all);
      let current = null; try { current = fs.readFileSync(file, 'utf8'); } catch { /* */ }
      if (current !== text) writeSafe(file, text);
      this.known.set(id, new Set(all.map(n => n.id)));
      this.sigs.set(id, this._sig(file));
      out.contexts.push({ id, name: ctx.name, file: fname });
      out.notes.push(...all);
    }
    // Clientes que ya no están: a la papelera (no se borra nada para siempre)
    for (const [id, f] of existing) {
      if (byCtx.has(id)) continue;
      const trash = path.join(this.dir, TRASH);
      fs.mkdirSync(trash, { recursive: true });
      const dest = path.join(trash, f.replace(/\.md$/i, '') + ' ' + day(now) + '-' + Date.now().toString(36) + '.md');
      try { fs.renameSync(path.join(this.dir, f), dest); } catch { /* lo tiene tomado otra app: queda donde está */ }
      this.known.delete(id); this.sigs.delete(id);
    }
    return out;
  }
}

module.exports = { KbStore, parseFile, renderFile, fileNameOf, ctxIdOf, noteLine };
