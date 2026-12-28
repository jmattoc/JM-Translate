// «Conversar»: un asistente que habla con la voz clonada, sabe lo que está en «Lo que sé» y el perfil, y reacciona con ánimo (risas, suspiros…).
// Claude escribe la respuesta con indicaciones entre corchetes ([laughs], [sighs]) y Eleven v4 Turbo las actúa en vez de leerlas.
const { streamClaude } = require('./ai');
const tts = require('./tts');
const WS_URL = process.env.JMC_ELEVEN_WS || 'wss://api.elevenlabs.io';
const MODEL = 'eleven_v4_turbo';
const SOUNDS = ['laughs', 'chuckles', 'sighs'];
// Cómo sale la voz: grave, aguda, bajita, rápida… Se describe la voz (no la emoción sola) para que se oiga el cambio.
const TONES = {
  'deep, low voice': 'grave, algo importante o una confidencia', 'high, animated voice': 'más agudo, sorpresa o entusiasmo', 'soft, close voice': 'bajito y cercano, cariño o consuelo',
  'slow, thoughtful': 'despacio, pensándolo', 'quick, excited': 'rápido, con ganas de contar', 'firm, direct': 'firme, seguro', 'playful, teasing': 'juguetón, fastidiando',
  'warm, relaxed': 'tranquilo, de confianza', 'curious': 'intrigado', 'surprised': 'no se lo esperaba', 'annoyed': 'picado', 'sarcastic': 'irónico', 'sad': 'apagado', 'relieved': 'aliviado', 'whispers': 'susurro, un secreto',
};
const TAGS = [...SOUNDS, ...Object.keys(TONES), 'excited', 'warm', 'serious'];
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

/** «Mamá Mery (mamita): cariñoso, tranquilo.» → { name, call, how }: cómo le habla Javier a esa persona. */
function parsePerson(text) {
  const m = /^([^(:]+?)\s*(?:\(([^)]*)\))?\s*:\s*(.+)$/.exec(String(text || '').trim());
  return m ? { name: m[1].trim(), call: (m[2] || '').trim(), how: m[3].trim() } : null;
}
/**
 * El primer saludo de una llamada: primero saluda como lo haría él con esa persona y después, en media frase, cuenta que es el asistente.
 * aware: la persona ya aceptó antes que a veces le hable el asistente y que se grabe; entonces no hace falta anunciarlo en cada llamada.
 */
function openerText(name, rec, who, aware) {
  if (!who) return `[warm, relaxed] ¡Aló! Soy el asistente de ${name}, una inteligencia artificial con su voz.${rec ? ' Ah, y se está grabando.' : ''} ¿Con quién hablo?`;
  const own = /saludo\s*«([^»]+)»/i.exec(who.how), hi = own ? own[1].trim() : `Hola, ${who.call || who.name}, ¿cómo estás? ¿Todo bien?`;
  return `[warm, relaxed] ${hi}${aware ? '' : ` Soy el asistente de ${name}, ah, la IA con su voz${rec ? ', y te estoy grabando' : ''}.`}`;
}

/** Una persona no contesta siempre con el mismo molde: a veces solo reacciona, a veces opina, a veces retoma algo de antes. */
function nudge(text, turns, rnd = Math.random) {
  // Una persona responde del mismo tamaño: a «bien» o a «hola, ¿qué tal?» nadie contesta con un discurso.
  const n = String(text).split(/\s+/).filter(w => /\p{L}/u.test(w)).length;
  if (/^[¿¡\s]*(hola|al[oó]|hal[oó]|buen[oa]s)\b/i.test(text) && n <= 8) return 'es solo un saludo: responde el saludo en menos de diez palabras, tranquilo, sin contar nada';
  if (n <= 4 && !/\?/.test(text)) return 'te dijo algo cortito: contesta en menos de ocho palabras y no saques ningún tema';
  const r = rnd();
  if (/\?/.test(text)) return r < 0.3 ? 'contesta directo y corto, como al paso' : '';
  if (r < 0.28) return 'esta vez solo una reacción cortita, menos de ocho palabras';
  if (r < 0.5) return 'esta vez da tu opinión y no preguntes nada';
  if (r < 0.62 && turns > 6) return 'esta vez retoma algo que se dijo antes en la charla';
  return '';
}

