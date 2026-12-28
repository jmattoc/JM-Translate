// Interpreta los mensajes de Deepgram (streaming) y decide cuándo hay una frase completa
// y cuándo el entrevistador terminó de hablar (para pedir respuesta al copiloto).
// Sin dependencias: se usa en la página y en las pruebas de Node.

const DEEPGRAM_PARAMS = {
  model: 'nova-3',
  language: 'en',
  encoding: 'linear16',
  sample_rate: '16000',
  channels: '1',
  interim_results: 'true',
  smart_format: 'true',
  punctuate: 'true',
  endpointing: '300',
  utterance_end_ms: '1000',
  vad_events: 'true',
};

function deepgramUrl() {
  return 'wss://api.deepgram.com/v1/listen?' + new URLSearchParams(DEEPGRAM_PARAMS).toString();
}

class TranscriptState {
  constructor() {
    this.pendingQuestion = '';   // lo dicho desde la última respuesta del copiloto
    this.context = [];           // últimas frases del entrevistador
  }

  /**
   * Devuelve una lista de eventos:
   *  {type:'interim', text}  texto provisional (va cambiando)
   *  {type:'final', text}    frase confirmada (se traduce)
   *  {type:'turn-end', question, context}  terminó de hablar: momento de pedir respuesta
   */
  handle(msg) {
    const events = [];
    if (msg.type === 'Results') {
      const text = (msg.channel?.alternatives?.[0]?.transcript || '').trim();
      if (!text) {
        if (msg.speech_final) events.push(...this._turnEnd());
        return events;
      }
      if (msg.is_final) {
        events.push({ type: 'final', text });
        this.pendingQuestion = (this.pendingQuestion + ' ' + text).trim();
        if (msg.speech_final) events.push(...this._turnEnd());
      } else {
        events.push({ type: 'interim', text });
      }
    } else if (msg.type === 'UtteranceEnd') {
      events.push(...this._turnEnd());
    }
    return events;
  }

  _turnEnd() {
    const question = this.pendingQuestion;
    if (!question) return [];
    this.pendingQuestion = '';
    const context = this.context.slice(-6);
    this.context.push(question);
    if (this.context.length > 8) this.context.shift();
    return [{ type: 'turn-end', question, context }];
  }
}

/**
 * «Mi voz en inglés»: junta los trozos que corta el detector de voz hasta tener una idea completa,
 * para no traducir medias frases. Se envía en cuanto el texto termina en . ? ! (el motor local puntúa),
 * al pasar ~1 s de silencio (UtteranceEnd), o si se acumula demasiado texto.
 */
