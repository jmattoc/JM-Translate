const { fetchKeep } = require('./net');
// Llamadas a la API de Claude (Anthropic): traducción de subtítulos, copiloto de respuestas
// (en streaming, para que el inglés aparezca mientras se escribe) y preparación por oferta.
// Corre en el proceso principal de Electron: la clave nunca se usa desde la página.

const API_URL = process.env.JMC_ANTHROPIC_URL || 'https://api.anthropic.com/v1/messages';

// En vivo no hay tiempo para que el modelo «piense» antes de responder: Haiku 5.5 lo hace por defecto,
// tarda más y a veces se gasta el límite sin escribir nada.
const NO_THINK = { type: 'disabled' };

const COPILOT_RULES = `You are the conversation assistant of a Spanish-speaking software professional in a meeting held in English (work meetings, client calls or job interviews).
Suggest what they could answer, in their own voice. Their spoken English is basic, so they may say it in Spanish through a translator or read it.

Rules:
- Answer in the first person, as the candidate. Facts about the candidate (employers, roles, years, projects, numbers, tools they used) come ONLY from the PROFILE: never invent them.
- Technical or general questions (how something works, which approach is better, a concept, a trade-off) are not about the profile: answer them correctly with your own expert knowledge, and link to the candidate's real experience only when the profile supports it.
- If a TARGET JOB is given, choose the facts from the profile that best match what that job asks for, and use the job's own words for skills when they are true for the candidate.
- If the profile does not cover it, give an honest short answer (for example, say you have not used that tool but explain the closest experience you have).
- Short and precise: 1 to 3 short sentences, at most 40 words. Lead with the direct answer, then one concrete detail. Simple English (B1 level), common words, no idioms.
- If the interviewer is not asking anything (small talk, "can you hear me?", sharing screen), give a very short natural reply.
- If the text mixes Spanish and English, answer the English question in it (usually at the end).
- Only if there is no English question or remark for the user at all (an ad, a video, background noise, only Spanish), reply with exactly: SKIP

Reply with exactly these five lines and nothing else, in this order (Spanish first, it is shown first):
ES: <the answer in Spanish, split into 2 or 3 short chunks of at most 10 words each, separated by " | ". Each chunk is one complete idea the user can say in one breath, e.g. "Vertical es más CPU y RAM en un servidor | Horizontal es sumar más servidores | Horizontal para alta disponibilidad y mucho tráfico">
KEYS: <3 to 5 very short English key phrases that outline the answer, separated by " → ", e.g. "Keycloak SSO → 6 apps → one login → fewer support tickets">
EN: <answer in English>
PRON: <the same English answer written so a Spanish speaker can read it aloud, Spanish spelling, stressed syllable in CAPITALS, e.g. "ai jav mor dan TÉR-tin yirs ov ex-PI-rien-s">
HINT: <3-6 words in Spanish: what they asked>`;

const TRANSLATE_SYSTEM = `Translate what the other person said so the user sees it in both languages:
- If it is in English, translate it to natural Latin American Spanish.
- If it is in Spanish, translate it to natural spoken English (so the user also learns how to say it).
Keep technical terms that developers say in English as they are (.NET, Kubernetes, CI/CD, pipeline, deploy, backlog, sprint, stakeholders, etc.).
Reply ONLY with the translation, nothing else. The user message says the target language: always translate, never return the original unchanged.`;

const PREP_RULES = `You prepare a Spanish-speaking candidate (basic spoken English) for a job interview in English.
Using the TARGET JOB and the candidate PROFILE, write the 30 questions this interviewer is most likely to ask (mix: introduction, experience, leadership, architecture/technical for this stack, behavioral/STAR, salary/availability, questions for them).
For each, write the candidate's answer following these rules: first person, ONLY facts from the profile, simple B1 English, 2-4 short sentences, at most 60 words.
Reply ONLY with a JSON array, no other text: [{"q": "<question in English>", "qes": "<question in Spanish>", "keys": "<3-5 short English key phrases separated by ' → '>", "en": "<answer>", "pron": "<answer in Spanish-style spelling for pronunciation, stressed syllable in CAPITALS>", "es": "<answer in Spanish>"}]`;

