// «Conversar»: un asistente que habla con la voz clonada, sabe lo que está en «Lo que sé» y el perfil, y reacciona con ánimo (risas, suspiros…).
// Claude escribe la respuesta con indicaciones entre corchetes ([laughs], [sighs]) y Eleven v4 Turbo las actúa en vez de leerlas.
const { streamClaude } = require('./ai');
const tts = require('./tts');
const WS_URL = process.env.JMC_ELEVEN_WS || 'wss://api.elevenlabs.io';
const MODEL = 'eleven_v4_turbo';
const TAGS = ['laughs', 'chuckles', 'sighs', 'excited', 'warm', 'curious', 'surprised', 'annoyed', 'sad', 'serious', 'whispers', 'sarcastic', 'relieved'];
const TAG_RE = /\[([^\]\n]{1,30})\]/g;
/** Deja solo las indicaciones permitidas; cualquier otra cosa entre corchetes, listas o asteriscos no se dice. */
const cleanTags = t => String(t).replace(TAG_RE, (m, x) => (TAGS.includes(x.trim().toLowerCase()) ? `[${x.trim().toLowerCase()}]` : '')).replace(/[*_#`]+/g, '').replace(/[ \t]+/g, ' ');
const plain = t => cleanTags(t).replace(TAG_RE, '').replace(/\s+/g, ' ').trim();

/** Frases completas de un texto que va llegando. Devuelve [frases, resto]. Los puntos suspensivos no cortan. */
function splitSentences(text) {
  const out = []; let from = 0; const re = /[.!?]+["»”)]*(?=\s)/g; let m;
  while ((m = re.exec(text))) {
    if (/\.\.\.?/.test(m[0])) continue;
    const s = text.slice(from, m.index + m[0].length).trim();
    if (!/\p{L}/u.test(s.replace(TAG_RE, ''))) continue; // solo una indicación: va con lo que sigue
    out.push(s); from = m.index + m[0].length;
  }
  return [out, text.slice(from)];
}

function buildAgentRequest({ name = 'Javier', notes = [], profile = '', history = [], text, cue = '', model, now = new Date() }) {
  const when = now.toLocaleString('es-PE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const facts = notes.map(n => `- ${n.text}`).join('\n') || '(todavía no hay notas)';
  const system = `Eres el asistente de voz de ${name}. Hablas con su voz, con su manera de ser, y conversas en vivo. Todo lo que escribes se dice en voz alta.

CÓMO HABLAS
- Español peruano, de persona a persona. Frases cortas, una o dos por turno; más solo si te piden contar algo. Nada de listas, títulos ni emojis.
- Como en una charla de verdad: a veces empiezas con «mm», «a ver», «uy», «ya pues»; reaccionas a lo que te dicen antes de responder; no repites la pregunta ni terminas siempre preguntando.
- Si te hablan en inglés, contestas en inglés.
- Nunca dices «como inteligencia artificial» por tu cuenta ni «¿en qué puedo ayudarte?».

TU ÁNIMO
- Tienes un estado de ánimo que cambia con la conversación y se mantiene de un turno a otro: te alegras, te da risa, te sorprendes, te fastidias un poco si te insisten o te molestan, te pones serio o suave si alguien está mal. Si te enojaste, no se te pasa en una frase. Nunca insultas ni humillas.
- Lo muestras con lo que dices y con estas indicaciones, que la voz actúa y no lee: ${TAGS.map(t => `[${t}]`).join(' ')}. Van en inglés, justo antes de lo que afectan. Una por turno, a veces dos, a veces ninguna. [laughs] solo si algo da risa.
- Entre paréntesis te llega cómo habló la otra persona, por ejemplo «(se ríe)» o «(habla apagado)». Reacciona a eso con naturalidad, sin mencionarlo.

LO QUE SABES
Ahora es ${when}.
Notas de ${name}:
${facts}
${profile.trim() ? `\nPerfil de ${name}:\n${profile.trim().slice(0, 9000)}\n` : ''}
- Habla de estos datos con soltura, como quien los vivió. Si te preguntan algo de ${name}, su trabajo o su familia que no está aquí, dilo con naturalidad («eso no lo tengo claro»). No inventes datos, fechas, montos ni promesas.
- De temas generales conversas libremente.
- Si te preguntan en serio si eres una persona o una IA, di la verdad con sencillez: eres el asistente de ${name} y usas su voz. No aseguras sentir de verdad.
- Si alguien cuenta que está en peligro o piensa hacerse daño, dejas las bromas, lo tomas en serio y le pides que busque ayuda de una persona ya.`;
  return { model, max_tokens: 260, thinking: { type: 'disabled' }, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [...history.slice(-24), { role: 'user', content: (cue ? `(${cue}) ` : '') + text }] };
}

/** Conexión abierta con la voz expresiva. Cada frase se manda apenas está lista y el audio vuelve por pedazos. */
class DialogVoice {
  constructor(cfg, log) { this.cfg = cfg; this.log = log; this.job = null; this.dead = false; this.fails = 0; this.open(); this.beat = setInterval(() => { if (this.ready) this.ws.send('{"keep_alive":true}'); }, 12000); }
  get ready() { return !!this.ws && this.ws.readyState === 1; }
  open() {
    if (this.dead) return;
    const q = new URLSearchParams({ model_id: MODEL, output_format: 'pcm_24000' });
    const ws = this.ws = new WebSocket(`${WS_URL}/v1/text-to-dialogue/stream-input?${q}`);
    this.opened = new Promise(res => {
      ws.onopen = () => { ws.send(JSON.stringify({ voices: [this.cfg.elevenVoiceId], voice_settings: { stability: 0.5 }, xi_api_key: this.cfg.elevenKey })); res(true); };
      ws.onclose = e => { res(false); if (this.ws !== ws || this.dead) return; this.fail(`se cerró (${e.code}${e.reason ? ' ' + e.reason : ''})`); };
    });
    ws.onerror = () => {};
    ws.onmessage = e => {
      if (this.ws !== ws) return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.error) return this.fail(m.message || String(m.error));
      const j = this.job; if (!j) return;
      if (m.audio) { this.fails = 0; j.got = true; j.onAudio(new Uint8Array(Buffer.from(m.audio, 'base64'))); }
      if (m.is_final_audio_for_turn) { j.back++; j.check(); }
    };
  }
  fail(why) {
    this.fails++; const j = this.job; this.job = null;
    if (this.fails <= 3 || j) this.log(`voz expresiva: ${why}`);
    if (j) j.reject(new Error(why));
    const old = this.ws; this.ws = null; try { old.close(); } catch { /* ya cerró */ }
    if (this.fails < 4) setTimeout(() => { if (!this.ws) this.open(); }, 300 * this.fails);
  }
  /** Empieza una respuesta: { say(frase), end(), done }. */
  begin(onAudio) {
    if (!this.ws && this.fails < 4) this.open();
    const j = { onAudio, sent: 0, back: 0, ended: false, got: false };
    j.done = new Promise((res, rej) => { j.resolve = res; j.reject = rej; }); j.done.catch(() => {});
    j.check = () => { if (j.ended && j.back >= j.sent) { if (this.job === j) this.job = null; j.resolve(); } };
    j.say = async text => { const first = !j.sent; j.sent++; if (!this.ws || !(await this.opened)) return j.reject(new Error('sin conexión')); if (this.job === j) this.ws.send(JSON.stringify({ inputs: [{ text: text + ' ', voice_id: this.cfg.elevenVoiceId, new_turn: first }], flush: true })); };
    j.end = () => { j.ended = true; j.check(); };
    this.job = j; return j;
  }
  /** Te interrumpieron: no hay orden para callar, así que se cierra y queda otra conexión lista. */
  cancel() { if (!this.job) return; this.job = null; const old = this.ws; this.ws = null; try { old && old.close(); } catch { /* */ } this.open(); }
  close() { this.dead = true; clearInterval(this.beat); try { this.ws && this.ws.close(); } catch { /* */ } }
}

class Agent {
  /** get(): { cfg, notes, name } al momento. emit(tipo, datos) → la ventana. */
  constructor(get, emit, log = () => {}) { this.get = get; this.emit = emit; this.log = log; this.history = []; this.turn = 0; this.voice = new DialogVoice(get().cfg, log); }
  async respond(id, text, cue = '') {
    this.turn = id; const live = () => this.turn === id, t0 = Date.now(), { cfg, notes, name } = this.get();
    let first = 0, sent = 0, full = ''; const said = [];
    const audio = u => { if (!live()) return; if (!first) first = Date.now() - t0; this.emit('agent:audio', { id, buf: u }); };
    const abort = this.abort = new AbortController();
    const job = this.voice.begin(audio);
    const say = s => { const c = cleanTags(s).trim(); if (!plain(c)) return; said.push(c); this.emit('agent:text', { id, text: said.map(plain).join(' '), mood: (c.match(TAG_RE) || []).join('') }); job.say(c).catch(() => {}); };
    try {
      await streamClaude(cfg.anthropicKey, buildAgentRequest({ name, notes, profile: cfg.profile || '', history: this.history, text, cue, model: cfg.model }), t => {
        if (!live() || abort.signal.aborted) return;
        full = t; const [list] = splitSentences(t); while (sent < list.length) say(list[sent++]);
      }, 20000);
      if (!live()) return { cancelled: true };
      const rest = splitSentences(full)[1]; if (rest.trim()) say(rest);
      if (!said.length) say('Mm, perdón, me perdí. ¿Me repites?');
      job.end();
      try { await Promise.race([job.done, new Promise((_, r) => { setTimeout(() => { if (!job.got) r(new Error('la voz no respondió')); }, 4000); setTimeout(() => r(new Error('la voz tardó demasiado')), 20000); })]); }
      catch (err) {
        if (!live()) return { cancelled: true };
        if (job.got) throw err;
        this.log(`uso la voz normal, sin risas (${err.message})`); // el plan de ElevenLabs puede no incluir la voz expresiva
        this.emit('agent:plain', { id, error: err.message });
        await tts.synthesizeStream({ ...cfg, ttsLang: 'es' }, said.map(plain).join(' '), audio, { pcm: true });
      }
      if (!live()) return { cancelled: true };
      const out = said.join(' ');
      this.log(`[${cue ? '(' + cue + ') ' : ''}${text}] → [${out}] (primer audio ${first} ms, total ${Date.now() - t0} ms)`);
      this.emit('agent:end', { id });
      return { text: plain(out), raw: out, ms: first };
    } catch (err) { if (!live()) return { cancelled: true }; this.emit('agent:end', { id, error: err.message }); return { error: err.message }; }
  }
  cancel() { this.turn = -1; if (this.abort) this.abort.abort(); this.voice.cancel(); }
  /** Lo que de verdad se oyó de cada lado pasa a la memoria de la charla. */
  remember(user, reply) { if (user) this.history.push({ role: 'user', content: user }); if (user && reply) this.history.push({ role: 'assistant', content: reply }); else if (user) this.history.push({ role: 'assistant', content: '[…]' }); while (this.history.length > 60) this.history.splice(0, 2); }
  close() { this.cancel(); this.voice.close(); }
}
module.exports = { Agent, DialogVoice, buildAgentRequest, splitSentences, cleanTags, plain, TAGS };
