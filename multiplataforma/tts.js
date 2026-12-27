const { fetchKeep } = require('./net');
// Texto a voz en la nube para «Mi voz en inglés». Corre en el proceso principal: las claves no pasan por la página.
//   ElevenLabs: voz clonada (la tuya) o una voz de su catálogo; modelo flash, el más rápido.
//   OpenAI: voces predefinidas, más barato.
// Devuelve el audio MP3 como ArrayBuffer; la página lo reproduce en el dispositivo que elijas (micrófono virtual).

const ELEVEN_URL = process.env.JMC_ELEVEN_URL || 'https://api.elevenlabs.io';
const OPENAI_URL = process.env.JMC_OPENAI_URL || 'https://api.openai.com';
const ELEVEN_DEFAULT_VOICE = 'JBFqnCBsd6RMkjVDRZzb'; // «George», voz masculina del catálogo, por si aún no clonaste la tuya

async function fail(res, who) {
  let detail = '';
  try { const d = await res.json(); detail = d?.detail?.message || d?.detail || d?.error?.message || ''; } catch { /* sin cuerpo */ }
  if (typeof detail !== 'string') detail = JSON.stringify(detail);
  return new Error(`${who} respondió ${res.status}${detail ? ': ' + detail : ''}`);
}

// Tono de tu voz clonada. «calm» es el predeterminado: más estable y menos copia de la energía de la muestra,
// así no suena intensa ni como gritando. (ElevenLabs lee el texto: no copia el tono con que tú hablas.)
const VOICE_TONES = {
  // 0.75 aplanaba la entonación (sonaba a robot); 0.6 sigue tranquila pero con vida.
  calm: { stability: 0.6, similarity_boost: 0.8, style: 0, use_speaker_boost: false },
  normal: { stability: 0.6, similarity_boost: 0.78, style: 0, use_speaker_boost: true },
  expressive: { stability: 0.45, similarity_boost: 0.85, style: 0.2, use_speaker_boost: true },
};

/** Entusiasmo (0 a 1) → estabilidad. Hablando normal queda igual que la voz que elegiste (0.6); con alegría o fuerza, más expresiva. */
const stabilityFor = lively => Math.round((0.6 - 0.22 * Math.max(0, (lively - 0.4) / 0.6)) * 100) / 100;
function buildElevenRequest(cfg, text, opts = {}) {
  const voice = cfg.elevenVoiceId || ELEVEN_DEFAULT_VOICE;
  const model = cfg.elevenModel || 'eleven_flash_v2_5';
  // Nivel 2: casi igual de rápido que 3, pero sin recortar tanto la calidad (con 3 sonaba más metálico).
  const fast = model === 'eleven_flash_v2_5' ? '&optimize_streaming_latency=2' : '';
  return {
    url: `${ELEVEN_URL}/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128${fast}`,
    init: {
      method: 'POST',
      headers: { 'xi-api-key': cfg.elevenKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({
        text,
        model_id: model,
        ...(model === 'eleven_multilingual_v2' ? {} : { language_code: cfg.ttsLang || 'en' }), // ese modelo detecta el idioma solo
        // Lo que tu voz acaba de decir: así la entonación continúa en vez de arrancar cada pedazo como frase nueva.
        ...(opts.prevText ? { previous_text: String(opts.prevText).slice(-500) } : {}),
        ...(opts.nextText ? { next_text: String(opts.nextText).slice(0, 200) } : {}), // lo que viene: la frase no se cierra antes de tiempo
        voice_settings: { ...(VOICE_TONES[cfg.voiceTone2] || VOICE_TONES.calm), ...(cfg.voiceStability ? { stability: cfg.voiceStability } : {}), speed: cfg.voiceSpeed || 1.0 },
      }),
    },
  };
}

function buildOpenAiRequest(cfg, text) {
  return {
    url: `${OPENAI_URL}/v1/audio/speech`,
    init: {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.openaiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini-tts',
        voice: cfg.openaiVoice || 'onyx',
        input: text,
        instructions: cfg.voiceTone2 === 'expressive' ? 'Warm, friendly professional on a work video call. Natural pace.' : 'Calm, relaxed, soft-spoken professional on a work video call. Conversational volume, never loud. Natural pace.',
        response_format: 'mp3',
        speed: cfg.voiceSpeed || 1.0,
      }),
    },
  };
}