const SUMMARY_RULES = `You coach a Spanish-speaking candidate (basic spoken English) after a job interview held in English.
You get what the interviewer said and the answers the assistant suggested. Write the report IN SPANISH, in Markdown, short and practical:
## Qué te preguntaron
(each question in one line: English, then Spanish)
## Qué salió bien
## Qué mejorar
(concrete: topics where the profile was weak, follow-up questions they may ask next time)
## Para practicar antes de la próxima
(5 questions with a short better answer in simple English)
Use only facts from the PROFILE for the candidate's experience.`;

const FEEDBACK_RULES = `You are a friendly English pronunciation and speaking coach for a Spanish speaker with basic English.
You get the QUESTION, the MODEL answer and what the speech recognizer heard when the candidate SAID it.
Reply with exactly these lines:
SCORE: <0-100, how close and clear it was>
ES: <2-3 short sentences in Spanish: what was good, which words to repeat and how to say them (Spanish-style spelling)>
BETTER: <the candidate's own answer, corrected into simple natural English, keeping their ideas>`;

const SAY_RULES = `A Spanish-speaking candidate in a live job interview in English tells you, IN SPANISH, what they want to say now.
Turn it into what they should say in English: first person, simple B1 English, short sentences, natural and polite, same meaning (do not add facts; you may use the PROFILE only to fix names of companies or tools).
If the Spanish is a question for the interviewer, write it as a polite question.
Reply with exactly these lines and nothing else:
KEYS: <3 to 5 very short English key phrases separated by " → ">
EN: <what to say in English>
PRON: <the English written for a Spanish speaker to read aloud, Spanish spelling, stressed syllable in CAPITALS>
ES: <what they said, cleaned up, in Spanish>
HINT: <3-6 words in Spanish: what it is about>`;

// Glosario editable (glosario.txt): términos que deben salir exactos y cómo suele oírlos mal el reconocimiento de voz.
function loadGlossary() {
  try {
    return require('fs').readFileSync(require('path').join(__dirname, 'glosario.txt'), 'utf8')
      .split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).join('\n');
  } catch { return ''; }
}
const GLOSSARY = loadGlossary();
const GLOSSARY_BLOCK = GLOSSARY
  ? `\n\nGLOSSARY (left side = exact term to use in English; right side = how speech recognition may mis-hear it in Spanish). Always write the left-side term:\n${GLOSSARY}`
  : '';

const VOICE_RULES = `You are a live voice interpreter for a Spanish speaker in a work video call held in English.
They speak Spanish into the microphone; your English text is read aloud right away with a synthetic voice in their name.
Rules:
- Translate what they said into natural spoken English, first person, same meaning and tone. Do not add facts, opinions or greetings that were not said.
- Sound like a fluent professional in a meeting, not like a word-for-word translation: use the phrasing a native speaker would use for the same idea. Examples: "Hola equipo, ¿cómo está el equipo?" → "Hi team, how's everyone doing?"; "¿Me escuchan?" → "Can you hear me?"; "Les comento que..." → "Just to let you know, ..."; "Estoy de acuerdo contigo" → "I agree with you"; "Ya está desplegado en QA" → "It's already deployed to QA". Change the wording, never the meaning, the facts or the numbers.
- Clean up gently, like a good interpreter: drop Spanish fillers and false starts ("eh", "este", "pues", "o sea", "bueno" at the start, "¿no?" at the end, "de repente" used as a filler, repeated words, restarted phrases) and say the idea once, clearly. Never add ideas, examples or claims that were not said, and never drop real content.
- Keep numbers, durations and the direction of every change exactly ("from four hours to minutes" must stay faster, never slower).
- Keep it short and clear: spoken style, short sentences. Keep technical terms, product names and numbers exactly (C#, .NET, Keycloak, AWS, SQL Server...).
- The Spanish comes from speech recognition and may have errors or cut words: fix obvious recognition mistakes using the context.
- If it is only a filler or noise with no content ("eh", "este...", "o sea", "mmm"), reply with exactly: SKIP
- If it is an unfinished sentence that still carries content, translate what is there; never drop content. In live continuous mode you get the speech in short pieces: translate each piece so it sounds natural when spoken right after the previous one, and do not end it with a period if the Spanish clearly continues.
- They always speak Spanish. If the text is entirely in English (whole English sentences, not just English technical terms inside Spanish), it is the other person's voice leaking into the microphone: reply with exactly SKIP.
Reply with the English text only, nothing else: never explain, never comment on the glossary or on recognition errors.`;

