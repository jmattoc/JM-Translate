// ¿Lo que entró por el micrófono es algo que ya sonó? Se compara el SONIDO (cómo cambia la energía en 16 bandas), no el texto:
//   · 'mia'   → la voz que la app acaba de mandar a la reunión, que vuelve por el celular o los parlantes de alguien cerca.
//   · 'ellos' → lo que suena en la reunión (también si la persona está en la misma casa y su voz llega por el aire).
// Una persona que repite la misma frase no calza: nunca la dice con el mismo ritmo exacto.
const ECHO_RATE = 16000, ECHO_WIN = 512, ECHO_HOP = 320, ECHO_BANDS = 16, ECHO_KEEP = 750; // 20 ms por cuadro, 15 s de memoria

const echoEdges = Array.from({ length: ECHO_BANDS + 1 }, (_, i) => Math.round(300 * (3600 / 300) ** (i / ECHO_BANDS) / (ECHO_RATE / ECHO_WIN))); // 300–3600 Hz: lo que sobrevive a una llamada
const echoHann = Float32Array.from({ length: ECHO_WIN }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / ECHO_WIN));
function echoFrame(x, o) {
  const N = ECHO_WIN, re = new Float32Array(N), im = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++) { re[j] = x[o + i] * echoHann[i]; let m = N >> 1; while (m >= 1 && j & m) { j ^= m; m >>= 1; } j ^= m; }
  for (let s = 2; s <= N; s <<= 1) for (let k = 0, h = s >> 1; k < h; k++) {
    const a = -2 * Math.PI * k / s, c = Math.cos(a), d = Math.sin(a);
    for (let i = k; i < N; i += s) { const p = i + h, r = re[p] * c - im[p] * d, q = re[p] * d + im[p] * c; re[p] = re[i] - r; im[p] = im[i] - q; re[i] += r; im[i] += q; }
  }
  const out = new Float32Array(ECHO_BANDS);
  for (let b = 0; b < ECHO_BANDS; b++) { let e = 1e-7; for (let k = echoEdges[b]; k < Math.max(echoEdges[b] + 1, echoEdges[b + 1]); k++) e += re[k] * re[k] + im[k] * im[k]; out[b] = e; }
  return out;
}
/** Muestras (Int16 o Float) → cuadros. */
function echoFrames(x, scale = 1) {
  const f = Float32Array.from(x, v => v * scale), out = [];
  for (let o = 0; o + ECHO_WIN <= f.length; o += ECHO_HOP) out.push(echoFrame(f, o));
  return out;
}
/** Energía → escala logarítmica con piso por banda: el ruido de fondo de los silencios deja de contar. */
function echoNorm(fr) {
  const top = new Float32Array(ECHO_BANDS);
  for (const f of fr) for (let k = 0; k < ECHO_BANDS; k++) if (f[k] > top[k]) top[k] = f[k];
  return fr.map(f => f.map((v, k) => Math.log(v / (top[k] + 1e-9) + FLOOR)));
}
const FLOOR = 0.1;
/** Parecido (−1 a 1) entre dos tramos de cuadros, sin que importen el volumen ni el timbre del parlante. */
function echoCorr(a, ai, b, bi, n) {
  let num = 0, da = 0, db = 0;
  for (let k = 0; k < ECHO_BANDS; k++) {
    let ma = 0, mb = 0;
    for (let i = 0; i < n; i++) { ma += a[ai + i][k]; mb += b[bi + i][k]; }
    ma /= n; mb /= n;
    for (let i = 0; i < n; i++) { const u = a[ai + i][k] - ma, v = b[bi + i][k] - mb; num += u * v; da += u * u; db += v * v; }
  }
  return num / Math.sqrt(da * db + 1e-9);
}

class EchoGuard {
  constructor() { this.refs = { mia: { tail: new Float32Array(0), frames: [] }, ellos: { tail: new Float32Array(0), frames: [] } }; }
  /** Lo que va sonando. rate: 16000 o 24000. */
  add(kind, pcm, rate = ECHO_RATE, scale = 1 / 32768) {
    const r = this.refs[kind], step = rate / ECHO_RATE, n = Math.floor(pcm.length / step), x = new Float32Array(r.tail.length + n);
    x.set(r.tail);
    for (let i = 0; i < n; i++) x[r.tail.length + i] = pcm[Math.floor(i * step)] * scale;
    let o = 0;
    for (; o + ECHO_WIN <= x.length; o += ECHO_HOP) r.frames.push(echoFrame(x, o));
    r.tail = x.slice(o);
    if (r.frames.length > ECHO_KEEP) r.frames.splice(0, r.frames.length - ECHO_KEEP);
  }
  /** { kind, score } si el tramo es eco, o null. textSim (0 a 1): cuánto coincide el texto con algo que acaba de sonar. */
  check(pcm, textSim = 0) {
    let m = echoFrames(pcm, 1 / 32768);
    // fuera los silencios de las puntas: solo la voz
    const e = m.map(f => f.reduce((a, b) => a + b, 0)), top = Math.max(...e), on = v => v > top * 0.003;
    let s = 0, t = e.length; while (s < t && !on(e[s])) s++; while (t > s && !on(e[t - 1])) t--;
    m = echoNorm(m.slice(s, t));
    if (m.length < 20) return null; // menos de 0.4 s: no alcanza para saber
    let best = { kind: '', score: 0 };
    for (const kind of ['mia', 'ellos']) {
      const r = echoNorm(this.refs[kind].frames), need = Math.max(20, Math.round(m.length * 0.5));
      for (let lag = 0; lag + need <= r.length; lag++) {
        const n = Math.min(m.length, r.length - lag), sc = echoCorr(m, 0, r, lag, n) ;
        if (sc > best.score) best = { kind, score: sc };
      }
    }
// Medido con voz pasada por «teléfono», eco de cuarto y ruido: con frases largas no hay confusión; con cortas se exige más,
    // y si además el texto coincide, basta un poco menos.
    const secs = m.length * ECHO_HOP / ECHO_RATE, limit = (secs >= 3 ? 0.42 : secs >= 1.8 ? 0.46 : secs >= 1 ? 0.56 : 0.62) - (textSim >= 0.6 ? 0.14 : 0);
    this.last = { ...best, limit };
    return best.score >= limit ? { kind: best.kind, score: Math.round(best.score * 100) / 100 } : null;
  }
}

if (typeof module !== 'undefined') module.exports = { EchoGuard, echoFrames, echoCorr };
