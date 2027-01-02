// "Servers on another computer": opens the page of a Linux host (src/host) in
// its own window. The address is either a login for SSH, such as
// anna@192.168.1.20, or the address of the page itself, such as
// http://100.64.0.5:27800 on a private network.
//
// With SSH nothing has to be opened on the other computer: Windows' own ssh
// program makes the encrypted connection with the keys it already has, asks the
// host for a code that signs in once, and carries the page through it.
const fs = require('fs');
const fsp = require('fs/promises');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const { localAccounts } = require('../games/rust/steam');

const HOST_PORT = 27800;
const SSH_LOGIN = /^(?:([a-z_][a-z0-9_.-]{0,31})@)?([a-z0-9](?:[a-z0-9.-]{0,253}[a-z0-9])?)(?::(\d{1,5}))?$/i;

/** Turn what somebody typed into { type: 'ssh', login, port } or { type: 'page', url }. */
function parseAddress(text) {
  const value = String(text || '').trim();
  if (/^https?:\/\//i.test(value)) {
    let url;
    try { url = new URL(value); } catch { throw new Error('That web address is not complete.'); }
    return { type: 'page', url: url.origin, label: url.host };
  }
  const m = SSH_LOGIN.exec(value.replace(/^ssh\s+/i, ''));
  // Without a name in front, Windows would try its own account name, which is rarely the right one.
  if (!m || !m[1]) throw new Error('Type it like name@192.168.1.20, the same as you would use with SSH. Or paste the address of the page, starting with http://.');
  const port = m[3] ? Number(m[3]) : null;
  if (port !== null && (port < 1 || port > 65535)) throw new Error('That port number is not valid.');
  return { type: 'ssh', login: `${m[1]}@${m[2]}`, port, label: m[2] };
}

/** What went wrong, in words that say what to do. */
function explainSsh(output, code) {
  if (/permission denied|no supported authentication/i.test(output)) return 'That computer did not accept the login. EZ Host uses the SSH key on this PC. Check that "ssh" to it works in a terminal without asking for a password.';
  if (/host key verification failed|identification has changed/i.test(output)) return 'That computer shows a different identity than last time, so the connection was stopped. If you reinstalled it, remove its old entry from the known_hosts file.';
  if (/could not resolve hostname/i.test(output)) return 'No computer with that name was found. Check the address.';
  if (/timed out|no route to host|network is unreachable/i.test(output)) return 'That computer does not answer. Check that it is on and that you are on the same network (or that Tailscale is connected).';
  if (/connection refused/i.test(output)) return 'That computer is on, but SSH is not running on it.';
  if (/ez-host: (?:command )?not found|ez-host: No such file/i.test(output)) return 'EZ Host is not installed on that computer yet.';
  const last = output.trim().split('\n').pop();
  return last ? last.replace(/^ez-host: /, '').slice(0, 300) : `The connection ended (code ${code}).`;
}

/** A free port on this PC: `wanted` if it is free, so the page keeps its address and with it the look you chose. */
const freePort = (wanted = 0) => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', (err) => (wanted ? freePort().then(resolve, reject) : reject(err)));
  server.listen(wanted, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

/** Windows' own ssh, by full path so nothing else on PATH is used instead. */
function sshProgram() {
  if (process.platform !== 'win32') return 'ssh';
  const own = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
  return fs.existsSync(own) ? own : 'ssh.exe';
}

/**
 * Open the SSH connection. Resolves to { url, local, close(), onClose(fn) } once
 * the host has answered with its one-time code. `local` is the port on this PC.
 */
async function openTunnel({ login, port }, { wanted, ssh = sshProgram(), timeoutMs = 25000 } = {}) {
  const local = await freePort(wanted);
  const args = ['-T',
    '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
    '-L', `127.0.0.1:${local}:127.0.0.1:${HOST_PORT}`,
    ...(port ? ['-p', String(port)] : []),
    '--', login, 'ez-host', 'connect'];
  const child = spawn(ssh, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let closed = null;
  const close = () => { child.stdin.end(); child.kill(); };
  const code = await new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    const timer = setTimeout(() => { close(); reject(new Error('That computer took too long to answer. Try again.')); }, timeoutMs);
    child.stdin.on('error', () => {});
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.stdout.on('data', (d) => {
      out = (out + d).slice(-4000);
      const m = /^EZHOST (\{.*\})\r?$/m.exec(out);
      if (!m) return;
      clearTimeout(timer);
      try { resolve(JSON.parse(m[1]).code); } catch { close(); reject(new Error('The other computer runs a version of EZ Host this app does not understand. Update both.')); }
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(e.code === 'ENOENT' ? 'Windows\' SSH program is missing. Turn on "OpenSSH Client" under Settings, System, Optional features.' : e.message));
    });
    child.on('exit', (status) => {
      clearTimeout(timer);
      reject(new Error(explainSsh(err, status)));
      if (closed) closed();
    });
  });
  return { url: `http://127.0.0.1:${local}/enter#${code}`, local, close, onClose: (fn) => { closed = fn; if (child.exitCode !== null) fn(); } };
}

/** As text that is safe inside a script. */
const forPage = (value) => JSON.stringify(value).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** What the page at this address says it is: { ezhost, name }, or null when it is not EZ Host. */
const askName = (origin) => fetch(`${origin}/api/hello`, { signal: AbortSignal.timeout(8000) })
  .then((r) => r.json())
  .then((hello) => (hello && hello.ezhost === true ? { ...hello, name: String(hello.name || '').slice(0, 60) } : null))
  .catch(() => null);

