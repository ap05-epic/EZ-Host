// The invite page: one link friends open in a browser. It shows the server and has
// a button that starts Rust and joins. The app serves it itself, on the same port
// number as the game (the game uses UDP, this uses TCP), only while the server is on.
//
// It is read-only. Without the secret part of the link every answer is "not found".
// Pressing Join tells the app which address is about to connect, so that person can
// be let in without the host looking up a Steam ID.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');

const STEAM_APP = 252490;
const MAX_PER_MINUTE = 120; // requests from one address
const INVITE_MINUTES = 20;

const newToken = () => crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x').toLowerCase();
const plainIp = (ip) => String(ip || '').replace(/^::ffff:/, '');
const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const joinLink = (address) => `steam://run/${STEAM_APP}//+connect%20${address}`;

/** The address a visitor used, so the Join button works at home and from outside. */
function hostOf(req, port) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  return /^[a-z0-9]([a-z0-9.-]{0,250}[a-z0-9])?$/i.test(host) ? `${host}:${port}` : null;
}

function page({ info, address, hasMap }) {
  const line = `client.connect ${address}`;
  const nonce = crypto.randomBytes(12).toString('base64');
  const zoom = Math.min(3, Math.max(1, Number(info.zoom) || 1)).toFixed(2);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="dark">
<title>Join ${escape(info.name)}</title>
<meta property="og:title" content="Join ${escape(info.name)}">
<meta property="og:description" content="A private Rust server. Open the link to join.">
<style nonce="${nonce}">
:root{--bg:#08090b;--panel:#101216;--line:#23262d;--text:#eceef2;--muted:#969ca8;--accent:#ff7a1a}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font:16px/1.55 "Segoe UI",system-ui,sans-serif;display:grid;place-items:center;padding:0 20px 40px;overflow-x:hidden}
.glow{position:fixed;inset:-80px;background:center/cover no-repeat;opacity:.3;filter:blur(48px) saturate(1.3)}
.glow::after{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at 60% 40%,rgba(8,9,11,.25),#08090b 78%)}
main{position:relative;width:min(560px,100%)}
main.with-map{display:grid}
.map{position:relative;height:46vh;min-height:230px;max-height:400px;margin:0 -20px -46px;overflow:hidden;-webkit-mask-image:linear-gradient(#000 45%,transparent);mask-image:linear-gradient(#000 45%,transparent)}
.map img{display:block;width:100%;height:100%;object-fit:cover;transform:scale(${zoom})}
main:not(.with-map){padding-top:40px}
.words{position:relative;min-width:0}
@media (min-width:940px){
body{padding:40px 48px}
main.with-map{width:min(1120px,100%);grid-template-columns:minmax(0,1fr) minmax(0,1.08fr);gap:56px;align-items:center}
.map{order:2;height:auto;max-height:none;aspect-ratio:1;margin:0;border-radius:18px;box-shadow:0 0 0 1px rgba(255,255,255,.09),0 30px 80px rgba(0,0,0,.55);-webkit-mask-image:none;mask-image:none}
}
.state{display:inline-flex;align-items:center;gap:9px;font-size:14px;color:var(--muted)}
.dot{width:9px;height:9px;border-radius:50%;background:#7b818d}
.dot.on{background:#4fd18b;box-shadow:0 0 0 4px rgba(79,209,139,.16)}
.dot.wait{background:#f0b34a}
h1{font-size:clamp(30px,7vw,46px);line-height:1.08;letter-spacing:-.02em;margin:12px 0 10px;overflow-wrap:anywhere;text-wrap:balance}
.about{color:var(--muted);margin:0 0 24px;white-space:pre-line;overflow-wrap:anywhere}
.join{display:block;width:100%;border:0;border-radius:12px;background:var(--accent);color:#150a02;font-family:inherit;font-weight:700;font-size:19px;line-height:1;padding:20px;cursor:pointer;text-align:center;text-decoration:none;transition:transform .12s ease,filter .12s ease}
.join:hover{filter:brightness(1.08)}.join:active{transform:translateY(1px)}
.join:focus-visible,button:focus-visible{outline:2px solid #fff;outline-offset:3px}
.note{color:var(--muted);font-size:14px;margin:12px 2px 0}
.card{margin-top:26px;border:1px solid var(--line);border-radius:14px;background:rgba(16,18,22,.86);padding:20px}
h2{font-size:16px;margin:0 0 10px}
ol{margin:0 0 14px;padding-left:20px;color:var(--muted)}ol b{color:var(--text)}
.line{display:flex;gap:10px;align-items:center;border:1px solid var(--line);border-radius:10px;background:#0a0b0e;padding:8px 8px 8px 14px}
code{flex:1;font:15px/1.4 Consolas,ui-monospace,monospace;overflow-wrap:anywhere;user-select:all}
.copy{border:1px solid #343944;border-radius:8px;background:#191c22;color:var(--text);font-family:inherit;font-weight:600;font-size:14px;line-height:1;padding:11px 15px;cursor:pointer}
.copy:hover{background:#22262e}
.who{margin:18px 2px 0;color:var(--muted);font-size:14px}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
${hasMap ? '<div class="glow" id="glow"></div>' : ''}
<main${hasMap ? ' class="with-map"' : ''}>
${hasMap ? '<div class="map"><img id="map" alt="The map of this server"></div>' : ''}
<div class="words">
<div class="state"><span class="dot" id="dot"></span><span id="state">Checking the server…</span></div>
<h1>${escape(info.name)}</h1>
${info.description ? `<p class="about">${escape(info.description)}</p>` : '<p class="about">You are invited to a private Rust server.</p>'}
<a class="join" id="join" href="${escape(joinLink(address))}">Join with Steam</a>
<p class="note">Starts Rust and joins by itself. Close Rust first if it is already open, or use the steps below.</p>
<section class="card">
<h2>Rust is already open?</h2>
<ol><li>Press <b>F1</b> in Rust to open the console.</li><li>Paste this line and press <b>Enter</b>.</li></ol>
<div class="line"><code id="line">${escape(line)}</code><button class="copy" id="copy" type="button">Copy</button></div>
</section>
<p class="who" id="who"></p>
</div>
</main>
<script nonce="${nonce}">
const $=(id)=>document.getElementById(id);
const base=location.pathname.replace(/\\/+$/,'');
if($('map')){$('map').src=base+'/map.png';$('glow').style.backgroundImage='url("'+base+'/map.png")'}
const tell=()=>fetch(base+'/join',{method:'POST'}).catch(()=>{});
$('join').addEventListener('click',tell);
$('copy').addEventListener('click',()=>{
  tell();
  const range=document.createRange();range.selectNodeContents($('line'));
  const picked=getSelection();picked.removeAllRanges();picked.addRange(range);
  const ok=document.execCommand('copy');
  $('copy').textContent=ok?'Copied':'Press Ctrl+C';
  setTimeout(()=>{$('copy').textContent='Copy'},2500);
});
const look=async()=>{
  try{
    const s=await(await fetch(base+'/state')).json();
    $('dot').className='dot '+(s.status==='running'?'on':'wait');
    $('state').textContent=s.status==='running'?(s.players.length?s.players.length+' of '+s.maxPlayers+' playing now':'Online, nobody is playing yet'):'Starting up. Give it a few minutes.';
    $('who').textContent=s.players.length?'Playing now: '+s.players.join(', '):'';
  }catch{
    $('dot').className='dot';
    $('state').textContent='The server is off right now. Ask the host to start it.';
  }
};
look();setInterval(look,10000);
</script>
</body>
</html>`;
  const policy = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  return { html, policy };
}

class InviteServer {
  /** `describe()` gives { name, description, status, players, maxPlayers, picture }; `onJoin(ip)` hears who pressed Join. */
  constructor({ port, token, describe, onJoin = () => {} }) {
    Object.assign(this, { port, token, describe, onJoin });
    this.hits = new Map();
    this.server = null;
  }

  start() {
    return new Promise((resolve, reject) => {
      const server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 10000, requestTimeout: 15000, keepAliveTimeout: 5000 }, (req, res) => {
        this.handle(req, res).catch(() => this.answer(res, 500, 'text/plain', 'Something went wrong'));
      });
      server.maxConnections = 100;
      server.once('error', reject);
      server.listen(this.port, '0.0.0.0', () => {
        server.off('error', reject);
        server.on('error', () => {});
        this.server = server;
        this.port = server.address().port;
        this.cleaner = setInterval(() => this.hits.clear(), 60000);
        this.cleaner.unref();
        resolve(this);
      });
    });
  }

  answer(res, status, type, body, headers = {}) {
    if (res.headersSent) return res.end();
    res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', ...headers });
    return res.end(body);
  }

  isToken(value) {
    const a = crypto.createHash('sha256').update(String(value)).digest();
    const b = crypto.createHash('sha256').update(this.token).digest();
    return crypto.timingSafeEqual(a, b);
  }

  async handle(req, res) {
    req.resume(); // nothing a visitor sends is read
    const ip = plainIp(req.socket.remoteAddress);
    const hits = (this.hits.get(ip) || 0) + 1;
    this.hits.set(ip, hits);
    if (hits > MAX_PER_MINUTE) return this.answer(res, 429, 'text/plain', 'Too many requests. Wait a minute.');
    const [token, what = '', ...rest] = req.url.split('?')[0].split('/').slice(1);
    const missing = () => this.answer(res, 404, 'text/plain', 'Not found');
    if (rest.length || !this.isToken(token)) return missing();
    const address = hostOf(req, this.port);
    if (!address) return missing();
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (what === '' && read) {
      const info = await this.describe();
      const { html, policy } = page({ info, address, hasMap: Boolean(info.picture) });
      return this.answer(res, 200, 'text/html; charset=utf-8', html, { 'Content-Security-Policy': policy });
    }
    if (what === 'state' && read) {
      const { status, players, maxPlayers } = await this.describe();
      return this.answer(res, 200, 'application/json', JSON.stringify({ status, players, maxPlayers }));
    }
    if (what === 'map.png' && read) {
      const { picture } = await this.describe();
      if (!picture || !fs.existsSync(picture)) return missing();
      res.writeHead(200, { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=600' });
      return fs.createReadStream(picture).on('error', () => res.destroy()).pipe(res);
    }
    if (what === 'join' && req.method === 'POST') {
      await this.onJoin(ip);
      return this.answer(res, 204, 'text/plain', '');
    }
    return missing();
  }

  stop() {
    clearInterval(this.cleaner);
    if (!this.server) return;
    this.server.close();
    this.server.closeAllConnections();
    this.server = null;
  }
}

module.exports = { InviteServer, newToken, joinLink, plainIp, INVITE_MINUTES };
