// Teleprompter en el celular: un servidor pequeño en tu red wifi que muestra la última respuesta.
// Solo responde a quien tenga el enlace con el código secreto (token). No sale a internet.
const http = require('http');
const os = require('os');
const crypto = require('crypto');

const PAGE = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>JM Copilot</title>
<style>
  html,body{margin:0;background:#000;color:#fff;font:18px/1.45 -apple-system,system-ui,sans-serif}
  main{padding:16px 18px 40px}
  #hint{color:#b8c48a;font-size:13px;min-height:1em}
  #keys{font-size:26px;font-weight:700;margin-top:8px;color:#9fd3ff}
  #en{font-size:22px;font-weight:600;margin-top:10px}
  #pron{font-size:17px;color:#f0d28a;margin-top:10px;font-family:ui-monospace,Menlo,monospace}
  #es{font-size:15px;color:#bbb;margin-top:10px}
  #dot{position:fixed;top:8px;right:10px;width:10px;height:10px;border-radius:50%;background:#555}
  #dot.on{background:#3c3}
  .mode-keys #en{font-size:16px;font-weight:400;color:#ccc}
</style></head><body><div id="dot"></div><main>
<div id="hint">Esperando la primera pregunta…</div><div id="keys"></div><div id="en"></div><div id="pron"></div><div id="es"></div>
</main><script>
const $=id=>document.getElementById(id);
function show(a){$('hint').textContent=a.hint||'';$('keys').textContent=a.keys?'🔑 '+a.keys:'';$('en').textContent=a.en||'';
$('pron').textContent=a.pron?'🗣 '+a.pron:'';$('es').textContent=a.es||'';document.body.className=a.view==='keys'?'mode-keys':'';scrollTo(0,0);}
function connect(){const es=new EventSource('/events'+location.search);es.onopen=()=>$('dot').className='on';
es.onmessage=e=>{try{show(JSON.parse(e.data))}catch{}};es.onerror=()=>{$('dot').className='';es.close();setTimeout(connect,2000)};}
connect();
if(navigator.wakeLock){const lock=()=>navigator.wakeLock.request('screen').catch(()=>{});lock();document.addEventListener('visibilitychange',()=>{if(!document.hidden)lock()});}
</script></body></html>`;

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal)
    .map(a => a.address);
}

class PhoneServer {
  constructor(port = 8787) {
    this.port = port;
    this.token = crypto.randomBytes(9).toString('base64url');
    this.clients = new Set();
    this.last = null;
    this.server = null;
  }

  urls() {
    return lanAddresses().map(ip => `http://${ip}:${this.port}/?t=${this.token}`);
  }

  start() {
    if (this.server) return Promise.resolve(this.urls());
    this.server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.searchParams.get('t') !== this.token) { res.writeHead(403); res.end('Enlace inválido'); return; }
      if (url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(PAGE);
      } else if (url.pathname === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write('retry: 2000\n\n');
        if (this.last) res.write(`data: ${JSON.stringify(this.last)}\n\n`);
        this.clients.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 15000);
        req.on('close', () => { clearInterval(ping); this.clients.delete(res); });
      } else {
        res.writeHead(404); res.end();
      }
    });
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '0.0.0.0', () => resolve(this.urls()));
    });
  }

  push(answer) {
    this.last = answer;
    const data = `data: ${JSON.stringify(answer)}\n\n`;
    for (const c of this.clients) c.write(data);
  }

  stop() {
    for (const c of this.clients) c.end();
    this.clients.clear();
    if (this.server) this.server.close();
    this.server = null;
  }
}

module.exports = { PhoneServer, lanAddresses };
