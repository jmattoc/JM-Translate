# 07 – Guía para usar JM-Translate en una entrevista

## 1. Preparación (una sola vez)

1. **VB-Cable instalado** y `models/mi-voz.wav` grabada si quieres usar tu timbre (ver docs/06).
2. En **Frases**, escribe tus respuestas típicas en español (preséntate, tus proyectos, tus logros, por qué quieres el puesto) y pulsa **Traducir español → inglés**. **Lee y corrige el inglés**: lo que ahí quede es lo que se dirá.
3. Elige la voz y decide si usas «Mi voz». Luego pulsa **Preparar todas**: así cada frase suena al instante y con calidad máxima.
4. Ordena con ▲ ▼ las frases que más usarás: la posición decide el atajo (p1·1 a p1·9 en la primera página, p2·1 en la segunda…). La ventana Frases muestra la etiqueta de cada una.

## 2. Diez minutos antes de cada entrevista

- [ ] Audífonos puestos (sin ellos, tu micrófono recoge la voz traducida y se arma un bucle).
- [ ] Cierra otras aplicaciones pesadas: Teams, Zoom o Meet ya usan bastante procesador.
- [ ] Abre JM-Translate y pulsa **Iniciar todo**. Espera a ver «✔ Puedes hablar».
- [ ] En la plataforma de la reunión, micrófono = **CABLE Output**; altavoz = tus audífonos. **Activa el micrófono una sola vez y déjalo abierto** toda la llamada: el cable solo lleva sonido cuando JM-Translate envía algo, así que no hace falta silenciar y reactivar en Teams, Zoom o Meet. Si la plataforma lo silencia al entrar, actívalo al comenzar.
- [ ] En «Ellos → yo», «Audio de la reunión» = tus audífonos; deja **sin marcar «Voz en español»** si vas a leer solo los subtítulos.
- [ ] Prueba el audio con quien tengas a mano o con la frase **«Prueba de audio»** (envíala desde la ventana Frases con «Enviar ahora»): comprueba que se oye claro y sin cortes.
- [ ] Prepara **Compacto** (Ctrl+Alt+Numpad.) para tener solo el indicador y los subtítulos sobre la reunión.

## 3. Ajustes de audio de cada plataforma

Estas aplicaciones procesan el micrófono (supresión de ruido y control automático de volumen) y pueden recortar o atenuar una voz sintética. Los menús cambian con las versiones; busca estas opciones y verifica en tu versión:

| Plataforma | Qué revisar |
|---|---|
| **Zoom** | Audio → micrófono = CABLE Output. «Suprimir ruido de fondo»: Bajo o Desactivado. Desmarca «Ajustar automáticamente el volumen del micrófono». |
| **Microsoft Teams** | Dispositivos → micrófono = CABLE Output. «Supresión de ruido»: Baja o Desactivada. |
| **Google Meet** | Configuración → Audio → micrófono = CABLE Output. Prueba con la cancelación de ruido desactivada si la voz se entrecorta. |
| **WhatsApp (escritorio)** | Usa el micrófono predeterminado de comunicaciones de Windows: ponlo en CABLE Output antes de llamar y devuélvelo después. |

La app ya nivela el volumen de lo que envía, pero estos ajustes del lado de la plataforma importan igual.

## 4. Durante la entrevista

- **Habla cuando el indicador esté en verde.** Rojo = ellos aún te están oyendo; ámbar = traduciendo.
- **Frases cortas**, una o dos oraciones por vez. Las respuestas largas se parten solas, pero el retraso se nota menos con frases cortas.
- **Pulsar para hablar** (marcado en «Yo → ellos»): mantén la tecla mientras hablas y suéltala al terminar. El inglés sale de inmediato y no se cuelan toses ni ruidos.
- **Para ganar tiempo**, usa las frases de relleno (Numpad1…9) mientras piensas.
- **Respuestas largas ya preparadas**: dispáralas con su atajo; suenan con la mejor calidad y sin retraso de traducción.
- **Subtítulos**: lo que ellos dicen aparece en español abajo; el original en inglés se ve en gris si lo dejas marcado.

## 5. Atajos

| Atajo | Qué hace |
|---|---|
| Ctrl+Alt+Numpad1 … Numpad9 | Envía la frase de esa tecla en la **página actual** del banco (necesita Bloq Num activado) |
| Ctrl+Alt+Numpad+ | Cambia de página de atajos: la página 2 son las frases 10 a 18, y así. El botón «Frases» muestra la página (p1/4) |
| Ctrl+Alt+Numpad0 | **Silencio de emergencia**: corta lo que suena y bloquea el envío; vuelve a pulsar para reanudar |
| Ctrl+Alt+Numpad. | Modo compacto / normal |
| Tecla de pulsar para hablar | Elegida en «Yo → ellos» (Ctrl derecho, Alt derecho, F8, F9, F10) |