class SentenceJoiner {
  constructor(maxWords = 30) { this.buf = ''; this.maxWords = maxWords; }
  /** Agrega un trozo final; devuelve el texto a enviar ya, o null si conviene esperar. */
  add(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    this.buf = this.buf ? this.buf + ' ' + t : t;
    if (/[.?!…]["»”]?$/.test(this.buf) || this.buf.split(/\s+/).length >= this.maxWords) return this.flush();
    return null;
  }
  /** Devuelve lo acumulado (o null si no hay nada) y lo vacía. */
  flush() { const t = this.buf; this.buf = ''; return t || null; }
  get pending() { return this.buf; }
}

/**
 * Modo continuo (sin huecos): en vez de esperar la frase entera, envía cada pedazo apenas «se entiende solo».
 * Un pedazo está listo si termina en . ? ! , ; : o si ya tiene varias palabras y NO termina en una palabra
 * que deja la idea colgando («el servidor que…», «porque…», «con…»). Si termina colgando, espera el siguiente
 * pedazo (o el temporizador corto de quien lo usa).
 */
const DANGLING = new Set(('que de del el la los las lo le les un una unos unas al a ante con contra en entre hacia hasta para por '
  + 'sin sobre tras y e o u ni pero sino porque pues como cuando donde mientras si aunque mi mis tu tus su sus nuestro nuestra '
  + 'este esta estos estas ese esa esos esas muy más mas se me te nos ya no cual cuyo cuya quien es son está estan están era fue '
  + 'hay tengo tiene vamos voy va hemos he ha').split(' '));

function strip(w) { return String(w || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zñ0-9]/g, ''); }

class ContinuousChunker {
  constructor(minWords = 4, maxWords = 18) { this.buf = ''; this.minWords = minWords; this.maxWords = maxWords; }
  /** ¿El texto deja la idea colgando? (termina en artículo, preposición, conjunción…) */
  static dangling(text) {
    const t = String(text || '').trim();
    if (!t || /[.?!…,;:]["»”]?$/.test(t)) return false;
    const words = t.split(/\s+/);
    return DANGLING.has(strip(words[words.length - 1]));
  }
  add(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    this.buf = this.buf ? this.buf + ' ' + t : t;
    const n = this.buf.split(/\s+/).length;
    if (/[.?!…]["»”]?$/.test(this.buf)) return this.flush();
    if (n >= this.maxWords) return this.flush();
    if (n >= this.minWords && !ContinuousChunker.dangling(this.buf)) return this.flush();
    return null;
  }
  flush() { const t = this.buf; this.buf = ''; return t || null; }
  get pending() { return this.buf; }
}

/**
 * Envío temprano (modo continuo): mientras sigues hablando sin pausa, el texto provisional se repite cada 0.5 s.
 * Las palabras que salen iguales dos veces seguidas ya son seguras: si son varias y no dejan la idea colgando,
 * se envían a traducir sin esperar a que hagas una pausa. Las últimas palabras siempre esperan (pueden cambiar).
 * Al llegar el texto final de ese tramo, solo se envía lo que faltaba.
 */
const OPENERS = new Set(['y', 'pero', 'porque', 'cuando', 'que', 'para', 'donde', 'entonces', 'aunque', 'si', 'como', 'mientras', 'hasta', 'después', 'luego']);
class EarlyCommit {
  constructor(minNew = 5, hold = 2) { this.minNew = minNew; this.hold = hold; this.reset(); }
  reset() { this.sent = 0; this.last = []; this.sentWords = []; }
  interim(text) {
    const w = String(text || '').trim().split(/\s+/).filter(Boolean);
    let k = 0;
    while (k < w.length && k < this.last.length && strip(w[k]) === strip(this.last[k])) k++;
    this.last = w;
    let end = Math.min(k, w.length - this.hold);
    if (end - this.sent < this.minNew) return null;
    while (end > this.sent && ContinuousChunker.dangling(w.slice(this.sent, end).join(' '))) end--;
    if (end - this.sent < this.minNew) return null;
    const out = w.slice(this.sent, end).join(' ');
    this.sentWords = w.slice(0, end);
    this.sent = end;
    return out;
  }
  /** Solo hasta el último signo de puntuación ya seguro: para la salida en español, que no se corte a media idea. */
  clause(text) {
    const w = String(text || '').trim().split(/\s+/).filter(Boolean);
    let k = 0;
    while (k < w.length && k < this.last.length && w[k] === this.last[k]) k++;
    this.last = w;
    let end = Math.min(k, w.length - this.hold);
    const sure = end;
    while (end > this.sent && !/[.?!…,;:]$/.test(w[end - 1])) end--;
    if (end - this.sent < this.minNew) {
      // Mucho rato sin comas: se corta antes de una palabra que abre otra parte («y», «porque», «cuando»…).
      if (sure - this.sent < 9) return null;
      end = sure; while (end > this.sent + 4 && (!OPENERS.has(strip(w[end])) || ContinuousChunker.dangling(w.slice(this.sent, end).join(' ')))) end--;
      if (end <= this.sent + 4) return null;
    }
    const out = w.slice(this.sent, end).join(' ');
    this.rest = w.slice(end).join(' ');
    this.sentWords = w.slice(0, end); this.sent = end;
    return out;
  }
  /** Lo que quedaría por decir si el tramo terminara con este texto (sin enviarlo todavía). */
  peek(text) { const c = new EarlyCommit(this.minNew, this.hold); c.sent = this.sent; c.sentWords = this.sentWords; return c.final(text); }
  /** Texto final del tramo: devuelve solo lo que todavía no se envió (o null). */
  final(text, cut2 = false) { // cut2: la app cortó el tramo; lo que ya se dijo de más pertenece al siguiente
    const w = String(text || '').trim().split(/\s+/).filter(Boolean);
    let cut = 0;
    if (this.sent) {
      // El texto final puede traer palabras de más, de menos o cambiadas: lo ya enviado se busca por parecido, no por conteo.
      const a = this.sentWords.map(strip), b = w.map(strip);
      let row = b.map((_, k) => k + 1); row.unshift(0);
      for (let x = 1; x <= a.length; x++) { let diag = row[0]; row[0] = x; for (let y = 1; y <= b.length; y++) { const up = row[y]; row[y] = Math.min(diag + (a[x - 1] === b[y - 1] ? 0 : 1), up + 1, row[y - 1] + 1); diag = up; } }
      let best = Infinity;
      for (let y = 0; y <= b.length; y++) { const v = row[y] + Math.abs(y - a.length) * 0.05 - (y && b[y - 1] === a[a.length - 1] ? 0.6 : 0); if (v < best) { best = v; cut = y; } }
    }
    let over = [];
    if (cut2 && this.sent && cut >= w.length) {
      const b = w.map(strip), a = this.sentWords.map(strip);
      for (let k = Math.min(5, a.length - 1); k >= 1; k--) if (b.length && a[a.length - k - 1] === b[b.length - 1] && !(a.length - k > b.length + 2)) { over = this.sentWords.slice(-k); break; }
    }
    this.reset();
    if (over.length) { this.sentWords = over; this.sent = over.length; }
    const rest = w.slice(cut).join(' ');
    return rest || null;
  }
}

/**
 * Tu forma de hablar → cómo suena tu voz en inglés. Se compara con TU promedio (que se va aprendiendo):
 * más rápido que lo normal → voz un poco más rápida; más lento → más pausada.
 * más bajito → tono calmado; con más energía → expresivo; normal → el tono que elegiste en Ajustes.
 * base: { wps, db, n } (se actualiza y se devuelve).
 */
function prosodyStyle(p, base, chosenTone = 'calm') {
  const b = base && base.n ? { ...base } : { wps: 0, db: 0, n: 0 };
  if (!p || !p.wps || p.secs < 0.6) return { speed: 1, tone: chosenTone, base: b };
  if (!b.n) { b.wps = p.wps; b.db = p.db; }
  const rate = p.wps / (b.wps || p.wps);
  const loud = p.db - b.db;
  // Cambios suaves: saltos grandes de velocidad o de tono entre un pedazo y el siguiente suenan a robot.
  const speed = Math.min(1.06, Math.max(0.95, Math.round((1 + (rate - 1) * 0.35) * 100) / 100));
  void loud;
  const tone = chosenTone; // el mismo tono toda la conversación: cambiarlo por pedazo suena a otra voz
  const a = b.n < 5 ? 0.5 : 0.15; // al inicio aprende rápido, luego se estabiliza
  b.wps = b.wps + (p.wps - b.wps) * a;
  b.db = b.db + (p.db - b.db) * a;
  b.n++;
  return { speed, tone, base: b };
}

/**
 * El reconocedor a veces manda un trozo que repite el final del anterior («¿Qué tal? ¿Cómo va todo?» y luego
 * «tal cómo va todo? Quisiera…»). Quita del inicio del texto nuevo las palabras que ya iban al final del anterior.
 */
function dropOverlap(prev, text) {
  const norm = w => strip(w);
  const a = String(prev || '').trim().split(/\s+/).filter(Boolean), b = String(text || '').trim().split(/\s+/).filter(Boolean);
  for (let k = Math.min(8, a.length, b.length); k >= 2; k--) {
    let same = true;
    for (let i = 0; i < k; i++) if (norm(a[a.length - k + i]) !== norm(b[i])) { same = false; break; }
    if (same) return b.slice(k).join(' ');
  }
  return text;
}

/**
 * ¿Lo que dijo el otro mientras tu voz suena es una interrupción de verdad, o solo una muletilla
 * («yeah», «okay», «uh-huh», «I see», «ajá»)? Las muletillas no cortan tu frase.
 *   'stop'  → te piden parar («wait», «sorry», «hold on», «espera»): se calla ya.
 *   'real'  → el otro empezó a hablar en serio (3+ palabras con contenido): se calla.
 *   'maybe' → 1–2 palabras con contenido: solo baja un poco el volumen, sin cortar.
 *   'no'    → muletilla o ruido: sigue igual.
 */
// Muletillas de una palabra (variantes como las escribe el reconocedor) y frases de acuerdo que se quitan enteras.
const BACKCHANNEL = new Set(('yes yeah yep yup yea ya ok okay k uh huh uhhuh mhm mmhm mmhmm mhmm mm hmm hm um umm ah aha oh wow '
  + 'right sure exactly cool great nice good perfect alright totally indeed really interesting awesome true thanks '
  + 'sí si ajá aja claro vale bueno ya perfecto exacto listo correcto entiendo genial dale okey').split(/\s+/));
const BACKCHANNEL_PHRASES = [
  'i see what you mean', 'that makes sense', 'makes sense', 'sounds good', 'sounds great', 'i agree', 'of course', 'for sure',
  'go ahead', 'go on', 'no problem', 'no worries', 'i see', 'got it', 'i understand', 'i know', "that's right", 'that is right',
  "that's true", "that's great", 'thank you', 'all right', 'uh huh', 'a ha', 'oh yeah', 'me too', 'de acuerdo', 'tiene sentido',
].sort((x, y) => y.length - x.length);
const INTERRUPT_STOP = /\b(wait|hold on|sorry|excuse me|one (second|sec|moment)|hang on|stop|espera|esperate|perdón|perdon|disculpa|un momento|un segundo)\b/i;
function classifyInterruption(text) {
  const t = String(text || '').toLowerCase();
  if (INTERRUPT_STOP.test(t)) return 'stop';
  let clean = ' ' + t.replace(/[^\p{L}\p{N}'\s-]/gu, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  for (const ph of BACKCHANNEL_PHRASES) while (clean.includes(' ' + ph + ' ')) clean = clean.replace(' ' + ph + ' ', ' ');
  const rest = clean.trim();
  if (rest && BACKCHANNEL_PHRASES.some(ph => ph.startsWith(rest + ' '))) return 'no'; // va diciendo «I…» de «I see»: aún nada
  const words = rest.split(/\s+/).filter(Boolean);
  const content = words.filter(w => !BACKCHANNEL.has(w));
  if (content.length >= 3 || (content.length >= 2 && words.length >= 4)) return 'real';
  if (content.length >= 1) return 'maybe';
  return 'no';
}

/**
 * Cómo habló la persona → cómo debe sonar la voz en español.
 * speed: su ritmo (letras por segundo de voz, sin las pausas) comparado con el ritmo natural de la voz clonada (ref).
 * lively: 0 = plano o serio, 1 = muy entusiasta; sale de cuánto sube y baja el tono, más «¡!» y la risa.
 */
function speechStyle(pcm, text, ref = 15, laughing = false) {
  const D = 2, R = 8000, N = 320, x = new Float32Array(Math.floor(pcm.length / D));
  for (let i = 0; i < x.length; i++) x[i] = pcm[i * D] / 32768;
  const hop = 160, rms = [];
  for (let o = 0; o + N <= x.length; o += hop) { let e = 0; for (let i = o; i < o + N; i++) e += x[i] * x[i]; rms.push(Math.sqrt(e / N)); }
  const loud = Math.max(1e-6, ...rms), on = rms.map(v => v > loud * 0.12), secs = on.filter(Boolean).length * hop / R, notes = [];
  for (let f = 0; f < rms.length; f += 2) {
    if (!on[f]) continue;
    const o = f * hop; let best = 0, lag = 0;
    for (let l = 18; l <= 107; l++) { // 75 a 450 Hz: de un hombre a una niña
      let a = 0, b = 0, c = 0;
      for (let i = o; i + l < o + N; i += 2) { a += x[i] * x[i + l]; b += x[i] * x[i]; c += x[i + l] * x[i + l]; }
      const r = a / Math.sqrt(b * c + 1e-12); if (r > best + 0.02) { best = r; lag = l; }
    }
    if (best > 0.6) notes.push(12 * Math.log2(R / lag));
  }
  const letters = (String(text || '').match(/\p{L}|\p{N}/gu) || []).length;
  const speed = secs > 0.6 && letters > 8 ? Math.min(1.15, Math.max(0.85, letters / secs / ref)) : 1;
  let lively = 0.4, span = 0;
  if (notes.length > 8) {
    const s = [...notes].sort((a, b) => a - b), q = p => s[Math.floor((s.length - 1) * p)]; // del 10 al 90 %: los errores de tono no cuentan
    span = q(0.9) - q(0.1);
    lively = Math.min(1, Math.max(0, (span - 3) / 8));
  }
  if (/[¡!]/.test(text)) lively = Math.min(1, lively + 0.2);
  if (laughing) lively = 1;
  return { speed: Math.round(speed * 100) / 100, lively: Math.round(lively * 100) / 100, letters, span, rate: secs > 0.6 && letters > 8 ? letters / secs : 0 };
}

/**
 * Cada quien tiene su tono y su ritmo: una niña sube y baja más que un adulto sin estar eufórica. Se compara a la persona consigo misma:
 * hablando como siempre, la voz sale igual a la elegida; más alegre o más rápida que de costumbre, se nota.
 */
function ownStyle(s, base, ref, text = '', laughing = false) {
  const b = base || { span: 9, rate: ref, n: 0 }, a = b.n < 6 ? 0.35 : 0.1, near = (x, y, r) => Math.max(y / r, Math.min(y * r, x));
  const lively = laughing ? 1 : Math.max(0, Math.min(1, 0.4 + (s.span ? (s.span - b.span) / 8 : 0) + (/[¡!]/.test(text) ? 0.25 : 0)));
  const speed = s.rate ? 1 + 0.35 * (s.rate / ref - 1) + 0.5 * (s.rate / b.rate - 1) : 1;
  if (!laughing) base = { span: s.span ? b.span + (near(s.span, b.span, 1.8) - b.span) * a : b.span, rate: s.rate ? b.rate + (near(s.rate, b.rate, 1.5) - b.rate) * a : b.rate, n: b.n + 1 };
  return { style: { speed, lively }, base };
}
/** La voz no puede saltar de ritmo ni de ánimo entre pedazos de una misma idea: suena a robot. Hablando de corrido cambia muy de a poco. */
function easeStyle(p, s, going) {
  const step = (a, b, max) => Math.round((a + Math.max(-max, Math.min(max, b - a))) * 100) / 100;
  return { speed: step(p.speed, Math.max(0.92, Math.min(1.12, s.speed)), going ? 0.02 : 0.06), lively: step(p.lively, s.lively, going ? 0.08 : 0.3) };
}
/**
 * El otro y quien habla cayeron juntos en el mismo tramo («Hola, Rachel, ¿cómo estás?» pegado a lo de ella): se quitan del inicio
 * o del final las palabras que acaban de sonar en la llamada, solo si ese pedazo de audio también es eco. isEcho(desde, hasta) en 0..1.
 */
function dropHeardEdge(text, heard, isEcho) {
  const norm = w => w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ]/g, '');
  const raw = String(text).split(/\s+/), w = raw.map(norm), n = w.length;
  const has = list => { const t = list.filter(x => x.length > 2); return t.length >= 2 && heard.some(h => { for (let i = 0; i + t.length <= h.length; i++) if (t.every((x, k) => x === h[i + k])) return true; return false; }); };
  for (let k = n - 1; k >= 2; k--) {
    if (has(w.slice(n - k)) && isEcho(Math.max(0, 1 - k / n - 0.05), 1)) return raw.slice(0, n - k).join(' ').trim();
    if (has(w.slice(0, k)) && isEcho(0, Math.min(1, k / n + 0.05))) return raw.slice(k).join(' ').trim();
  }
  return text;
}

/** Tono de la voz (Hz) en cada cuadro de 40 ms con sonido. */
function pitchTrack(pcm) {
  const out = [];
  for (let o = 0; o + 1280 <= pcm.length; o += 320) {
    let e = 0; for (let i = 0; i < 640; i++) e += pcm[o + i] * pcm[o + i];
    let best = 0, at = 0;
    if (e > 640 * 150 * 150) for (let lag = 40; lag <= 210; lag++) { // 76 a 400 Hz
      let c = 0, b = 0; for (let i = 0; i < 640; i += 2) { c += pcm[o + i] * pcm[o + i + lag]; b += pcm[o + i + lag] * pcm[o + i + lag]; }
      const r = 2 * c / Math.sqrt(e * 2 * b + 1); if (r > best + 0.02) { best = r; at = lag; }
    }
    out.push(best > 0.6 ? 16000 / at : 0);
  }
  return out;
}
/** «Me gusta el pan.» o «Me gusta el pan…» (y sigue): si la voz no bajó al final, o la frase quedó colgando, el punto pasa a coma. */
function openEnd(text, pcm, cut) {
  if (!/[^.]\.$/.test(text)) return text;
  const bare = text.slice(0, -1);
  if (cut || ContinuousChunker.dangling(bare)) return bare + ','; // cut: lo cortó la app a mitad de camino, no la persona
  if (!pcm || pcm.length < 16000 || bare.split(/\s+/).length < 4) return text;
  const v = pitchTrack(pcm).filter(Boolean);
  if (v.length < 25) return text;
  const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
  return med(v.slice(-6)) > med(v) * 1.35 ? bare + ',' : text;
}

/** «A ver, eh…», «Cuéntame de…», «Un momento»: sigue pensando qué decir; todavía no hay que contestarle. */
function stillThinking(text) {
  const t = String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (/(\.\.\.?|…)$/.test(t)) return true;
  const w = t.replace(/[^a-z0-9ñ ]/g, ' ').trim();
  return /(^|\s)(eh|em|este|mmm*|por ejemplo|digamos|o sea|a ver|osea|entonces|cuentame de|hablame de|dime de)$/.test(w) || /^(un momento|un ratito|espera|esperate|dejame pensar)$/.test(w) || ContinuousChunker.dangling(w);
}

if (typeof module !== 'undefined') module.exports = { stillThinking, ownStyle, easeStyle, dropHeardEdge, openEnd, pitchTrack, speechStyle, classifyInterruption, dropOverlap, prosodyStyle, TranscriptState, SentenceJoiner, ContinuousChunker, EarlyCommit, deepgramUrl, DEEPGRAM_PARAMS };
