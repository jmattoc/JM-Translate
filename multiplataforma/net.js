// Conexiones que se mantienen abiertas con la IA y con ElevenLabs: cada frase se ahorra el "apretón de manos"
// inicial (100–300 ms desde Lima). Si algo falla, se usa el fetch normal.
const nativeFetch = globalThis.fetch;
let fetchKeep = (url, init) => globalThis.fetch(url, init);
try {
  const undici = require('undici');
  const agent = new undici.Agent({ keepAliveTimeout: 120000, keepAliveMaxTimeout: 600000, connections: 8 });
  let broken = false; // si las conexiones mantenidas fallan una vez, se vuelve al fetch normal
  fetchKeep = (url, init = {}) => {
    if (globalThis.fetch !== nativeFetch || broken) return globalThis.fetch(url, init); // en las pruebas, fetch simulado
    return undici.fetch(url, { ...init, dispatcher: agent }).catch(err => {
      if (init.signal && init.signal.aborted) throw err;
      broken = true;
      return globalThis.fetch(url, init);
    });
  };
} catch { /* sin undici: fetch normal */ }

/** Abre (o mantiene vivas) las conexiones antes de que hables. No cuesta créditos. */
function warm(cfg) {
  const opts = { signal: AbortSignal.timeout(5000) };
  const jobs = [];
  if (cfg.anthropicKey) {
    jobs.push(fetchKeep('https://api.anthropic.com/v1/models?limit=1', { ...opts, headers: { 'x-api-key': cfg.anthropicKey, 'anthropic-version': '2023-06-01' } }));
  }
  if (cfg.elevenKey && (cfg.ttsProvider || 'elevenlabs') === 'elevenlabs') {
    jobs.push(fetchKeep('https://api.elevenlabs.io/v1/models', { ...opts, headers: { 'xi-api-key': cfg.elevenKey } }));
  }
  return Promise.allSettled(jobs.map(p => p.then(r => r.arrayBuffer().catch(() => {}))));
}

module.exports = { fetchKeep, warm };
