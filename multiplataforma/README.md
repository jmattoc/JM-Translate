# JM Copilot (Windows y Mac)

Ventana flotante para entrevistas en inglés:

- **Subtítulos en español** de lo que dice el entrevistador, casi en tiempo real (se ve el inglés mientras habla y la traducción al terminar cada frase).
- **Copiloto IA:** cuando el entrevistador termina de hablar, propone una respuesta corta en inglés sencillo, basada solo en tu perfil, con su traducción debajo. Tú la lees con tu voz.
- **Respuestas adaptadas a la oferta:** pega el aviso en Ajustes; **📋 Práctica** prepara las 30 preguntas más probables con respuesta, ideas clave y pronunciación.
- **⚡ Responder** (Cmd/Ctrl+Option+K): pide la respuesta ya, sin esperar la pausa. **🔑 Ideas clave**: guía corta para decirlo con tus palabras.
- **🎤 Practicar:** lees la respuesta en voz alta y te marca en rojo las palabras que no se entendieron. **🎭 Simulacro:** la app te hace las preguntas en voz alta, te escucha y te corrige.
- **🕘 Historial** de la sesión y **📝 Resumen de la entrevista** (se guarda en Documentos/JM Copilot).
- **Teleprompter en el celular:** actívalo en Ajustes y abre en el celular el enlace que aparece (misma wifi).
- **Ocultar al compartir pantalla** y **siempre encima**. Atajo para mostrar u ocultar: Ctrl+Alt+J (Mac: Cmd+Option+J).

## Cómo se usa (lo de todos los días)

| Botón | Para qué |
|---|---|
| **▶ Empezar a hablar** | Enciende tu voz y los subtítulos en español. Antes eliges en qué idioma te escuchan y quién habla |
| **🔇 Callar mi voz** | Corta tu voz al instante; otra vez, vuelve (atajo Cmd/Ctrl+Option+V) |
| **🧠 Lo que sé** | Tus notas por cliente; «Oye Jarvis…», aprender de lo que se escucha y «Responder por mí» |

La primera vez, una guía de tres pasos pide las claves, revisa el micrófono virtual y prueba la voz.

- **Sale en inglés:** quien habla en español se oye en inglés, con la voz clonada de la cuenta de ElevenLabs.
- **Sale en español:** se oye lo mismo que se dice, con esa voz y siguiendo el ritmo y el entusiasmo de quien habla. Por defecto lee el texto con tu voz (empieza en ~0.3 s; en la comparación fue lo que mejor sonó). En **⋯ → Comparar voces en español** grabas una frase, la escuchas con cada método y eliges. ElevenLabs cobra ~1000 créditos por minuto de audio.
- **Español + «Solo yo»:** sale tu voz real, sin convertir y sin demora. Si alguien habla en inglés, se pasa al español.
- **Cualquiera / Solo yo:** se cambia en cualquier momento, también mientras hablas. «Solo yo» ignora otras voces (pide registrar tu voz 20 s) y avisa si descartó alguna. Con «Cualquiera», avisen en la reunión quién está hablando.
- La clave de ElevenLabs permite usar esa voz: compártela solo con quien autorices.

Lo demás está en **⋯** (solo subtítulos, sugerencias, pantalla, modo reunión, historial, práctica). Lo que quede encendido se ve como etiqueta bajo la barra.

- **Responder por mí:** si escribes tu nombre, solo contesta cuando te nombran («Oye Javier, ¿cómo va…?»), con lo que está en tus notas confirmadas. Si preguntan en español, contesta en español.
- **Aprender de lo que se escucha:** resume decisiones, fechas y compromisos en las notas del cliente activo. Si algo cambia, propone reemplazar la nota vieja. Nada aprendido se dice con tu voz hasta que lo confirmas.

## Consumo

Un solo motor de voz en memoria para la reunión, tu micrófono y el entrenador (`engine.js`). Medido en Linux con 2 núcleos: ~0.94 GB de RAM con los dos canales a la vez (antes, un proceso por canal: ~1.77 GB). Se cierra solo tras un minuto sin uso.

## Qué necesitas

| Servicio | Para qué | Dónde | Costo aproximado |
|---|---|---|---|
| Anthropic (Claude) | Copiloto y traducción | console.anthropic.com → API Keys | Centavos por entrevista |
| Motor local (por defecto) | Voz a texto dentro de tu computadora: Parakeet + Silero VAD | Lo descarga «Iniciar JM Copilot» (~490 MB, una vez) | Gratis, sin internet |
| Deepgram (opcional) | Voz a texto en la nube | console.deepgram.com → API Keys | Trae 200 USD de crédito gratis |

## Instalar y abrir

Necesitas Node.js 20 o posterior. En Mac, lo más fácil es copiar `Iniciar JM Copilot.command` a tu carpeta `~/Projects` y abrirlo con doble clic: descarga, instala, baja el motor de voz y abre la app.

```bash
cd multiplataforma
npm install
npm start
```

En la app, abre **⚙ Ajustes**, pega tus dos claves y tu perfil (sirve tal cual `mi-base-entrevista.txt` de ingles-conversado) y guarda. Para probar sin audio, escribe una pregunta abajo y pulsa **Preguntar**.

En Windows: copia `Iniciar JM Copilot.cmd` a cualquier carpeta y ábrelo con doble clic (necesita Node.js y Git).

Para un instalador: `npm run dist:mac` (en una Mac) o `npm run dist:win` (en Windows). La app instalada baja sola el motor de voz (~490 MB) la primera vez.

