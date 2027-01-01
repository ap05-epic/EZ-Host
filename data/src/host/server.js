// The Linux host's private page: the same screens as the Windows app, served to
// a browser. Requests go over POST /api/call, live updates over one long-lived
// GET /api/events (server-sent events), files over /api/upload and /api/download.
//
// It listens on this computer only unless told otherwise. People reach it
// through an SSH connection or a private network such as Tailscale; it is not
// meant to face the internet.
const fs = require('fs');
const fsp = require('fs/promises');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { createApi, describeUser, safeFileName, EVENT_PERMISSION } = require('../api/handlers');
const { readBridge } = require('./bridge');
const { Access, Vault, SESSION_MS } = require('./access');
const { hostInfo } = require('./info');

const RENDERER = path.join(__dirname, '..', 'renderer');
const WEB = path.join(__dirname, 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' };
const COOKIE = 'ezhost';
const MAX_JSON = 8 * 1024 * 1024;
const MAX_UPLOAD = 8 * 1024 * 1024 * 1024;
const FILE_MS = 60 * 60 * 1000;
const FLUSH_MS = 60;
const MAX_BACKLOG = 8 * 1024 * 1024;

/** Requests that only make sense on the Windows app's own PC. */
const NOT_HERE = new Set(['servers:openFolder', 'system:copy', 'system:openExternal', 'status:open', 'auth:login', 'sftp:start', 'status:start']);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Every file the page may load, packed once at the start. Nothing outside this list can be asked for. */
function loadStatic(bridge, name) {
  const files = new Map();
  const add = (url, data, type) => {
    const body = Buffer.from(data);
    const gzip = /^(text|image\/svg)/.test(type) ? zlib.gzipSync(body, { level: 9 }) : null;
    files.set(url, { body, gzip, type, etag: `"${crypto.createHash('sha1').update(body).digest('base64url')}"` });
  };
  const walk = (dir, base) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file, `${base}${entry.name}/`);
      else if (TYPES[path.extname(entry.name)]) add(`${base}${entry.name}`, fs.readFileSync(file), TYPES[path.extname(entry.name)]);
    }
  };
  walk(RENDERER, '/');
  walk(WEB, '/host/');
  add('/host/bridge.js', `window.EZHOST_BRIDGE=${JSON.stringify({ ...bridge, name })};`.replace(/</g, '\\u003c'), TYPES['.js']);
  const page = files.get('/index.html').body.toString('utf8')
    .replace('<link rel="stylesheet" href="hud.css" />', '$&\n  <link rel="stylesheet" href="host/host.css" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />')
    .replace('  <script src="remote.js"></script>\n', '')
    .replace('<script src="theme-boot.js"></script>', '$&\n  <script src="host/bridge.js"></script>\n  <script src="host/web-api.js"></script>');
  // That script is only for the Windows app.
  files.delete('/remote.js');
  if (!page.includes('host/web-api.js')) throw new Error('index.html has changed: cannot add the host scripts');
  add('/index.html', page, TYPES['.html']);
  return files;
}

const cookieOf = (req) => {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || '');
  return m ? m[1] : null;
};

async function readJson(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Expected JSON');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_JSON) throw new HttpError(413, 'That is too much at once');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'That request could not be read');
  }
}

/**
 * Other websites must not be able to use someone's sign-in. The cookie is
 * SameSite=Strict, and every change also needs our own header, which a
 * browser does not let another site send here.
 */
function requireOwnPage(req) {
  const { origin, host } = req.headers;
  let same = true;
  if (origin) {
    try { same = new URL(origin).host === host; } catch { same = false; }
  }
  if (!same || req.headers['x-ez-host'] !== '1') throw new HttpError(403, 'This request did not come from EZ Host');
}

/** Crop and size are done by the browser; this only checks that it really is a 64x64 PNG. */
function checkIcon(file) {
  const png = fs.readFileSync(file);
  const isPng = png.length > 33 && png.length < 64 * 1024 && png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (!isPng || png.readUInt32BE(16) !== 64 || png.readUInt32BE(20) !== 64) throw new Error('That file is not an image EZ Host can read');
  return png;
}