/** The saved computers, and the windows that are open on them. */
class RemoteHosts {
  constructor({ dir, electron, icon, tunnel = openTunnel, accounts = localAccounts }) {
    Object.assign(this, { file: path.join(dir, 'other-computers.json'), electron, icon, tunnel, accounts });
    this.windows = new Map();
    this.opening = new Map();
  }

  read() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { hosts: (saved.hosts || []).filter((h) => h && typeof h.address === 'string'), openAtStart: saved.openAtStart || null };
    } catch {
      return { hosts: [], openAtStart: null };
    }
  }

  list() {
    const { hosts, openAtStart } = this.read();
    return hosts.map((h) => ({ ...h, atStart: h.address === openAtStart, open: this.windows.has(h.address) }));
  }

  async save(change) {
    const next = { ...this.read(), ...change };
    await fsp.writeFile(this.file, JSON.stringify(next, null, 2));
    return this.list();
  }

  forget(address) {
    const { hosts, openAtStart } = this.read();
    return this.save({ hosts: hosts.filter((h) => h.address !== address), openAtStart: openAtStart === address ? null : openAtStart });
  }

  setAtStart(address, on) {
    return this.save({ openAtStart: on ? address : null });
  }

  /** Open the window for this computer, or bring it to the front. Remembers the address once it worked. */
  async connect(text) {
    const address = String(text || '').trim();
    const open = this.windows.get(address);
    if (open) {
      if (open.isMinimized()) open.restore();
      open.focus();
      return this.list();
    }
    const target = parseAddress(address);
    if (!this.opening.has(address)) this.opening.set(address, this.open(address, target).finally(() => this.opening.delete(address)));
    const { local, name } = await this.opening.get(address);
    const { hosts } = this.read();
    const entry = { address, name: name || target.label, ...(local ? { local } : {}) };
    return this.save({ hosts: [...hosts.filter((h) => h.address !== address), entry].slice(-10) });
  }

  async open(address, target) {
    const { BrowserWindow, shell } = this.electron;
    let link = null;
    let url;
    let hello;
    if (target.type === 'ssh') {
      link = await this.tunnel(target, { wanted: (this.read().hosts.find((h) => h.address === address) || {}).local });
      url = link.url;
      hello = await askName(new URL(url).origin);
    } else {
      hello = await askName(target.url);
      if (!hello) throw new Error('EZ Host does not answer at that address. Check the address, and that you are on the same network (or that Tailscale is connected).');
      url = `${target.url}/`;
    }
    const win = new BrowserWindow({
      width: 1200, height: 780, minWidth: 420, minHeight: 500,
      backgroundColor: '#14161a', title: `EZ Host · ${(hello && hello.name) || target.label}`, icon: this.icon,
      // A web page from another computer: no access to this one, and its own separate storage.
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition: `persist:host-${Buffer.from(address).toString('hex').slice(0, 60)}` },
    });
    this.windows.set(address, win);
    win.removeMenu();
    const ownPage = (to) => { try { return new URL(to).origin === (link ? `http://127.0.0.1:${link.local}` : target.url); } catch { return false; } };
    win.webContents.setWindowOpenHandler(({ url: to }) => {
      if (/^https?:\/\//.test(to)) shell.openExternal(to);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e, to) => { if (!ownPage(to)) e.preventDefault(); });
    // Your own computer, reached with your own login: tell its page who plays on this PC, so a new
    // Rust server there can make you its owner. A page at a plain web address is not told anything.
    if (link) win.webContents.on('dom-ready', () => {
      if (ownPage(win.webContents.getURL())) win.webContents.executeJavaScript(`window.EZHOST_PLAYERS = ${forPage(this.accounts())}; 0`).catch(() => {});
    });
    // A saved file is mostly for sending to friends: show where it is, like for servers on this PC.
    const saved = (_e, item) => item.once('done', (_d, how) => { if (how === 'completed') shell.showItemInFolder(item.getSavePath()); });
    const pages = win.webContents.session;
    pages.on('will-download', saved);
    win.once('closed', () => pages.removeListener('will-download', saved));
    win.webContents.session.setPermissionRequestHandler((_contents, permission, allow) => allow(['notifications', 'clipboard-sanitized-write'].includes(permission)));
    win.on('closed', () => {
      this.windows.delete(address);
      if (link) link.close();
    });
    const watch = () => link.onClose(async () => {
      const next = await this.reconnect(win, target, link.local);
      if (next) { link = next; watch(); }
    });
    if (link) watch();
    await win.loadURL(url).catch((err) => {
      // The sign-in page goes on to the app before it has finished loading itself. That is not a failure.
      if (err.code === 'ERR_ABORTED') return;
      win.destroy();
      throw new Error(`The page did not open: ${err.message}`);
    });
    return { local: link && link.local, name: hello && hello.name };
  }

  /**
   * The connection dropped (Wi-Fi, sleep, a restart over there): keep trying
   * while the window is open. On the same port, so the page carries on by itself.
   */
  async reconnect(win, target, local) {
    for (let wait = 2000; !win.isDestroyed(); wait = Math.min(wait * 1.5, 20000)) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (win.isDestroyed()) break;
      const link = await this.tunnel(target, { wanted: local }).catch(() => null);
      if (link && win.isDestroyed()) link.close();
      else if (link) {
        if (link.local !== local) await win.loadURL(link.url).catch(() => {});
        return link;
      }
    }
    return null;
  }

  /** Called when the app starts. */
  openAtStart() {
    const { openAtStart } = this.read();
    return openAtStart ? this.connect(openAtStart) : Promise.resolve();
  }
}

module.exports = { RemoteHosts, parseAddress, explainSsh, openTunnel, forPage };