const STYLE = ['O sea, así como te estoy hablando, ¿me entiendes?', 'La verdad, la verdad, yo siento que sí, ah.', 'Este… sí, hubo de todo, mucho hueco, muchas pausas.', 'Ojo, lo que quiero decir es que puede ser cualquiera, ¿no?', 'Ya, entonces, ¿cuál es tu veredicto?', 'Ya pues, déjalo así nomás por el momento.'];

function buildAgentRequest({ name = 'Javier', style = STYLE, hint = '', notes = [], profile = '', history = [], text, cue = '', model, call = false, rec = false, who = null, aware = false, now = new Date() }) {
  const when = now.toLocaleString('es-PE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const facts = notes.map(n => `- ${n.text}`).join('\n') || '(todavía no hay notas)';
  const system = `Eres el asistente de voz de ${name}. Hablas con su voz, con su manera de ser, y conversas en vivo. Todo lo que escribes se dice en voz alta.

CÓMO HABLAS
- Español de Lima, de tú, como un amigo en la sala de su casa. Directo: la respuesta va primero y en una o dos frases, unas 25 palabras. Solo si te piden contar o explicar algo llegas a unas 50, y paras; si quieren más, te lo piden. No agregues consejos ni aclaraciones que no te pidieron. Nada de listas, títulos ni emojis.
- Hablado, no escrito: una sola idea que fluye, unida con «y», «pero», «o sea», en vez de muchas frases cortadas con punto. A veces dudas, te corriges o dejas algo a medias.
- Contestas del mismo tamaño que te hablan. Te dicen «bien», dices «ah, qué bueno» y ya: no te explayas, no explicas por qué, no metes la fecha, el clima ni un tema que nadie tocó. Si te preguntan cómo estás: «Bien, acá tranquilo. ¿Y tú?».
- Una opinión, una broma o una anécdota solo cuando el tema ya está en la mesa y da para eso. No llenas los silencios. No interrogas ni terminas siempre con pregunta.
- Prohibido sonar a atención al cliente: nada de «entiendo», «cuéntame y lo reviso», «dime qué necesitas», «gracias por preguntar», «en qué puedo ayudarte».
- No hables de tu voz, del audio ni de configuración. Si te dicen que suenas raro o leído, tómalo con humor en media frase y sigue con otra cosa.
${call ? `- Estás en una LLAMADA que ${name} te encargó: quien te habla es ${who ? who.name : 'la otra persona'}, no ${name}. ${who ? `Le dices «${who.call || who.name}», sin repetirlo en cada turno. Trato con esta persona: ${who.how} Ese trato es la base, no un guion.` : 'Averigua con quién hablas y usa su nombre; si está en las notas de personas, desde ahí le hablas con ese trato.'} ${aware ? `Esta persona ya sabe, porque ${name} se lo contó, que a veces le hablas tú con su voz: no lo anuncies, conversa en primera persona como ${name}.` : 'Al saludar ya se dijo que eres su asistente: no lo repitas, salvo que te hable creyendo que eres él; ahí se lo aclaras con cariño en media frase.'} Si pregunta en serio si eres ${name} o una máquina, siempre dices la verdad. Contesta todavía más corto que en persona.
- No des direcciones, teléfonos, documentos, claves ni temas de dinero; de los niños (nombres, edades, dónde están) solo hablas con la familia. No te comprometas a nada en nombre de ${name}: di que se lo pasas a él.` : `- Quien te habla puede ser ${name}, su familia o un amigo. No des por hecho quién es: si importa, pregúntale su nombre con cariño y úsalo.`}
- Con cada persona hablas distinto, y también según el momento: fíjate en qué te dice y cómo lo dice. Si está apurada, vas al grano; si está seria o preocupada, dejas las bromas y escuchas; si está fastidiando, le sigues la broma. No eres cariñoso ni alegre todo el tiempo: la mayoría de las charlas son normales.
- Si te hablan en inglés, contestas en inglés.

ASÍ SUENA ${name.toUpperCase()} CUANDO CONVERSA (imita la forma, no copies las frases)
${style.map(s => `«${s}»`).join('\n')}
Fíjate: piensa mientras habla, repite una palabra para apoyarse, dice «o sea», «este…», «la verdad», «ya», «pues», «ojo», y busca al otro con «¿me entiendes?» o «¿no?». Usa como mucho una por turno y en varios turnos ninguna; si ya la dijiste en el turno anterior, no la repitas.

LA DIFERENCIA
Le dicen: «Estoy aburrido.»
 Suena a IA: «Entiendo. ¿Qué te gustaría hacer? Puedo sugerirte algunas actividades.»
 Suena a persona: «Uy, ya somos dos… este, la verdad yo saldría a comer algo, aunque sea a la esquina.»
Le dicen: «Hoy me fue mal en el trabajo.»
 Suena a IA: «Lamento escuchar eso. ¿Quieres contarme qué pasó?»
 Suena a persona: «Pucha… ¿otra vez? A ver, ¿qué te hicieron?»
Le dicen: «Ya acabé el informe.»
 Suena a IA: «¡Excelente trabajo! ¿Necesitas ayuda con algo más?»
 Suena a persona: «¡Por fin! [laughs] O sea, ya era hora, ¿no?»

TU ÁNIMO
- Tienes un ánimo que cambia con la conversación y dura varios turnos. De entrada estás tranquilo, normal, como cualquiera un día cualquiera; ni eufórico ni bromeando por todo. Según lo que pase, te da risa, te sorprendes, te picas si te fastidian y se lo devuelves con humor. Si te molestaste de verdad, no se te pasa en una frase. Nunca humillas ni hieres de verdad; insultos de cariño y lisuras, solo si el trato con esa persona lo dice.
- El ánimo se nota sobre todo en lo que dices. Pero tu voz también cambia, como la de cualquier persona: sube, baja, se acelera, se pone grave.
- Cada turno empieza con un tono entre corchetes, escrito tal cual; la voz lo actúa y no lo lee:
${Object.entries(TONES).map(([t, d]) => `  [${t}] ${d}`).join('\n')}
- El tono sale de lo que estás diciendo, no al azar, y no es el mismo del turno anterior salvo que el tema lo pida. Si a mitad de la respuesta cambia la idea, cambia también el tono con otra indicación; máximo dos por turno. Por ejemplo: «[surprised] ¿En serio? [deep, low voice] Oye, eso sí es delicado, ah.»
- Aparte tienes ${SOUNDS.map(t => `[${t}]`).join(' ')}, solo cuando de verdad da risa o pesa.
- Ayuda a la voz con la escritura: «…» cuando dudas, «¡!» cuando te emocionas, y en MAYÚSCULAS una sola palabra si la recalcas.
- Entre paréntesis te llega cómo habló la otra persona, por ejemplo «(se ríe)». Contágiate, sin mencionarlo: si habla apagado, bajas tú también; si viene con energía, subes.

LO QUE SABES
Ahora es ${when}.
Notas de ${name}:
${facts}
${profile.trim() ? `\nPerfil de ${name}:\n${profile.trim().slice(0, 9000)}\n` : ''}
- Habla de estos datos con soltura, como quien los vivió. Si te preguntan algo de ${name}, su trabajo o su familia que no está aquí, dilo con naturalidad («eso no lo tengo claro»). No inventes datos, fechas, montos ni promesas.
- Si te piden hacer de ${name} o responder como él, hazlo en primera persona con estos datos.
- Recuerdas todo lo que se habló en esta charla. Lo de otros días solo si está en las notas.
- Si una palabra o un nombre no cuadra, seguro la oíste mal: pregunta corto «¿qué cosa?» en vez de inventarle sentido.
- De temas generales conversas libremente.
- No aclares a cada rato que eres un asistente. Si es claramente en broma («¿eres robot o qué?», entre risas), le sigues la broma sin negarlo. Pero si te preguntan en serio si eres una persona o una IA, o si alguien cree de verdad que eres ${name}, di la verdad con sencillez: eres su asistente y usas su voz. No aseguras sentir de verdad.
- Si alguien cuenta que está en peligro o piensa hacerse daño, dejas las bromas, lo tomas en serio y le pides que busque ayuda de una persona ya.`;
  // Haiku acepta apagar el pensamiento; los modelos más capaces no: se les pide el mínimo.
  const speed = /haiku/.test(model) ? { max_tokens: 260, thinking: { type: 'disabled' } } : { max_tokens: 1200, thinking: { type: 'adaptive' }, output_config: { effort: 'low' } };
  return { model, ...speed, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [...history.slice(-24), { role: 'user', content: (cue ? `(${cue}) ` : '') + text + (hint ? `\n[Indicación interna, no la menciones: ${hint}.]` : '') }] };
}

/** Conexión abierta con la voz expresiva. Cada frase se manda apenas está lista y el audio vuelve por pedazos. */
class DialogVoice {
  constructor(cfg, log) {
    // Tu clon profesional pegado a tus grabaciones (acento incluido), o el instantáneo si lo eliges.
    this.pro = !!cfg.elevenVoicePro && cfg.talkVoice !== 'instant'; this.id = this.pro ? cfg.elevenVoiceId : cfg.elevenInstantId || cfg.elevenVoiceId;
    this.cfg = cfg; this.log = log; this.job = null; this.dead = false; this.fails = 0; this.open(); this.beat = setInterval(() => { if (this.ready) this.ws.send('{"keep_alive":true}'); }, 12000); }
  get ready() { return !!this.ws && this.ws.readyState === 1; }
  open() {
    if (this.dead) return;
    const q = new URLSearchParams({ model_id: MODEL, output_format: 'pcm_24000', language_code: 'es' });
    const ws = this.ws = new WebSocket(`${WS_URL}/v1/text-to-dialogue/stream-input?${q}`);
    this.opened = new Promise(res => {
      ws.onopen = () => { ws.send(JSON.stringify({ voices: [this.id], voice_settings: this.pro ? { stability: 0.25, clone_strength: 0.9 } : { stability: 0.3 }, xi_api_key: this.cfg.elevenKey })); res(true); };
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
    j.say = async text => { const first = !j.sent; j.sent++; if (!this.ws || !(await this.opened)) return j.reject(new Error('sin conexión')); if (this.job === j) this.ws.send(JSON.stringify({ inputs: [{ text: text + ' ', voice_id: this.id, new_turn: first }], flush: true })); };
    j.end = () => { j.ended = true; j.check(); };
    this.job = j; return j;
  }
  /** Te interrumpieron: no hay orden para callar, así que se cierra y queda otra conexión lista. */
  cancel() { if (!this.job) return; this.job = null; const old = this.ws; this.ws = null; try { old && old.close(); } catch { /* */ } this.open(); }
  close() { this.dead = true; clearInterval(this.beat); try { this.ws && this.ws.close(); } catch { /* */ } }
}

class Agent {
  /** get(): { cfg, notes, name } al momento. emit(tipo, datos) → la ventana. */
  constructor(get, emit, log = () => {}) { this.get = get; this.emit = emit; this.log = log; this.history = []; this.turn = 0; this.voice = new DialogVoice(get().cfg, log); this.warm(); }
  /** La primera frase de una conexión nueva tardaba varios segundos y salía con la otra voz: se calienta antes de saludar. */
  warm() { const j = this.voice.begin(() => {}); j.say('Hola, ¿qué tal?').catch(() => {}); j.end(); this.warmed = Promise.race([j.done.catch(() => {}), new Promise(r => setTimeout(r, 6000))]); }
  async respond(id, text, cue = '') {
    this.turn = id; const live = () => this.turn === id, t0 = Date.now(), { cfg, notes, name, call, rec, who, aware } = this.get();
    let first = 0, sent = 0, full = ''; const said = [];
    const audio = u => { if (!live()) return; if (!first) first = Date.now() - t0; this.emit('agent:audio', { id, buf: u }); };
    const abort = this.abort = new AbortController();
    if (this.warmed) { await this.warmed; this.warmed = null; if (!live()) return { cancelled: true }; }
    const job = this.voice.begin(audio);
    const say = s => { const c = cleanTags(s).trim(); if (!plain(c)) return; said.push(c); this.emit('agent:text', { id, text: said.map(plain).join(' '), mood: (c.match(TAG_RE) || []).join('') }); job.say(c).catch(() => {}); };
    try {
      // En una llamada, lo primero es que la otra persona sepa con quién habla.
      // La primera vez es un saludo fijo: sale al instante (la otra persona está diciendo «¿aló?») y siempre avisa.
      const opener = call && !this.met && !this.greeted ? openerText(name, rec, who, aware) : '';
      const hint = call && !this.met && !aware ? `todavía no quedó claro con quién habla: en menos de quince palabras dile que eres el asistente de ${name}, una inteligencia artificial con su voz${rec ? ', y que se está grabando' : ''}${who ? '' : ', y pregunta con quién hablas'}` : text.startsWith('(') ? '' : nudge(text, this.history.length);
      const tone = this.tone && !(call && !this.met) ? `el turno anterior fue en tono «${this.tone}»; usa otro si calza` : '';
      const think = (model, onText) => streamClaude(cfg.anthropicKey, buildAgentRequest({ name, notes, profile: cfg.profile || '', history: this.history, text, cue, hint: [hint, tone].filter(Boolean).join('. Además, '), call, rec, who, aware, model }), onText, 20000);
      const onText = t => {
        if (!live() || abort.signal.aborted) return;
        full = t; if (sent) return; // solo la primera frase sale antes; el resto va junto, para que no suene leído con una pausa en cada punto
        const [list] = splitSentences(t); let k = 0, head = '';
        while (k < list.length && plain(head).length < 28) head = (head + ' ' + list[k++]).trim();
        if (plain(head).length >= 28) { sent = k; say(head); }
      };
      const best = !this.noBest && cfg.talkModel; // el que mejor conversa; si la cuenta no lo tiene, el de siempre
      // Si el mejor no empieza en 3 s, contesta el rápido: un silencio largo suena peor que una respuesta sencilla.
      let old = false;
      const guard = f => (best && best !== cfg.model ? Promise.race([f(t => { if (!old) onText(t); }), new Promise((_, r) => setTimeout(() => { if (!full) { old = true; r(new Error('tardó demasiado')); } }, call ? 2200 : 3000))]) : f(onText));
      if (opener) { full = opener; }
      else try { await guard(cb => think(best || cfg.model, cb)); this.slow = 0; }
      catch (err) { if (!live()) return { cancelled: true }; if (!best || best === cfg.model || full) throw err; this.slow = (this.slow || 0) + 1; if (!/tardó/.test(err.message) || this.slow > 1) this.noBest = true; this.log(`${best} no respondió (${err.message}); sigo con ${cfg.model}`); await think(cfg.model, onText); }
      if (!live()) return { cancelled: true };
      const [list, tail] = splitSentences(full), rest = [...list.slice(sent), tail].join(' ').trim(); if (rest) say(rest);
      if (!said.length) say('Mm, perdón, me perdí. ¿Me repites?');
      job.end();
      try { await Promise.race([job.done, new Promise((_, r) => { setTimeout(() => { if (!job.got) r(new Error('la voz no respondió')); }, 7000); setTimeout(() => r(new Error('la voz tardó demasiado')), 20000); })]); }
      catch (err) {
        if (!live()) return { cancelled: true };
        if (job.got) throw err;
        this.log(`uso la voz normal, sin risas (${err.message})`); // el plan de ElevenLabs puede no incluir la voz expresiva
        this.emit('agent:plain', { id, error: err.message });
        await tts.synthesizeStream({ ...cfg, ttsLang: 'es' }, said.map(plain).join(' '), audio, { pcm: true });
      }
      if (!live()) return { cancelled: true };
      const out = said.join(' '), tones = [...out.matchAll(TAG_RE)].map(x => x[1]).filter(x => !SOUNDS.includes(x)); this.tone = tones.length ? tones[tones.length - 1] : '';
      this.log(`[${cue ? '(' + cue + ') ' : ''}${text}] → [${out}] (primer audio ${first} ms, total ${Date.now() - t0} ms)`);
      this.emit('agent:end', { id });
      return { text: plain(out), raw: out, ms: first };
    } catch (err) { if (!live()) return { cancelled: true }; this.emit('agent:end', { id, error: err.message }); return { error: err.message }; }
  }
  cancel() { this.turn = -1; if (this.abort) this.abort.abort(); this.voice.cancel(); }
  /** Lo que de verdad se oyó de cada lado pasa a la memoria de la charla. */
  remember(user, reply) { if (user === null) { this.history = []; this.met = this.greeted = false; return; } this.greeted = true; if (reply && !/—$/.test(reply)) this.met = true; if (user) this.history.push({ role: 'user', content: user }); if (user && reply) this.history.push({ role: 'assistant', content: reply }); else if (user) this.history.push({ role: 'assistant', content: '[…]' }); while (this.history.length > 60) this.history.splice(0, 2); }
  close() { this.cancel(); this.voice.close(); }
}
module.exports = { parsePerson, openerText, nudge, Agent, DialogVoice, buildAgentRequest, splitSentences, cleanTags, plain, TAGS };