## 6. Plan B, si algo falla en plena entrevista

1. **Pulsa Silenciar** (Ctrl+Alt+Numpad0): deja de salir cualquier cosa.
2. **Cambia el micrófono de la plataforma a tu micrófono real** y di en inglés una frase sencilla: «Sorry, I'm having a technical issue, could we continue in a moment?».
3. **Usa el chat de la reunión**: en Frases, pulsa **Copiar inglés** y pega la respuesta.
4. Si no se arregla, pide reprogramar con calma. Una falla técnica es normal en cualquier entrevista remota.

## 7. Lo que conviene saber

- **Retraso:** una frase tarda entre 1.5 y 3 s en salir. Un «let me think about that…» a tiempo lo hace natural.
- **Nada se graba:** ni audio ni texto de la reunión. Solo se guardan localmente tus ajustes, tus frases y su audio preparado (carpeta `data/`, fuera de Git).
- **Antes de usar esto en una entrevista**, revisa las condiciones de la empresa: algunas piden confirmar que no usas asistentes de IA, y la traducción en vivo podría caer ahí. También puedes preguntar al reclutador si se permite una herramienta de apoyo de idioma. Esa decisión es tuya.
- **El inglés del trabajo diario** tendrá que salir de ti. Esta herramienta te ayuda a llegar; conviene ir practicando en paralelo.

## 8. Respuestas del banco sin buscarlas

Tres formas, de menos a más automática. Se elige en «Ellos → yo» → «Respuestas del banco»:

| Modo | Qué pasa cuando preguntan algo que está en tu banco |
|---|---|
| **Manual** | Nada: tú usas los atajos o la ventana Frases. |
| **Sugerir** (recomendado) | Aparece un aviso azul con la respuesta que encaja: «Sugerencia: Preséntate (77 %)». **Ctrl+Alt+Enter** la envía; **Ctrl+Alt+\*** ofrece la siguiente opción. |
| **Automático** | Si el parecido es muy alto y la opción es clara, se envía sola tras una **cuenta atrás de 2.5 s**. **Ctrl+Alt+\*** la cancela y **Ctrl+Alt+Enter** la envía ya. |

El sistema compara por **significado**: «Walk me through your resume» activa «Preséntate» aunque la pregunta no esté escrita igual. Si nada encaja, no sugiere nada.

**Cuidados del modo automático**
- No envía nada mientras tú estés hablando, y espera si ellos siguen hablando.
- En la ventana Frases, desmarca **«Permitir que se envíe sola»** en lo delicado. Vienen así por defecto: expectativa salarial, nivel de inglés y por qué cambiar.
- Empieza con **Sugerir** en tus primeras entrevistas y pasa a Automático cuando confíes.

**Comando de voz.** Di en español, con el micrófono normal: «**banco, saludo**», «banco, nube», «banco, disponibilidad», «banco translate gracias», o «banco, cinco» (la tecla 5 de la página actual). La frase sale y el comando **no se traduce**. Si no encuentra la respuesta, lo avisa en la barra de estado y tampoco la traduce. Cada frase admite sus propias palabras en la ventana Frases. Evita empezar frases normales con «banco».

## 9. Copiloto IA (preguntas que no están en el banco)

Cuando el entrevistador pregunta algo que tu banco no cubre, la IA propone una respuesta **corta, en inglés sencillo y basada solo en tu perfil**. Aparece en un recuadro verde oscuro: arriba el inglés en grande (para que lo leas con tu voz) y debajo la traducción al español (para que entiendas lo que vas a decir).

**Preparación (una sola vez)**
1. Crea una clave en https://console.anthropic.com (API Keys) y carga saldo; una entrevista de 1 hora cuesta centavos con el modelo rápido.
2. Guarda la clave en `data/anthropic-key.txt` (solo la clave, una línea). `data/` está fuera de Git.
3. Copia tu perfil a `data/perfil.txt`: CV, logros con números e historias STAR. Sirve tal cual `mi-base-entrevista.txt` de ingles-conversado.
4. Marca **Copiloto IA** en «Ellos → yo».

**Cómo se comporta**
- Espera ~1 s a que el entrevistador termine de hablar y responde en ~1–2 s.
- Usa las últimas frases de la conversación, así entiende repreguntas («¿y por qué no usaste Kafka ahí?»).
- Si el banco ya tiene una respuesta clara (≥ 75 %), no consulta a la IA y se usa el banco.
- Si el perfil no cubre algo, responde con honestidad en vez de inventar.
- Prueba rápida sin la app: `python tools/copilot.py "Tell me about a hard technical decision."`
- Modelo: variable `JMT_COPILOT_MODEL` (por defecto `claude-haiku-5-5`, el más rápido).
