// Llamadas a la API de Claude (Anthropic): traducción de subtítulos, copiloto de respuestas
// (en streaming, para que el inglés aparezca mientras se escribe) y preparación por oferta.
// Corre en el proceso principal de Electron: la clave nunca se usa desde la página.

const API_URL = process.env.JMC_ANTHROPIC_URL || 'https://api.anthropic.com/v1/messages';

const COPILOT_RULES = `You help a Spanish-speaking candidate in a live job interview held in English.
The candidate will read your answer aloud, and their spoken English is basic.

Rules:
- Answer in the first person, as the candidate, using ONLY facts from the PROFILE. Never invent employers, numbers, tools or stories.
- If a TARGET JOB is given, choose the facts from the profile that best match what that job asks for, and use the job's own words for skills when they are true for the candidate.
- If the profile does not cover it, give an honest short answer (for example, say you have not used that tool but explain the closest experience you have).
- Simple English (B1 level): short sentences, common words, no idioms. 2 to 4 sentences, at most 60 words.
- If the interviewer is not asking anything (small talk, "can you hear me?", sharing screen), give a very short natural reply.
- If the interviewer's words are not in English, or are clearly not addressed to the candidate (an ad, a video, background noise), reply with exactly: SKIP

Reply with exactly these five lines and nothing else, in this order:
KEYS: <3 to 5 very short English key phrases that outline the answer, separated by " → ", e.g. "Keycloak SSO → 6 apps → one login → fewer support tickets">
EN: <answer in English>
PRON: <the same English answer written so a Spanish speaker can read it aloud, Spanish spelling, stressed syllable in CAPITALS, e.g. "ai jav mor dan TÉR-tin yirs ov ex-PI-rien-s">
ES: <the same answer in Spanish>
HINT: <3-6 words in Spanish: what they asked>`;

const TRANSLATE_SYSTEM = `Translate the interviewer's words from English to natural Latin American Spanish.
Keep technical terms that developers say in English as they are (.NET, Kubernetes, CI/CD, pipeline, deploy, backlog, sprint, stakeholders, etc.).
Reply ONLY with the translation, nothing else.`;

const PREP_RULES = `You prepare a Spanish-speaking candidate (basic spoken English) for a job interview in English.
Using the TARGET JOB and the candidate PROFILE, write the 30 questions this interviewer is most likely to ask (mix: introduction, experience, leadership, architecture/technical for this stack, behavioral/STAR, salary/availability, questions for them).
For each, write the candidate's answer following these rules: first person, ONLY facts from the profile, simple B1 English, 2-4 short sentences, at most 60 words.
Reply ONLY with a JSON array, no other text: [{"q": "<question in English>", "qes": "<question in Spanish>", "keys": "<3-5 short English key phrases separated by ' → '>", "en": "<answer>", "pron": "<answer in Spanish-style spelling for pronunciation, stressed syllable in CAPITALS>", "es": "<answer in Spanish>"}]`;

/** System prompt as blocks: the long, stable part (rules + profile + job) is cached so repeated questions answer faster. */
function systemBlocks(rules, profile, job) {
  const text = rules
    + '\n\nPROFILE:\n' + (profile && profile.trim() ? profile.trim() : '(no profile yet: answer briefly and generically)')
    + (job && job.trim() ? '\n\nTARGET JOB:\n' + job.trim() : '');
  return [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
}

function buildCopilotRequest(question, context, profile, model, job) {
  const recent = (context || []).slice(-6).map(c => `- ${c}`).join('\n');
  const user = (recent ? `Earlier in the interview they said:\n${recent}\n\n` : '') + `Interviewer now: ${question}`;
  return { model, max_tokens: 700, system: systemBlocks(COPILOT_RULES, profile, job), messages: [{ role: 'user', content: user }] };
}

function buildTranslateRequest(text, model) {
  return { model, max_tokens: 300, system: TRANSLATE_SYSTEM, messages: [{ role: 'user', content: text }] };
}

function buildPrepRequest(profile, job, model) {
  return {
    model,
    max_tokens: 16000,
    system: systemBlocks(PREP_RULES, profile, job),
    messages: [{ role: 'user', content: 'Prepare the 30 questions and answers now.' }],
  };
}

/** Lee la respuesta del copiloto (líneas EN/PRON/ES/HINT), también a medias mientras llega en streaming. */
function parseCopilotReply(text) {
  const t = String(text || '');
  if (/^\s*SKIP\b/.test(t)) return { keys: '', en: '', es: '', pron: '', hint: '', skip: true };
  const field = name => {
    const m = t.match(new RegExp(`(?:^|\\n)\\s*${name}:\\s*([\\s\\S]*?)(?=\\n\\s*(?:KEYS|EN|PRON|ES|HINT):|$)`));
    return m ? m[1].trim() : '';
  };
  const out = { keys: field('KEYS'), en: field('EN'), pron: field('PRON'), es: field('ES'), hint: field('HINT'), skip: false };
  if (!out.en && !/(?:^|\n)\s*(KEYS|EN|PRON|ES|HINT):/.test(t)) out.en = t.trim(); // respuesta sin formato: se muestra igual
  return out;
}

function parseJsonArray(text) {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) throw new Error('La IA no devolvió la lista de preguntas.');
  return JSON.parse(text.slice(start, end + 1));
}

function headers(apiKey) {
  if (!apiKey) throw new Error('Falta la clave de Anthropic (Ajustes).');
  return { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
}

async function failure(res) {
  const data = await res.json().catch(() => ({}));
  return new Error(`La API respondió ${res.status}: ${data?.error?.message || res.statusText}`);
}

async function callClaude(apiKey, body, timeoutMs = 15000) {
  const res = await fetch(API_URL, { method: 'POST', headers: headers(apiKey), body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw await failure(res);
  const data = await res.json();
  return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
}

/** Streaming: llama a onText con todo el texto recibido hasta ahora, cada vez que llega un trozo. */
async function streamClaude(apiKey, body, onText, timeoutMs = 20000) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify({ ...body, stream: true }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw await failure(res);
  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      let ev;
      try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        text += ev.delta.text;
        onText(text);
      } else if (ev.type === 'error') {
        throw new Error(ev.error?.message || 'error de la API');
      }
    }
  }
  return text;
}

async function copilot(cfg, question, context, onPartial) {
  const t0 = Date.now();
  let firstMs = 0;
  const body = buildCopilotRequest(question, context, cfg.profile, cfg.model, cfg.job);
  const text = await streamClaude(cfg.anthropicKey, body, partial => {
    if (!firstMs) firstMs = Date.now() - t0;
    if (onPartial) onPartial(parseCopilotReply(partial));
  });
  return { ...parseCopilotReply(text), ms: Date.now() - t0, firstMs };
}

async function translate(cfg, text) {
  return (await callClaude(cfg.anthropicKey, buildTranslateRequest(text, cfg.model), 10000)).trim();
}

/** Prepara las 30 preguntas más probables para la oferta, con respuesta y pronunciación. */
async function prepare(cfg) {
  const model = cfg.prepModel || cfg.model;
  const text = await streamClaude(cfg.anthropicKey, buildPrepRequest(cfg.profile, cfg.job, model), () => {}, 180000);
  return parseJsonArray(text).filter(x => x && x.q && x.en);
}

module.exports = { buildCopilotRequest, buildTranslateRequest, buildPrepRequest, parseCopilotReply, parseJsonArray, copilot, translate, prepare };
