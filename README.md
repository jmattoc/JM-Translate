# JM-Translate

Traducción de voz bidireccional en vivo **Español ↔ Inglés** para entrevistas y reuniones técnicas (Meet, Teams, Zoom, etc.), sin que la otra parte configure nada.

- **Ellos → yo:** escucho en español (voz) y/o leo subtítulos.
- **Yo → ellos:** hablo en español y ellos me oyen en inglés (micrófono virtual).
- **Copiloto IA (opcional):** si la pregunta no está en tu banco, propone una respuesta corta en inglés sencillo basada en tu perfil (API de Claude; ver docs/07 §9).
- **Oculta sus ventanas al compartir pantalla** (casilla «Ocultar al compartir pantalla»).
- Traducción 100 % local, sin costo, sin guardar datos (el copiloto es lo único que usa la nube).

## Versión multiplataforma (Windows y Mac)

[multiplataforma/](multiplataforma/README.md): **JM Copilot**, asistente multifuncional para reuniones: subtítulos en español, tu voz en inglés en tiempo real y una base de conocimiento por cliente. Funciona en Mac y Windows.

## Documentación

| Documento | Contenido |
|---|---|
| [docs/01-alcance.md](docs/01-alcance.md) | Objetivo, requisitos, alcance y fuera de alcance |
| [docs/02-arquitectura.md](docs/02-arquitectura.md) | Pipeline, componentes, stack y decisiones técnicas |
| [docs/03-plan-y-riesgos.md](docs/03-plan-y-riesgos.md) | Fases, riesgos, resultados de pruebas |
| [docs/04-mejoras.md](docs/04-mejoras.md) | Lista priorizada de mejoras |
| [docs/05-plataformas.md](docs/05-plataformas.md) | Mac, Android y arquitectura de servidor |
| [docs/06-instalacion.md](docs/06-instalacion.md) | Cómo reconstruir el entorno y los modelos desde cero |
| [docs/07-guia-entrevista.md](docs/07-guia-entrevista.md) | Guía práctica para usarlo en una entrevista: preparación, atajos y plan B |

## Estado

MVP funcional en Windows: subtítulos y voz "ellos → yo", voz en inglés "yo → ellos" por micrófono virtual, voz propia opcional. Ver docs/03 para los resultados medidos.