/** Texto en inglés → MP3. */
async function synthesize(cfg, text) {
  if (module.exports.onChars) try { module.exports.onChars(String(text || '').length); } catch { /* */ }
  const provider = cfg.ttsProvider || 'elevenlabs';
  let req;
  if (provider === 'openai') {
    if (!cfg.openaiKey) throw new Error('Falta la clave de OpenAI (Ajustes → Mi voz en inglés).');
    req = buildOpenAiRequest(cfg, text);
  } else {
    if (!cfg.elevenKey) throw new Error('Falta la clave de ElevenLabs (Ajustes → Mi voz en inglés).');
    req = buildElevenRequest(cfg, text);
  }
  const res = await fetchKeep(req.url, { ...req.init, signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    // Si la voz profesional falla, se sigue con tu voz instantánea y el modelo rápido: la frase no se pierde.
    if (provider !== 'openai' && cfg.elevenVoicePro && cfg.elevenInstantId) {
      if (module.exports.onProFail) try { module.exports.onProFail(res.status); } catch { /* */ }
      if (module.exports.onFallback) try { module.exports.onFallback(res.status); } catch { /* */ }
      return synthesize({ ...cfg, elevenVoiceId: cfg.elevenInstantId, elevenVoicePro: false, elevenModel: '' }, text);
    }
    throw await fail(res, provider === 'openai' ? 'OpenAI' : 'ElevenLabs');
  }
  return await res.arrayBuffer();
}

/** Igual que synthesize, pero entrega el MP3 por pedazos a medida que se genera (empieza a sonar antes).
 *  onChunk(Uint8Array). Devuelve el MP3 completo. */
//  opts.pcm: audio crudo (PCM 16 bits, 24 kHz, mono) en vez de MP3. Se puede poner un pedazo detrás de otro
//  sin ningún silencio entre medio: lo usa el modo continuo.
const PCM_RATE = 24000;
async function synthesizeStream(cfg, text, onChunk, opts = {}) {
  if (module.exports.onChars) try { module.exports.onChars(String(text || '').length); } catch { /* */ }
  const provider = cfg.ttsProvider || 'elevenlabs';
  let req;
  if (provider === 'openai') {
    if (!cfg.openaiKey) throw new Error('Falta la clave de OpenAI (Ajustes → Mi voz en inglés).');
    req = buildOpenAiRequest(cfg, text);
    if (opts.pcm) { const b = JSON.parse(req.init.body); b.response_format = 'pcm'; req.init.body = JSON.stringify(b); }
  } else {
    if (!cfg.elevenKey) throw new Error('Falta la clave de ElevenLabs (Ajustes → Mi voz en inglés).');
    req = buildElevenRequest(cfg, text, opts);
    req.url = req.url.replace('/v1/text-to-speech/' + encodeURIComponent(cfg.elevenVoiceId || ELEVEN_DEFAULT_VOICE), '$&/stream');
    if (opts.pcm) { req.url = req.url.replace('output_format=mp3_44100_128', 'output_format=pcm_' + PCM_RATE); req.init.headers = { ...req.init.headers, accept: 'audio/pcm' }; }
  }
  const res = await fetchKeep(req.url, { ...req.init, signal: AbortSignal.timeout(20000) });
  if (!res.ok) {
    // Falla pasajera (saturación 429 o error del servidor): se reintenta UNA vez con tu misma voz.
    // Antes se pasaba a la voz instantánea (más robótica) y se quedaba así hasta una hora.
    const transient = res.status === 429 || res.status >= 500;
    if (transient && !opts.retried) {
      if (module.exports.onRetry) try { module.exports.onRetry(res.status); } catch { /* */ }
      await new Promise(r => setTimeout(r, 250));
      return synthesizeStream(cfg, text, onChunk, { ...opts, retried: true });
    }
    if (provider !== 'openai' && cfg.elevenVoicePro && cfg.elevenInstantId) {
      // Solo si tu voz profesional ya no existe (la borraste) se cambia para siempre a la instantánea.
      if (!transient && module.exports.onProFail) try { module.exports.onProFail(res.status); } catch { /* */ }
      if (module.exports.onFallback) try { module.exports.onFallback(res.status); } catch { /* */ }
      return synthesizeStream({ ...cfg, elevenVoiceId: cfg.elevenInstantId, elevenVoicePro: false, elevenModel: '' }, text, onChunk, opts);
    }
    throw await fail(res, provider === 'openai' ? 'OpenAI' : 'ElevenLabs');
  }
  const parts = [];
  for await (const chunk of res.body) {
    const u = new Uint8Array(chunk);
    parts.push(u);
    onChunk(u);
  }
  return Buffer.concat(parts.map(p => Buffer.from(p)));
}

/**
 * Voz a voz: tu audio (PCM 16 bits, 16 kHz, mono) → el mismo audio con tu voz clonada. No pasa por texto, así que conserva
 * la emoción, el ritmo, las pausas y la risa de quien habla. Devuelve PCM de 24 kHz por pedazos.
 */
// ElevenLabs no publica tiempos para voz a voz: la app mide los dos con tu voz y usa el más rápido (cfg.stsModel).
const STS_MODELS = ['eleven_multilingual_sts_v2', 'eleven_voice_changer_v2'];
function buildConvertRequest(cfg, pcm) {
  const model = STS_MODELS.includes(cfg.stsModel) ? cfg.stsModel : STS_MODELS[0];
  const edge = Buffer.alloc(RATE_IN * 2 * 0.08); // un respiro al inicio y al final, para que no se coma la primera sílaba
  const audio = Buffer.concat([edge, Buffer.from(pcm.buffer || pcm, pcm.byteOffset || 0, pcm.byteLength), edge]);
  const b = '----jmcopilot' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  const field = (n, v) => `--${b}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`;
  const body = Buffer.concat([
    Buffer.from(field('model_id', model) + field('file_format', 'pcm_s16le_16')
      + field('voice_settings', JSON.stringify({ stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true }))
      + `--${b}\r\nContent-Disposition: form-data; name="audio"; filename="voz.pcm"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    audio, Buffer.from(`\r\n--${b}--\r\n`),
  ]);
  return {
    url: `${ELEVEN_URL}/v1/speech-to-speech/${encodeURIComponent(cfg.elevenStsVoice || cfg.elevenVoiceId || ELEVEN_DEFAULT_VOICE)}/stream?output_format=pcm_${PCM_RATE}`,
    init: { method: 'POST', headers: { 'xi-api-key': cfg.elevenKey, 'content-type': `multipart/form-data; boundary=${b}` }, body },
  };
}
const RATE_IN = 16000;
async function convertStream(cfg, pcm, onChunk) {
  if (!cfg.elevenKey) throw new Error('Falta la clave de ElevenLabs.');
  if (module.exports.onChars) try { module.exports.onChars(Math.round(pcm.byteLength / 2 / RATE_IN / 60 * 1000)); } catch { /* */ } // se cobra por minuto
  const req = buildConvertRequest(cfg, pcm);
  const res = await fetchKeep(req.url, { ...req.init, signal: AbortSignal.timeout(20000) });
  if (!res.ok) {
    // Algunas voces profesionales no sirven para voz a voz: se prueba con tu clon instantáneo antes de rendirse.
    if (cfg.elevenInstantId && cfg.elevenInstantId !== (cfg.elevenStsVoice || cfg.elevenVoiceId) && res.status !== 401 && res.status !== 429) return convertStream({ ...cfg, elevenStsVoice: cfg.elevenInstantId }, pcm, onChunk);
    throw await fail(res, 'ElevenLabs');
  }
  for await (const chunk of res.body) onChunk(new Uint8Array(chunk));
}

/** Clona tu voz en ElevenLabs a partir de una grabación (WAV). Devuelve el voice_id. */
async function cloneVoice(cfg, wav) {
  if (!cfg.elevenKey) throw new Error('Falta la clave de ElevenLabs.');
  const form = new FormData();
  form.append('name', CLONE_NAME);
  form.append('description', 'Voz de Javier para hablar en inglés en llamadas');
  form.append('remove_background_noise', 'true');
  form.append('files', new Blob([wav], { type: 'audio/wav' }), 'mi-voz.wav');
  const res = await fetch(`${ELEVEN_URL}/v1/voices/add`, {
    method: 'POST', headers: { 'xi-api-key': cfg.elevenKey }, body: form, signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw await fail(res, 'ElevenLabs');
  const data = await res.json();
  if (!data.voice_id) throw new Error('ElevenLabs no devolvió el id de la voz.');
  return data.voice_id;
}

const CLONE_NAME = 'JM Copilot - mi voz';

/** Busca en tu cuenta de ElevenLabs la voz clonada por JM Copilot (sirve en cualquier computadora). */
// Busca tu voz clonada por nombre. Prefiere la profesional ("JM Copilot - mi voz PRO") cuando ya terminó de entrenarse.
// Modelos en orden de preferencia para hablar en vivo: el más rápido primero.
const PRO_MODELS = ['eleven_flash_v2_5', 'eleven_v4_turbo', 'eleven_v4'];

function pickClonedVoice(voices) {
  const mine = (voices || []).filter(x => x.name && x.name.startsWith(CLONE_NAME));
  const readyModel = v => {
    const st = (v.fine_tuning && v.fine_tuning.state) || {};
    return PRO_MODELS.find(m => st[m] === 'fine_tuned') || Object.keys(st).find(m => st[m] === 'fine_tuned') || null;
  };
  // Para voz a voz, la profesional solo si está entrenada en ESE modelo; si no, suena peor que el clon instantáneo.
  const stsPro = m => mine.find(v => v.category === 'professional' && ((v.fine_tuning && v.fine_tuning.state) || {})[m] === 'fine_tuned');
  const inst = mine.find(v => v.name === CLONE_NAME && v.category !== 'professional');
  const pro = mine.find(v => v.category === 'professional' && readyModel(v));
  const stsVoice = (stsPro('eleven_multilingual_sts_v2') || inst || {}).voice_id || '';
  if (pro) return { stsVoice, id: pro.voice_id, pro: true, model: readyModel(pro), instantId: inst ? inst.voice_id : '' };
  return inst ? { stsVoice, id: inst.voice_id, pro: false, model: '', instantId: inst.voice_id } : null;
}

async function findClonedVoice(cfg) {
  if (!cfg.elevenKey) return null;
  try { return await checkKey(cfg); } catch { return null; }
}
/** Igual, pero si la clave no sirve lo dice (guía inicial). */
async function checkKey(cfg) {
  const res = await fetch(`${ELEVEN_URL}/v2/voices?search=${encodeURIComponent(CLONE_NAME)}&page_size=20`, {
    headers: { 'xi-api-key': cfg.elevenKey }, signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw await fail(res, 'ElevenLabs');
  return pickClonedVoice((await res.json()).voices);
}

/** PCM de 16 bits mono → archivo WAV. */
function pcmToWav(int16, rate = 16000) {
  const buf = Buffer.alloc(44 + int16.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + int16.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(int16.length * 2, 40);
  for (let i = 0; i < int16.length; i++) buf.writeInt16LE(int16[i], 44 + i * 2);
  return buf;
}

module.exports = { stabilityFor, VOICE_TONES, PCM_RATE, PRO_MODELS, synthesize, synthesizeStream, buildConvertRequest, convertStream, STS_MODELS, cloneVoice, findClonedVoice, checkKey, pickClonedVoice, CLONE_NAME, pcmToWav, buildElevenRequest, buildOpenAiRequest, ELEVEN_DEFAULT_VOICE };
