// Un solo proceso y UN solo motor de voz en memoria para todo: la reunión («ellos»), tu micrófono («yo») y el entrenador.
// Antes cada uno cargaba su propia copia (~870 MB de RAM cada una). Se cierra solo cuando nadie lo usa.
const IDLE_MS = 60000; // sin uso: se cierra al minuto y devuelve la memoria

class EngineHost {
  /** fork: función que crea el proceso (utilityProcess.fork en la app; uno simulado en las pruebas). */
  constructor(fork, { idleMs = IDLE_MS } = {}) {
    this.fork = fork; this.idleMs = idleMs;
    this.worker = null; this.channels = new Map(); this.decodes = new Map(); this.seq = 0; this.idle = null;
  }

  _ensure() {
    clearTimeout(this.idle); this.idle = null;
    if (this.worker) return this.worker;
    const w = this.fork();
    this.worker = w;
    w.on('message', m => { if (this.worker === w) this._onMessage(m); });
    w.on('exit', code => { if (this.worker === w) { this.worker = null; this._fail(`el motor de voz se cerró (${code})`); } });
    return w;
  }

  _fail(error) {
    const chans = [...this.channels.values()], decs = [...this.decodes.values()];
    this.channels.clear(); this.decodes.clear();
    clearTimeout(this.idle); this.idle = null;
    for (const c of chans) { if (c.ready) c.onError(error); else c.resolve({ ok: false, error }); }
    for (const d of decs) d.reject(new Error(error));
  }

  _onMessage(m) {
    if (m.type === 'decoded') {
      const d = this.decodes.get(m.id);
      if (!d) return;
      this.decodes.delete(m.id);
      if (m.error) d.reject(new Error(m.error)); else d.resolve(m.text || '');
      return this._maybeIdle();
    }
    const c = this.channels.get(m.ch);
    if (!c || c.gen !== m.gen) return; // mensaje tardío de una sesión anterior
    if (m.type === 'ready') { c.ready = true; c.resolve({ ok: true }); }
    else if (m.type === 'msg') c.onMsg(m.msg);
    else if (m.type === 'error') {
      if (c.ready) c.onError(m.error);
      else { this.channels.delete(m.ch); c.resolve({ ok: false, error: m.error }); this._maybeIdle(); }
    }
  }

  /** Abre un canal ('ellos' | 'yo'). Devuelve { ok, error? } cuando está listo. */
  start(ch, modelsDir, opts, onMsg, onError = () => {}) {
    this.stop(ch);
    return new Promise(resolve => {
      const w = this._ensure();
      const gen = ++this.seq;
      this.channels.set(ch, { gen, ready: false, resolve, onMsg, onError });
      w.postMessage({ type: 'init', ch, gen, modelsDir, opts: opts || {} });
    });
  }
  active(ch) { return this.channels.has(ch); }
  // «at» permite al motor saber si va atrasado y saltarse los textos provisionales (computadoras lentas).
  audio(ch, buf) { if (this.worker && this.channels.has(ch)) this.worker.postMessage({ type: 'audio', ch, buf, at: Date.now() }); }
  end(ch) { if (this.worker && this.channels.has(ch)) this.worker.postMessage({ type: 'end', ch }); }
  /** Cambia quién puede hablar sin reiniciar: voicePrint null = cualquiera. */
  setVoice(ch, { voicePrint = null, minScore, guessEnd, live } = {}) { if (this.worker && this.channels.has(ch)) this.worker.postMessage({ type: 'voice', ch, voicePrint, minScore, guessEnd, live }); }
  stop(ch) {
    const c = this.channels.get(ch);
    if (!c) return;
    this.channels.delete(ch);
    if (!c.ready) c.resolve({ ok: false, error: 'cancelado' });
    if (this.worker) this.worker.postMessage({ type: 'close', ch });
    this._maybeIdle();
  }
  decode(modelsDir, buf) {
    return new Promise((resolve, reject) => {
      const w = this._ensure();
      const id = ++this.seq;
      this.decodes.set(id, { resolve, reject });
      w.postMessage({ type: 'decode', id, buf, modelsDir });
    });
  }
  _maybeIdle() {
    if (!this.worker || this.channels.size || this.decodes.size) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.kill(), this.idleMs);
    if (this.idle.unref) this.idle.unref();
  }
  kill() {
    clearTimeout(this.idle); this.idle = null;
    const w = this.worker; this.worker = null;
    if (w) { try { w.kill(); } catch { /* ya cerrado */ } }
    this._fail('el motor de voz se cerró');
  }
}

module.exports = { EngineHost };