/** System prompt as blocks: the long, stable part (rules + profile + job) is cached so repeated questions answer faster. */
function systemBlocks(rules, profile, job) {
  const text = rules + GLOSSARY_BLOCK
    + '\n\nPROFILE:\n' + (profile && profile.trim() ? profile.trim() : '(no profile yet: answer briefly and generically)')
    + (job && job.trim() ? '\n\nTARGET JOB:\n' + job.trim() : '');
  return [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];
}

function buildCopilotRequest(question, context, profile, model, job, screenJpeg) {
  const recent = (context || []).slice(-6).map(c => `- ${c}`).join('\n');
  const user = (recent ? `Earlier in the interview they said:\n${recent}\n\n` : '') + `Interviewer now: ${question}`;
  // «Ver pantalla»: lo que se está compartiendo (Jira, un diagrama, un error) para que la sugerencia sea concreta.
  const content = screenJpeg
    ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: screenJpeg } },
      { type: 'text', text: 'The image is what is on screen right now in the meeting (a shared screen, ticket, diagram or code). Use it only if it helps answer; refer to concrete details from it.\n\n' + user }]
    : user;
  return { model, max_tokens: 900, thinking: NO_THINK, system: systemBlocks(COPILOT_RULES, profile, job), messages: [{ role: 'user', content }] };
}

// ¿Español o inglés? Cuenta palabras frecuentes de cada idioma (rápido, sin llamar a la IA).
const ES_HINT = new Set('el la los las de del que y en un una es por con para no se lo le mi tu yo como pero mas muy este esta eso hay estamos tengo usted ustedes buenos buenas gracias'.split(' '));
const EN_HINT = new Set('the you your what how why when where is are was were have has do does did can could would should will we they this that with for about and of to in on it my me be tell me through'.split(' '));
function looksSpanish(text) {
  const w = (text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-zñ]+/g) || [];
  const es = w.filter(x => ES_HINT.has(x)).length, en = w.filter(x => EN_HINT.has(x)).length;
  return es > en;
}

function buildTranslateRequest(text, model) {
  const target = looksSpanish(text) ? 'English' : 'Latin American Spanish';
  return { model, max_tokens: 300, thinking: NO_THINK, system: [{ type: 'text', text: TRANSLATE_SYSTEM + GLOSSARY_BLOCK, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: `Translate to ${target}:\n${text}` }] };
}