## Audio de la reunión

| Sistema | Opción recomendada | Alternativa |
|---|---|---|
| **Windows** | «Audio del sistema» | Entrada de VB-Cable si ya lo usas |
| **Mac** (macOS 14.2+) | «Audio del sistema»; la primera vez macOS pide permiso de grabación de audio/pantalla | Instala **BlackHole 2ch**, crea un «Dispositivo de salida múltiple» (tus audífonos + BlackHole) en Configuración de Audio MIDI y elige «BlackHole 2ch» en la app |

Con `npm start` en Mac, el permiso aparece a nombre de «Electron». Si «Audio del sistema» no entrega sonido, usa BlackHole.

## Ocultar al compartir pantalla: lo que hay que saber

- **Windows 10 (2004+) y 11:** funciona con Zoom, Teams y Meet al compartir la pantalla completa.
- **Mac:** en macOS 15 o posterior, Apple cambió la captura de pantalla y **varias apps igual muestran la ventana**. Compruébalo siempre antes de una entrevista: comparte pantalla en una llamada de prueba (o graba con QuickTime) y mira si aparece.
- En cualquier sistema, lo más seguro es **compartir solo la ventana** que te piden (por ejemplo, el navegador o el editor), no la pantalla completa.

## Pruebas

```bash
npm test                                           # lógica: subtítulos, fin de turno, copiloto (API simulada)
xvfb-run -a npx electron test/smoke.js             # Linux sin pantalla: abre la app y guarda capturas
```

## 🗣 Mi voz en inglés

Hablas en español al micrófono y la reunión te escucha en inglés, con tu propia voz si la clonas.

Cómo funciona: tu micrófono → voz a texto en tu computadora (español) → Claude lo pasa a inglés hablado → ElevenLabs (o OpenAI) genera la voz → se reproduce en un **micrófono virtual** que eliges como micrófono en Meet, Teams, Zoom o WhatsApp.

1. Instala el micrófono virtual: Mac → BlackHole 2ch (`brew install blackhole-2ch`); Windows → VB-CABLE (vb-audio.com/Cable).
2. Ajustes → «Mi voz en inglés»: pega la clave de ElevenLabs, elige la salida «BlackHole 2ch» (Windows: «CABLE Input») y pulsa **Clonar mi voz** (lees un texto durante un minuto).
3. En la reunión, elige como micrófono «BlackHole 2ch» (Windows: «CABLE Output»); la app ya no cambia el micrófono de toda la computadora. Usa audífonos.
4. Pulsa **▶ Empezar a hablar**. Habla en frases cortas: cada pausa breve se traduce y suena (≈1,5–3 s).

Para hablar con tu voz real (sin traducir), vuelve a elegir tu micrófono normal en la reunión.

### ⚡ Modo continuo (sin huecos) — activado por defecto
Para que la conversación fluya como con un intérprete humano, con tu voz clonada:
- **No espera la frase entera.** El motor corta en pausas cortitas (0.28 s) y cada pedazo que *se entiende solo* se traduce al instante. Si el pedazo queda colgando («el servidor que…», «porque…»), espera 0.7 s por si sigues (`ContinuousChunker` en `renderer/transcript.js`).
- **Tiene sentido de corrido.** Cada pedazo nuevo se traduce sabiendo lo que ya se dijo en inglés, para continuarlo sin repetirlo (`buildVoiceRequest(..., prev)` en `ai.js`).
- **Audio sin silencios.** ElevenLabs/OpenAI entregan audio crudo (PCM 24 kHz) que se pone en una sola línea de tiempo: cada pedazo empieza justo donde termina el anterior, mientras tú sigues hablando (`PcmPlayer` en `renderer/continuous.js`).
- **Alcanza si se atrasa.** Si hay más de 2.5 s de voz en cola, el siguiente pedazo sale un 8–15 % más rápido (sin cambiar el tono).
- **Se calla si te interrumpen.** Si la otra persona empieza a hablar (≥ 2 palabras, que no sean tu propia voz volviendo), tu voz baja suavecito y se calla en ~0.5–1 s; lo pendiente se descarta.
- No hace falta pulsar para hablar. Se apaga en Ajustes → «Modo continuo (sin huecos)». **Usa audífonos.**

## Versiones del español, para comparar

Ninguna se borró: están en el historial de Git (`git checkout <versión>` para volver a una).

| Versión | Qué tiene |
| --- | --- |
| `724a58f` | Voz elegida (opción 5), con ritmo y entusiasmo |
| `4d8234f` | + filtro de eco por sonido |
| `10300f0` | + reconocedor fijo en español, frases unidas |
| `d3143ac` | + prueba de voz, aviso de audífonos, menos retraso |
| `6a9a253` | + cortes en pausas reales, sin palabras repetidas, se acomoda a los audífonos |
| `677f739` | + comparación con Deepgram |
| `567371b` | + Deepgram en el micrófono, con botón |

## Conversar con mi asistente

Botón **💬 Conversar con mi asistente** (inicio o menú ⋯). Habla con tu voz clonada, sabe lo que está en «Lo que sé» y en tu perfil, recuerda la charla y muestra ánimo: risas, suspiros, fastidio. Si lo interrumpes, se calla.
Usa Claude para pensar y Eleven v4 Turbo para la voz; si tu plan no la incluye, sigue con la voz normal, sin risas. Es una IA y lo dice si se lo preguntan en serio: avisa a las personas si va a hablar con ellas.
