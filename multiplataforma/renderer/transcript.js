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

if (typeof module !== 'undefined') module.exports = { TranscriptState, SentenceJoiner, ContinuousChunker, deepgramUrl, DEEPGRAM_PARAMS };
