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

if (typeof module !== 'undefined') module.exports = { TranscriptState, deepgramUrl, DEEPGRAM_PARAMS };