// prev (modo continuo): lo que ya se dijo en inglés de la misma idea. El pedazo nuevo debe continuar desde ahí.
function buildVoiceRequest(spanish, context, model, prev) {
  const recent = (context || []).slice(-6).map(c => `- ${c}`).join('\n');
  const cont = prev ? `Already spoken aloud just now (English, do NOT repeat it): "${prev}"\nThe new Spanish may continue that same sentence: translate ONLY the new part so it flows right after it, without repeating or re-introducing it.\n\n` : '';
  const user = (recent ? `Recent conversation (for context only, do not translate):\n${recent}\n\n` : '') + cont + `Translate now: ${spanish}`;
  return { model, max_tokens: 400, thinking: NO_THINK, system: [{ type: 'text', text: VOICE_RULES + GLOSSARY_BLOCK, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: user }] };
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

// Pedido «de respaldo»: a veces una respuesta se queda trabada varios segundos (en el registro: 1 de cada 30).
// Si la primera no responde en hedgeMs, se lanza otra igual y gana la que llegue primero; la otra se cancela.
async function hedged(run, hedgeMs) {
  if (!hedgeMs) return run(AbortSignal.timeout(20000), () => true);
  const ctrls = [];
  let winner = -1;
  const launch = i => {
    const c = new AbortController();
    ctrls[i] = c;
    const sig = AbortSignal.any([c.signal, AbortSignal.timeout(15000)]);
    // claim(): la primera que entrega texto se queda con el pedido; las demás se cancelan.
    const claim = () => { if (winner === -1) { winner = i; ctrls.forEach((x, j) => { if (j !== i && x) x.abort(); }); } return winner === i; };
    return run(sig, claim);
  };
  return new Promise((resolve, reject) => {
    let failed = 0, started = 1;
    const done = i => v => { if (winner === -1 || winner === i) { winner = i; ctrls.forEach((x, j) => { if (j !== i && x) x.abort(); }); clearTimeout(t); resolve(v); } };
    const fail = i => err => { if (winner === i) return reject(err); if (++failed >= started && winner === -1) { clearTimeout(t); reject(err); } };
    launch(0).then(done(0), fail(0));
    const t = setTimeout(() => { if (winner === -1) { started = 2; if (module.exports.onHedge) module.exports.onHedge(); launch(1).then(done(1), fail(1)); } }, hedgeMs);
  });
}

async function callClaude(apiKey, body, timeoutMs = 15000, hedgeMs = 0) {
  return hedged(async (signal) => {
    const res = await fetchKeep(API_URL, { method: 'POST', headers: headers(apiKey), body: JSON.stringify(body), signal: hedgeMs ? signal : AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw await failure(res);
    const data = await res.json();
    return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  }, hedgeMs);
}

/** Streaming: llama a onText con todo el texto recibido hasta ahora, cada vez que llega un trozo. */
async function streamClaude(apiKey, body, onText, timeoutMs = 20000, hedgeMs = 0) {
  if (hedgeMs) return hedged((signal, claim) => streamOnce(apiKey, body, t => { if (claim()) onText(t); }, signal), hedgeMs);
  return streamOnce(apiKey, body, onText, AbortSignal.timeout(timeoutMs));
}

async function streamOnce(apiKey, body, onText, signal) {
  const res = await fetchKeep(API_URL, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });
  if (!res.ok) throw await failure(res);
  const decoder = new TextDecoder();
  let buf = '';
  let text = '';
  let stop = '';
  let usageIn = 0, usageOut = 0;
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
      } else if (ev.type === 'message_start' && ev.message?.usage) {
        usageIn = (ev.message.usage.input_tokens || 0) + (ev.message.usage.cache_read_input_tokens || 0) + (ev.message.usage.cache_creation_input_tokens || 0);
      } else if (ev.type === 'message_delta' && (ev.delta?.stop_reason || ev.usage)) {
        if (ev.delta?.stop_reason) stop = ev.delta.stop_reason;
        if (ev.usage?.output_tokens) usageOut = ev.usage.output_tokens;
      } else if (ev.type === 'error') {
        throw new Error(ev.error?.message || 'error de la API');
      }
    }
  }
  if (module.exports.onUsage) try { module.exports.onUsage({ input: usageIn, output: usageOut }); } catch { /* */ }
  streamClaude.lastStop = stop; // por qué terminó (end_turn, max_tokens, refusal…): sirve para el registro
  return text;
}

async function copilot(cfg, question, context, onPartial, screenJpeg) {
  const t0 = Date.now();
  let firstMs = 0;
  const body = buildCopilotRequest(question, context, cfg.profile, cfg.model, cfg.job, screenJpeg);
  const text = await streamClaude(cfg.anthropicKey, body, partial => {
    if (!firstMs) firstMs = Date.now() - t0;
    if (onPartial) onPartial(parseCopilotReply(partial));
  });
  const out = { ...parseCopilotReply(text), ms: Date.now() - t0, firstMs, stop: streamClaude.lastStop };
  if (!text.trim()) out.es = out.es || `(La IA no devolvió sugerencia: ${out.stop || 'sin texto'})`;
  return out;
}

async function translate(cfg, text) {
  return (await callClaude(cfg.anthropicKey, buildTranslateRequest(text, cfg.model), 10000, 1800)).trim();
}