/** Create the host. `manager` is a ServerManager. Returns { server, access, close(), ... }; call listen() on it. */
function createHost({ manager, dataDir, name = os.hostname(), log = console.log }) {
  // The screens and the games' own texts say "on that computer" instead of "on this PC".
  manager.remote = true;
  const access = new Access(dataDir);
  const vault = new Vault(dataDir);
  const bridge = readBridge();
  const files = loadStatic(bridge, name);
  const context = new AsyncLocalStorage();
  const streams = new Set(); // open pages: { res, session, queue, timer }
  const stored = new Map(); // uploads and downloads in between: id -> { path, name, session, kind, timer }
  const tempRoot = path.join(dataDir, 'temp');
  fs.rmSync(tempRoot, { recursive: true, force: true });
  fs.mkdirSync(tempRoot, { recursive: true, mode: 0o700 });

  // ---------- live updates ----------

  function push(stream, event) {
    stream.queue.push(event);
    if (stream.timer) return;
    // A starting server writes hundreds of lines a second; send them in small bundles.
    stream.timer = setTimeout(() => {
      stream.timer = null;
      const bundle = stream.queue.splice(0);
      if (stream.res.writableLength > MAX_BACKLOG) return stream.res.destroy(); // a page that stopped reading; it reconnects by itself
      stream.res.write(`data: ${JSON.stringify(bundle)}\n\n`);
    }, FLUSH_MS);
  }

  const mayHear = (cohost, channel) => !cohost || cohost.permissions.includes(EVENT_PERMISSION[channel] || 'server');

  function send(channel, ...args) {
    for (const stream of streams) if (mayHear(stream.session.cohost, channel)) push(stream, [channel, ...args]);
  }

  // ---------- what Windows does for the app, done for a browser ----------

  const now = () => context.getStore();

  function keep(session, kind, file, fileName) {
    const id = crypto.randomBytes(18).toString('base64url');
    const timer = setTimeout(() => drop(id), FILE_MS);
    timer.unref();
    stored.set(id, { path: file, name: fileName, session: session.id, kind, timer });
    return id;
  }

  function drop(id) {
    const item = stored.get(id);
    if (!item) return;
    clearTimeout(item.timer);
    stored.delete(id);
    fs.rm(path.dirname(item.path), { recursive: true, force: true }, () => {});
  }

  async function tempFile(fileName) {
    const dir = await fsp.mkdtemp(path.join(tempRoot, 'f-'));
    const clean = safeFileName(path.basename(String(fileName || 'file'))).replace(/^\.+/, '') || 'file';
    return path.join(dir, clean.slice(0, 180));
  }

  const desktop = {
    userData: dataDir,
    pickFiles: async () => (now().picked.length ? now().picked.map((f) => f.path) : null),
    async saveFile({ name: fileName }, write) {
      const file = await tempFile(fileName);
      try {
        await write(file);
      } catch (err) {
        await fsp.rm(path.dirname(file), { recursive: true, force: true });
        throw err;
      }
      now().downloads.push({ id: keep(now().session, 'download', file, path.basename(file)), name: path.basename(file) });
      return path.basename(file);
    },
    iconPng: async (file) => checkIcon(file),
    openFolder() {},
    openUrl(url) { if (now()) now().open = url; },
    copy() {},
    notify(title, body) { send('host:notify', { title, body }); },
    canEncrypt: () => true,
    encrypt: (text) => vault.encrypt(text),
    decrypt: (text) => vault.decrypt(text),
    startWithWindows() {},
  };

  const session = {
    cohost: () => (now() && now().session.cohost) || null,
    signIn() { throw new Error('Sign out first, then sign in with the other account.'); },
    signOut() { access.signOut(now().session.id); },
    send: (channel, ...args) => {
      for (const stream of streams) if (stream.session.id === now().session.id) push(stream, [channel, ...args]);
    },
  };

  const api = createApi({ manager, send, session, desktop });
  api.channels.set('host:info', () => hostInfo({ name, manager }));

  // ---------- sign-in ----------

  /** Who is asking, with a co-host's permissions as they are right now. Null when not signed in. */
  async function whoIs(req) {
    const found = access.find(cookieOf(req));
    if (!found) return null;
    if (!found.cohost) return { id: found.id, cohost: null };
    const cohost = await api.cohost(found.cohost);
    if (!cohost) { access.signOut(found.id); return null; }
    return { id: found.id, cohost };
  }

  function welcome(req, res, cohost) {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=${access.signIn(cohost)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_MS / 1000)}${secure}`);
    json(res, 200, { ok: true });
  }

  async function signIn(req, res) {
    requireOwnPage(req);
    const body = await readJson(req);
    const address = req.socket.remoteAddress || 'unknown';
    try {
      access.requireAllowed(address);
    } catch (err) {
      throw new HttpError(429, err.message);
    }
    if (body.code && !body.password) {
      if (access.useCode(body.code)) return welcome(req, res, null);
      access.noteFailure(address);
      throw new HttpError(401, 'That link was already used or is too old. Connect again to get a new one.');
    }
    const user = String(body.username || '').trim();
    if (!user) {
      if (access.checkOwner(body.password)) return welcome(req, res, null);
      access.noteFailure(address);
      log(`Wrong password from ${address}`);
      throw new HttpError(401, access.hasPassword() ? 'That password is not right.' : 'No password is set yet. Run "sudo ez-host password" on the server first.');
    }
    try {
      const cohost = await api.checkCohost({ username: user, password: body.password, code: body.authenticator });
      return welcome(req, res, cohost.username);
    } catch (err) {
      access.noteFailure(address);
      throw new HttpError(401, err.message);
    }
  }

  // ---------- requests ----------

  function json(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }

  async function call(req, res, who) {
    requireOwnPage(req);
    const { channel, args = [], files: picked = [] } = await readJson(req);
    if (typeof channel !== 'string' || !Array.isArray(args) || !Array.isArray(picked)) throw new HttpError(400, 'That request could not be read');
    if (NOT_HERE.has(channel)) throw new HttpError(400, 'That only works in the Windows app.');
    const store = { session: who, downloads: [], open: null, picked: picked.map((id) => stored.get(id)).filter((f) => f && f.kind === 'upload' && f.session === who.id) };
    try {
      const result = await context.run(store, () => api.call(channel, args));
      if (channel === 'auth:logout') {
        res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
        for (const stream of streams) if (stream.session.id === who.id) stream.res.end();
      }
      if (channel === 'auth:remove') for (const stream of streams) if (stream.session.cohost && stream.session.cohost.username === args[0]) stream.res.destroy();
      json(res, 200, { ok: true, result, downloads: store.downloads, open: store.open });
    } catch (err) {
      json(res, 200, { ok: false, error: err.message || String(err) });
    } finally {
      picked.forEach((id) => { if (stored.has(id) && stored.get(id).session === who.id && stored.get(id).kind === 'upload') drop(id); });
    }
  }

  async function upload(req, res, who, url) {
    requireOwnPage(req);
    const length = Number(req.headers['content-length']) || 0;
    if (length > MAX_UPLOAD) throw new HttpError(413, 'That file is too big to upload here.');
    const { bavail, bsize } = await fsp.statfs(tempRoot);
    if (length > bavail * bsize - 1024 ** 3) throw new HttpError(507, 'The server does not have enough free disk space for that file.');
    const file = await tempFile(url.searchParams.get('name'));
    let size = 0;
    const limit = new Transform({
      transform(chunk, _enc, done) {
        size += chunk.length;
        done(size > MAX_UPLOAD ? new HttpError(413, 'That file is too big to upload here.') : null, chunk);
      },
    });
    try {
      await pipeline(req, limit, fs.createWriteStream(file, { mode: 0o600 }));
    } catch (err) {
      await fsp.rm(path.dirname(file), { recursive: true, force: true });
      throw err;
    }
    json(res, 200, { ok: true, id: keep(who, 'upload', file, path.basename(file)) });
  }

  async function download(req, res, who, id) {
    const item = stored.get(id);
    if (!item || item.kind !== 'download' || item.session !== who.id) throw new HttpError(404, 'That download is gone. Start it again.');
    const { size } = await fsp.stat(item.path);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`, 'Cache-Control': 'no-store' });
    await pipeline(fs.createReadStream(item.path), res).finally(() => drop(id));
  }

  function events(req, res, who) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const stream = { res, session: who, queue: [], timer: null };
    streams.add(stream);
    const beat = setInterval(() => res.write(': still here\n\n'), 25000);
    res.on('close', () => {
      clearInterval(beat);
      clearTimeout(stream.timer);
      streams.delete(stream);
    });
  }

  function page(req, res, name_, { status = 200 } = {}) {
    const file = files.get(name_);
    if (!file) throw new HttpError(404, 'Not found');
    const headers = { 'Content-Type': file.type, ETag: file.etag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === file.etag) { res.writeHead(304, headers); return res.end(); }
    const gzip = file.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gzip) headers['Content-Encoding'] = 'gzip';
    res.writeHead(status, { ...headers, 'Content-Length': (gzip ? file.gzip : file.body).length });
    res.end(req.method === 'HEAD' ? undefined : gzip ? file.gzip : file.body);
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://host');
    let at;
    try { at = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'That address is not valid'); }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const get = req.method === 'GET' || req.method === 'HEAD';

    if (at === '/api/sign-in' && req.method === 'POST') return signIn(req, res);
    if (at === '/api/hello' && get) return json(res, 200, { ezhost: true, name });
    if (at.startsWith('/api/')) {
      const who = await whoIs(req);
      if (!who) throw new HttpError(401, 'Sign in first');
      if (at === '/api/call' && req.method === 'POST') return call(req, res, who);
      if (at === '/api/upload' && req.method === 'POST') return upload(req, res, who, url);
      if (at === '/api/events' && req.method === 'GET') return events(req, res, who);
      if (at.startsWith('/api/download/') && req.method === 'GET') return download(req, res, who, at.slice(14));
      throw new HttpError(404, 'Not found');
    }
    if (!get) throw new HttpError(405, 'Not allowed');
    if (at === '/enter') return page(req, res, '/host/sign-in.html');
    if (at === '/' || at === '/index.html') {
      if (!(await whoIs(req))) { res.writeHead(302, { Location: '/enter', 'Cache-Control': 'no-store' }); return res.end(); }
      return page(req, res, '/index.html');
    }
    return page(req, res, at);
  }

  const answer = (req, res) => {
    route(req, res).catch((err) => {
      if (res.headersSent) return res.destroy();
      if (!err.status) log(`Request failed: ${err.stack || err}`);
      json(res, err.status || 500, { ok: false, error: err.status ? err.message : 'Something went wrong on the server. Its log has the details.' });
    });
  };

  const servers = new Map(); // address -> http.Server

  /** Listen on one address. Listening on the same one again does nothing. */
  function listen(address, port) {
    if (servers.has(address)) return Promise.resolve(servers.get(address).address().port);
    const server = http.createServer({ requestTimeout: 0, headersTimeout: 20000 }, answer);
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, address, () => {
        server.off('error', reject);
        server.on('error', (err) => log(`Page error: ${err.message}`));
        servers.set(address, server);
        resolve(server.address().port);
      });
    });
  }

  async function close() {
    for (const stream of streams) stream.res.end();
    for (const server of servers.values()) { server.close(); server.closeIdleConnections(); }
    servers.clear();
    for (const id of [...stored.keys()]) drop(id);
    await api.close();
  }

  return { api, access, listen, close, send, watching: () => streams.size };
}

module.exports = { createHost, describeUser, NOT_HERE };
