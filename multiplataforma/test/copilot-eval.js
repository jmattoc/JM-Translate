'use strict';
// Evaluación del copiloto: 30 preguntas típicas de entrevista técnica → mide tiempos y revisa
// que la respuesta sea corta, en el formato esperado y sin datos inventados.
// Uso: node test/copilot-eval.js   (lee tu clave y tu perfil de la configuración de la app)
const fs = require('fs');
const os = require('os');
const path = require('path');
const ai = require('../ai');

const QUESTIONS = [
  'Tell me about yourself.',
  'Why are you looking for a new job?',
  'What is your experience with .NET?',
  'How do you lead a team of developers?',
  'Tell me about a difficult technical problem you solved.',
  'How would you design a system that processes thousands of payments per minute?',
  'What is the difference between a process and a thread?',
  'Explain CQRS and when you would use it.',
  'What is Domain-Driven Design?',
  'How do you handle a message queue that is growing too fast?',
  'What is idempotency and why does it matter in APIs?',
  'How do you implement retries without overloading a service?',
  'Explain the circuit breaker pattern.',
  'How do you manage secrets in AWS?',
  'What is the difference between Docker and Kubernetes?',
  'How do you structure Terraform code for several environments?',
  'How did you implement single sign-on with Keycloak?',
  'How do you make a slow SQL query faster?',
  'What is a star schema?',
  'How do you do code reviews in your team?',
  'Tell me about a conflict with a team member and how you solved it.',
  'How do you estimate a project?',
  'What would you do in your first 90 days with us?',
  'What are your salary expectations?',
  'Where do you see yourself in five years?',
  'What is your biggest weakness?',
  'Have you used Python in production?',
  'How do you monitor applications in production?',
  'How do you use AI or LLMs in real products?',
  'Do you have any questions for us?',
];

function findConfig() {
  const home = os.homedir();
  const dirs = ['JM Copilot', 'jm-copilot', 'Electron'];
  const bases = process.platform === 'darwin' ? [path.join(home, 'Library', 'Application Support')]
    : process.platform === 'win32' ? [process.env.APPDATA || ''] : [path.join(home, '.config')];
  for (const b of bases) for (const d of dirs) {
    const p = path.join(b, d, 'config.json');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

(async () => {
  const p = findConfig();
  if (!p) { console.log('No encontré la configuración de JM Copilot. Abre la app y guarda tu clave de Claude primero.'); process.exit(1); }
  const cfg = { model: 'claude-haiku-5-5', ...JSON.parse(fs.readFileSync(p, 'utf8')) };
  if (!cfg.anthropicKey) { console.log('Falta la clave de Claude en Ajustes.'); process.exit(1); }
  const lines = [`Evaluación del copiloto · ${new Date().toISOString()} · modelo ${cfg.model}`, ''];
  let ok = 0, first = [], total = [];
  for (const [i, q] of QUESTIONS.entries()) {
    try {
      const r = await ai.copilot(cfg, q, [], null);
      const words = String(r.en || '').split(/\s+/).filter(Boolean).length;
      const problems = [];
      if (!r.es) problems.push('sin ES');
      if (!r.en) problems.push('sin EN');
      if (words > 60) problems.push(`larga (${words} palabras)`);
      if (r.stop && r.stop !== 'end_turn') problems.push('cortada: ' + r.stop);
      if (!problems.length) ok++;
      first.push(r.firstMs); total.push(r.ms);
      lines.push(`${i + 1}. ${q}`, `   ES: ${r.es}`, `   EN: ${r.en}`, `   ${r.firstMs} ms primer texto · ${r.ms} ms total · ${problems.length ? '⚠ ' + problems.join(', ') : 'OK'}`, '');
      process.stdout.write(problems.length ? '!' : '.');
    } catch (err) {
      lines.push(`${i + 1}. ${q}`, `   ERROR: ${err.message}`, '');
      process.stdout.write('E');
    }
  }
  const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  const summary = `Resultado: ${ok}/${QUESTIONS.length} sin problemas de formato · mediana primer texto ${med(first)} ms · mediana total ${med(total)} ms`;
  lines.splice(1, 0, summary, 'Revisa a mano que lo personal (años, empresas, proyectos) salga de tu perfil y no sea inventado.');
  const dir = path.join(__dirname, '..', 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `eval-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`);
  fs.writeFileSync(out, lines.join('\n'));
  console.log('\n' + summary + '\nDetalle en: ' + out);
})();