/** Prepara las 30 preguntas más probables para la oferta, con respuesta y pronunciación. */
async function prepare(cfg) {
  const model = cfg.prepModel || cfg.model;
  const text = await streamClaude(cfg.anthropicKey, buildPrepRequest(cfg.profile, cfg.job, model), () => {}, 180000);
  return parseJsonArray(text).filter(x => x && x.q && x.en);
}

/** «Dilo en español»: lo que quieres decir, en inglés sencillo para leerlo (en streaming). */
async function sayInEnglish(cfg, spanish, context, onPartial) {
  const t0 = Date.now();
  let firstMs = 0;
  const recent = (context || []).slice(-4).map(c => `- ${c}`).join('\n');
  const body = {
    model: cfg.model,
    max_tokens: 600,
    thinking: NO_THINK,
    system: systemBlocks(SAY_RULES, cfg.profile, ''),
    messages: [{ role: 'user', content: (recent ? `The interviewer just said:\n${recent}\n\n` : '') + `I want to say (Spanish): ${spanish}` }],
  };
  const text = await streamClaude(cfg.anthropicKey, body, partial => {
    if (!firstMs) firstMs = Date.now() - t0;
    if (onPartial) onPartial(parseCopilotReply(partial));
  });
  return { ...parseCopilotReply(text), ms: Date.now() - t0, firstMs };
}

/** «Mi voz en inglés»: español dicho al micrófono → inglés para leer en voz alta. '' si era ruido o relleno. */
async function speakAs(cfg, spanish, context) {
  const t0 = Date.now();
  const out = (await callClaude(cfg.anthropicKey, buildVoiceRequest(spanish, context, cfg.model), 10000)).trim();
  const clean = out.split(/\n+/).map(x => x.trim()).filter(Boolean).pop() || '';
  return { en: /^SKIP\b/.test(clean) ? '' : clean.replace(/^["“]|["”]$/g, ''), ms: Date.now() - t0 };
}

/** Igual que speakAs, pero entrega el inglés frase por frase mientras la IA lo escribe.
 *  onSentence(texto) se llama con cada frase lista. Devuelve { en, ms, skip }. */
