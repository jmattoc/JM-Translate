// Llamadas a la API de Claude (Anthropic): traducción de subtítulos y copiloto de respuestas.
// Corre en el proceso principal de Electron: la clave nunca se usa desde la página.

const API_URL = process.env.JMC_ANTHROPIC_URL || 'https://api.anthropic.com/v1/messages';

const COPILOT_SYSTEM = `You help a Spanish-speaking candidate in a live job interview held in English.
The candidate will read your answer aloud, and their spoken English is basic.

Rules:
- Answer in the first person, as the candidate, using ONLY facts from the PROFILE. Never invent employers, numbers, tools or stories.
- If the profile does not cover it, give an honest short answer (for example, say you have not used that tool but explain the closest experience you have).
- Simple English (B1 level): short sentences, common words, no idioms. 2 to 4 sentences, at most 60 words.
- If the interviewer is not asking anything (small talk, "can you hear me?", sharing screen), give a very short natural reply.
- If the interviewer's words are not in English, or are clearly not addressed to the candidate (an ad, a video, background noise), reply with {"skip": true}.
- Reply ONLY with JSON: {"en": "<answer in English>", "es": "<the same answer in Spanish>", "pron": "<the English answer written so a Spanish speaker can read it aloud, using Spanish spelling, word by word, stressed syllable in CAPITALS, e.g. 'ai jav mor dan TÉR-tin yirs ov ex-PI-rien-s'>", "hint": "<3-6 words in Spanish: what they asked>"}

PROFILE:
`;

const TRANSLATE_SYSTEM = `Translate the interviewer's words from English to natural Latin American Spanish.
Keep technical terms that developers say in English as they are (.NET, Kubernetes, CI/CD, pipeline, deploy, backlog, sprint, stakeholders, etc.).
Reply ONLY with the translation, nothing else.`;

function buildCopilotRequest(question, context, profile, model) {
  const recent = (context || []).slice(-6).map(c => `- ${c}`).join('\n');
  const user = (recent ? `Earlier in the interview they said:\n${recent}\n\n` : '') + `Interviewer now: ${question}`;
  return {
    model,
    max_tokens: 600,
    system: COPILOT_SYSTEM + (profile && profile.trim() ? profile.trim() : '(no profile yet: answer briefly and generically)'),
    messages: [{ role: 'user', content: user }],
  };
}

function buildTranslateRequest(text, model) {
  return { model, max_tokens: 300, system: TRANSLATE_SYSTEM, messages: [{ role: 'user', content: text }] };
}

/** Acepta JSON puro o rodeado de texto/```; si no hay JSON, devuelve el texto como inglés. */
function parseCopilotReply(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const o = JSON.parse(text.slice(start, end + 1));
      return { en: String(o.en ?? '').trim(), es: String(o.es ?? '').trim(), pron: String(o.pron ?? '').trim(), hint: String(o.hint ?? '').trim(), skip: o.skip === true };
    } catch { /* sigue abajo */ }
  }
  return { en: text.trim(), es: '', pron: '', hint: '', skip: false };
}

async function callClaude(apiKey, body, timeoutMs = 15000) {
  if (!apiKey) throw new Error('Falta la clave de Anthropic (Ajustes).');
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`La API respondió ${res.status}: ${data?.error?.message || res.statusText}`);
  return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
}

async function copilot(cfg, question, context) {
  const t0 = Date.now();
  const text = await callClaude(cfg.anthropicKey, buildCopilotRequest(question, context, cfg.profile, cfg.model));
  return { ...parseCopilotReply(text), ms: Date.now() - t0 };
}

async function translate(cfg, text) {
  return (await callClaude(cfg.anthropicKey, buildTranslateRequest(text, cfg.model), 10000)).trim();
}

module.exports = { buildCopilotRequest, buildTranslateRequest, parseCopilotReply, copilot, translate };
