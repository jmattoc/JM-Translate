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

No envía voz sintética: para eso sigue JM-Translate en Windows.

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

Para un instalador: `npm run dist:mac` (en una Mac) o `npm run dist:win` (en Windows).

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