async function speakAsStream(cfg, spanish, context, onSentence, prev) {
  const t0 = Date.now();
  let sent = 0;        // caracteres ya entregados
  let skip = false;
  const take = (text, final) => {
    if (skip) return;
    const rest = text.slice(sent);
    if (sent === 0 && /^\s*["“]?SKIP\b/.test(text)) { skip = true; return; }
    if (sent === 0 && !final && text.trim().length < 5) return; // aún no se sabe si es SKIP
    const re = /[^.!?\n]*?[A-Za-z][^.!?\n]*?(?:[.!?]+["”]?(?=\s)|\n)/g;
    let m, upto = 0;
    while ((m = re.exec(rest))) {
      const end = m.index + m[0].length;
      const piece = rest.slice(upto, end);
      if (piece.trim().split(/\s+/).length < 3) continue; // muy corta ("Sure."): se junta con la siguiente
      upto = end;
      const c = cleanVoice(piece);
      if (c) onSentence(c);
    }
    sent += upto;
    if (final && cleanVoice(text.slice(sent))) { onSentence(cleanVoice(text.slice(sent))); sent = text.length; }
  };
  const full = await streamClaude(cfg.anthropicKey, buildVoiceRequest(spanish, context, cfg.model, prev), t => take(t, false), 10000, 1500);
  take(full, true);
  return { en: skip ? '' : cleanVoice(full.replace(/\n+/g, ' ')), ms: Date.now() - t0, skip };
}
/** «Mi daily»: lo que hiciste/harás en español → frases cortas en inglés con pronunciación, para leerlas tú. */
async function daily(cfg, spanish) {
  const body = {
    model: cfg.model, max_tokens: 700, thinking: NO_THINK,
    system: `You prepare a short daily stand-up update in English for a Spanish-speaking software tech lead who will SAY IT HIMSELF.
Use only what the user wrote; never invent tasks. Simple B1 English, short sentences.
Reply with lines only, in this format, one line per sentence (3 to 7 lines), Yesterday first, then Today, then Blockers:
EN: <sentence> || PRON: <same sentence written for a Spanish speaker to read aloud, Spanish spelling, stressed syllable in CAPITALS>${GLOSSARY_BLOCK}`,
    messages: [{ role: 'user', content: spanish }],
  };
  const text = await streamClaude(cfg.anthropicKey, body, () => {}, 20000);
  return text.split('\n').map(l => l.match(/EN:\s*(.*?)\s*\|\|\s*PRON:\s*(.*)/)).filter(Boolean).map(m => ({ en: m[1].trim(), pron: m[2].trim() }));
}

const cleanVoice = t => String(t || '').trim().replace(/^["“]|["”]$/g, '').trim();

/** Resumen y consejos después de una entrevista. session: { heard: [texto], answers: [{q, en}] } */
async function summarize(cfg, session) {
  const heard = (session.heard || []).slice(-200).map(h => `- ${h}`).join('\n') || '(nothing)';
  const answers = (session.answers || []).map(a => `Q: ${a.q}\nSuggested: ${a.en}`).join('\n\n') || '(none)';
  const body = {
    model: cfg.model,
    max_tokens: 4000,
    system: systemBlocks(SUMMARY_RULES, cfg.profile, cfg.job),
    messages: [{ role: 'user', content: `INTERVIEWER SAID:\n${heard}\n\nSUGGESTED ANSWERS:\n${answers}` }],
  };
  return (await streamClaude(cfg.anthropicKey, body, () => {}, 120000)).trim();
}

/** Corrige una respuesta dicha en voz alta (práctica y simulacro). */
async function feedback(cfg, question, model, said) {
  const body = {
    model: cfg.model,
    max_tokens: 600,
    thinking: NO_THINK,
    system: FEEDBACK_RULES,
    messages: [{ role: 'user', content: `QUESTION: ${question || '(practice)'}\nMODEL: ${model || '(none: judge the answer itself)'}\nSAID: ${said || '(nothing was heard)'}` }],
  };
  const t = (await callClaude(cfg.anthropicKey, body, 20000)).trim();
  const get = name => { const m = t.match(new RegExp(`(?:^|\\n)\\s*${name}:\\s*([\\s\\S]*?)(?=\\n\\s*(?:SCORE|ES|BETTER):|$)`)); return m ? m[1].trim() : ''; };
  return { score: parseInt(get('SCORE'), 10) || 0, es: get('ES'), better: get('BETTER') };
}

/** Compara lo que se quería decir con lo que reconoció el motor: marca cada palabra como dicha o no. */
function compareWords(expected, heard) {
  const norm = w => w.toLowerCase().replace(/[^a-z0-9']/g, '');
  const exp = String(expected || '').split(/\s+/).filter(Boolean);
  const got = String(heard || '').split(/\s+/).map(norm).filter(Boolean);
  const e = exp.map(norm);
  // LCS para alinear sin castigar palabras de más
  const dp = Array.from({ length: e.length + 1 }, () => new Array(got.length + 1).fill(0));
  for (let i = e.length - 1; i >= 0; i--) for (let j = got.length - 1; j >= 0; j--) {
    dp[i][j] = e[i] && e[i] === got[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const ok = new Array(e.length).fill(false);
  for (let i = 0, j = 0; i < e.length && j < got.length;) {
    if (e[i] && e[i] === got[j]) { ok[i] = true; i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  const words = exp.map((w, i) => ({ w, ok: ok[i] || !e[i] }));
  const counted = e.filter(Boolean).length || 1;
  return { words, score: Math.round(100 * ok.filter(Boolean).length / counted) };
}

// ── «Lo que sé»: tus notas (base de conocimiento) y responder por ti ──
// Solo responde con lo que está en tus notas: si no lo cubren, found=false y no dice nada.
function buildKbRequest(question, context, notes, model, now = new Date()) {
  const when = now.toLocaleString('es-PE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const list = (notes || []).map(n => `- ${n.text}${n.at ? ` (anotado el ${new Date(n.at).toLocaleDateString('es-PE')})` : ''}`).join('\n');
  const recent = (context || []).slice(-6).map(c => `- ${c}`).join('\n');
  const system = `You speak on behalf of Javier in a live call. Right now it is ${when}.
Javier's notes (the ONLY facts you may use):
${list || '(no notes)'}

Rules:
- If the other person is asking or telling Javier something that these notes clearly answer, reply as Javier: first person, natural spoken Latin American Spanish, warm and brief (1–2 short sentences).
- Never invent facts, dates, prices, names, promises or commitments that are not in the notes. Do not agree to new things.
- If the notes do not clearly answer it, if it is not addressed to Javier, or if it is small talk, return found=false.
Reply ONLY with JSON: {"found": true|false, "answer": "...", "why": "which note you used, in a few words"}`;
  const user = (recent ? `Earlier in the call:\n${recent}\n\n` : '') + `The other person just said: ${question}`;
  return { model, max_tokens: 300, thinking: NO_THINK, system: [{ type: 'text', text: system }], messages: [{ role: 'user', content: user }] };
}
async function answerFromKb(cfg, question, context, notes) {
  const t0 = Date.now();
  if (!notes || !notes.length) return { found: false, ms: 0 };
  const text = await callClaude(cfg.anthropicKey, buildKbRequest(question, context, notes, cfg.model), 12000, 2500);
  let r = {};
  try { r = JSON.parse(String(text).slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { r = { found: false }; }
  const answer = String(r.answer || '').trim();
  return { found: !!r.found && !!answer, answer, why: r.why || '', ms: Date.now() - t0 };
}

// ── Jarvis: órdenes por voz («Oye Jarvis, anota que…»), preguntas privadas y aprender de las reuniones ──
const nowEs = now => now.toLocaleString('es-PE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function parseJson(text, fallback) {
  const t = String(text || ''); const a = Math.min(...['{', '['].map(c => { const i = t.indexOf(c); return i < 0 ? Infinity : i; }));
  const b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return fallback; }
}
function buildJarvisCommandRequest(command, notes, model, now = new Date(), contexts = []) {
  const ctxs = (contexts || []).join(', ') || 'General';
  const list = (notes || []).map((n, i) => `${i}. ${n.text}`).join('\n') || '(none)';
  const system = `You are Jarvis, Javier's private assistant. It is ${nowEs(now)}. Javier just said a command to you in Spanish (speech-to-text, may have small errors).
His current notes:
${list}

Decide what he wants and reply ONLY with JSON:
- Save something to remember: {"action":"add","note":"<the fact, clean, in Spanish, third person about Javier, with absolute dates (e.g. 'el lunes 29 de diciembre') instead of 'mañana'>","scope":"today|week|always"}
  scope: "today" if it only matters today, "week" if it is about the next days, otherwise "always".
- Delete a note: {"action":"remove","index":<number of the note>}
- Switch client/context (current list: ${ctxs}): {"action":"context","name":"<client name as he said it>"}  (e.g. «cambia a Cálidda», «estoy con Contasis»)
- A question for you (about his notes or anything else): {"action":"ask","question":"<the question>"}
- Nothing clear: {"action":"none"}`;
  return { model, max_tokens: 300, thinking: NO_THINK, system: [{ type: 'text', text: system }], messages: [{ role: 'user', content: command }] };
}
async function jarvisCommand(cfg, command, notes, contexts) {
  const text = await callClaude(cfg.anthropicKey, buildJarvisCommandRequest(command, notes, cfg.model, new Date(), contexts), 12000, 2500);
  return parseJson(text, { action: 'none' });
}
/** Pregunta privada: primero tus notas; si no alcanza, busca en internet. Responde corto en español. */
async function jarvisAsk(cfg, question, notes, context) {
  const t0 = Date.now();
  const list = (notes || []).map(n => `- ${n.text}`).join('\n') || '(none)';
  const recent = (context || []).slice(-6).map(c => `- ${c}`).join('\n');
  const body = {
    model: cfg.model, max_tokens: 700, thinking: NO_THINK,
    system: [{ type: 'text', text: `You are Jarvis, Javier's private assistant during his calls. It is ${nowEs(new Date())}. Only Javier hears you.
His notes:
${list}
${recent ? 'Recent conversation in the call:\n' + recent + '\n' : ''}
Answer in Latin American Spanish, spoken style, 1–3 short sentences, straight to the point. Use his notes first. If they do not cover it and it needs current or external facts, use web search. If you are not sure, say so briefly.` }],
    messages: [{ role: 'user', content: question }],
    tools: cfg.kbWeb === false ? undefined : [{ type: 'web_search_20250305', name: 'web_search', max_uses: 2 }],
  };
  const res = await fetchKeep(API_URL, { method: 'POST', headers: headers(cfg.anthropicKey), body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw await failure(res);
  const data = await res.json();
  const blocks = data.content || [];
  const answer = blocks.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  const web = blocks.some(b => b.type === 'server_tool_use');
  const sources = [];
  for (const b of blocks) for (const c of (b.citations || [])) if (c.url && !sources.includes(c.url)) sources.push(c.url);
  return { answer, web, sources: sources.slice(0, 3), ms: Date.now() - t0 };
}
/** Aprender de la conversación: datos útiles para después (decisiones, fechas, compromisos), sin repetir lo que ya sabe. */
function buildLearnRequest(lines, notes, model, now = new Date()) {
  const list = (notes || []).map((n, i) => `${i}. ${n.text}`).join('\n') || '(none)';
  const convo = (lines || []).map(l => `${l.who === 'me' ? 'Javier' : 'Other'}: ${l.text}`).join('\n');
  const system = `You help Javier remember his work conversations. It is ${nowEs(now)}.
Already known (do not repeat): 
${list}

From the conversation, extract only concrete facts useful later: decisions, agreed dates or deadlines, commitments (who does what), names and roles, project facts, numbers. Skip small talk, opinions and anything uncertain. Write each fact in Spanish, short, self-contained, with absolute dates. Do not include passwords, card numbers or personal sensitive data.
If a fact updates or corrects one of the known notes (for example, a date that moved), add "replaces" with that note's number and write the full updated fact.
Reply ONLY with a JSON array (can be empty): [{"text":"...","scope":"today|week|always","replaces":<number, optional>}]. At most 5 items.`;
  return { model, max_tokens: 500, thinking: NO_THINK, system: [{ type: 'text', text: system }], messages: [{ role: 'user', content: convo || '(empty)' }] };
}
async function learnFromConversation(cfg, lines, notes) {
  if (!lines || lines.length < 2) return [];
  const text = await callClaude(cfg.anthropicKey, buildLearnRequest(lines, notes, cfg.model), 20000);
  const arr = parseJson(text, []);
  return Array.isArray(arr) ? arr.filter(x => x && typeof x.text === 'string' && x.text.trim()).slice(0, 5) : [];
}

/** ¿La frase está claramente en inglés? (para la salida en español: solo entonces hay que traducir) */
const EN_COMMON = new Set('the you your what how why when where is are was were have has do does did can could would should will we they this that with for about and of to in on it my me be i'.split(' '));
const ES_COMMON = new Set('el la los las de que y en un una es por con para no se lo mi tu yo como pero mas muy este esta eso hay estamos tengo me'.split(' '));
function looksEnglish(text) {
  const w = String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]+/g) || [];
  const en = w.filter(x => EN_COMMON.has(x)).length, es = w.filter(x => ES_COMMON.has(x)).length;
  return w.length >= 2 && en >= 1 && en > es * 2;
}

module.exports = { streamClaude, looksEnglish, buildJarvisCommandRequest, jarvisCommand, jarvisAsk, buildLearnRequest, learnFromConversation, buildKbRequest, answerFromKb, buildCopilotRequest, buildTranslateRequest, buildPrepRequest, parseCopilotReply, parseJsonArray, copilot, translate, prepare, summarize, feedback, compareWords, sayInEnglish, speakAs, speakAsStream, daily, buildVoiceRequest, GLOSSARY, looksSpanish };
