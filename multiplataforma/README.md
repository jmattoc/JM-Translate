# JM Copilot (Windows y Mac)

Ventana flotante para entrevistas en inglés:

- **Subtítulos en español** de lo que dice el entrevistador, casi en tiempo real (se ve el inglés mientras habla y la traducción al terminar cada frase).
- **Copiloto IA:** cuando el entrevistador termina de hablar, propone una respuesta corta en inglés sencillo, basada solo en tu perfil, con su traducción debajo. Tú la lees con tu voz.
- **Ocultar al compartir pantalla** y **siempre encima**. Atajo para mostrar u ocultar: Ctrl+Alt+J (Mac: Cmd+Option+J).

No envía voz sintética: para eso sigue JM-Translate en Windows.

## Qué necesitas

| Servicio | Para qué | Dónde | Costo aproximado |
|---|---|---|---|
| Anthropic (Claude) | Copiloto y traducción | console.anthropic.com → API Keys | Centavos por entrevista |
| Deepgram | Voz a texto en streaming | console.deepgram.com → API Keys | ~0,5 USD por hora de entrevista (trae crédito de prueba) |

## Instalar y abrir

Necesitas Node.js 20 o posterior.

```bash
cd multiplataforma
npm install
npm start
```

En la app, abre **⚙ Ajustes**, pega tus dos claves y tu perfil (sirve tal cual `mi-base-entrevista.txt` de ingles-conversado) y guarda. Para probar sin audio, escribe una pregunta abajo y pulsa **Preguntar**.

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
