"""Copiloto de entrevista: propone una respuesta corta en inglés sencillo a partir de tu perfil.

Usa la API de Claude (Anthropic). Solo se envía la pregunta reconocida, las últimas frases
del entrevistador y tu perfil (data/perfil.txt). No se guarda nada.

Configuración (en data/, fuera de git):
  data/anthropic-key.txt  ->  tu clave de API (o la variable de entorno ANTHROPIC_API_KEY)
  data/perfil.txt         ->  tu CV e historias (por ejemplo, mi-base-entrevista.txt de ingles-conversado)
Modelo: variable JMT_COPILOT_MODEL (por defecto claude-haiku-5-5, el más rápido).
"""
import json
import os
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "data")
API_URL = os.environ.get("JMT_ANTHROPIC_URL", "https://api.anthropic.com/v1/messages")
MODEL = os.environ.get("JMT_COPILOT_MODEL", "claude-haiku-5-5")

SYSTEM = """You help a Spanish-speaking candidate in a live job interview held in English.
The candidate will read your answer aloud, and their spoken English is basic.

Rules:
- Answer in the first person, as the candidate, using ONLY facts from the PROFILE. Never invent employers, numbers, tools or stories.
- If the profile does not cover it, give an honest short answer (for example, say you have not used that tool but explain the closest experience you have).
- Simple English (B1 level): short sentences, common words, no idioms. 2 to 4 sentences, at most 60 words.
- If the interviewer is not asking anything (small talk, "can you hear me?", sharing screen), give a very short natural reply.
- Reply ONLY with JSON: {"en": "<answer in English>", "es": "<the same answer in Spanish>", "hint": "<3-6 words in Spanish: what they asked>"}

PROFILE:
"""


def _read(name):
    try:
        with open(os.path.join(DATA, name), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def api_key():
    return os.environ.get("ANTHROPIC_API_KEY") or _read("anthropic-key.txt")


def build_request(question, context):
    profile = _read("perfil.txt") or "(no profile yet: answer briefly and generically)"
    recent = "\n".join(f"- {c}" for c in (context or [])[-6:])
    user = (f"Earlier in the interview they said:\n{recent}\n\n" if recent else "") + f"Interviewer now: {question}"
    return {
        "model": MODEL,
        "max_tokens": 400,
        "system": SYSTEM + profile,
        "messages": [{"role": "user", "content": user}],
    }


def parse_reply(text):
    """Acepta JSON puro o rodeado de texto/```; si no hay JSON, devuelve el texto como inglés."""
    start, end = text.find("{"), text.rfind("}")
    if start >= 0 and end > start:
        try:
            obj = json.loads(text[start:end + 1])
            return {"en": str(obj.get("en", "")).strip(), "es": str(obj.get("es", "")).strip(),
                    "hint": str(obj.get("hint", "")).strip()}
        except json.JSONDecodeError:
            pass
    return {"en": text.strip(), "es": "", "hint": ""}


def answer(question, context=None, timeout=15):
    key = api_key()
    if not key:
        raise RuntimeError("Falta la clave de API: crea data/anthropic-key.txt con tu clave de Anthropic.")
    body = json.dumps(build_request(question, context)).encode("utf-8")
    req = urllib.request.Request(API_URL, data=body, method="POST", headers={
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
    })
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:300]
        raise RuntimeError(f"La API respondió {e.code}: {detail}") from e
    text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")
    out = parse_reply(text)
    out["ms"] = int((time.perf_counter() - t0) * 1000)
    return out


if __name__ == "__main__":
    import sys
    print(json.dumps(answer(" ".join(sys.argv[1:]) or "Tell me about yourself."), ensure_ascii=False, indent=2))
