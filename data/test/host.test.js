// Checks for the Linux host and for connecting to it: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Access, Vault, SESSION_MS } = require('../src/host/access');
const { createHost, NOT_HERE } = require('../src/host/server');
const { readBridge } = require('../src/host/bridge');
const { startAutomatically, remembered } = require('../src/host/boot');
const { ServerManager } = require('../src/engine/manager');
const { Rcon } = require('../src/engine/rcon');
const { zipTar, unpackTar } = require('../src/engine/archive');
const { underLimit } = require('../src/engine/memory');
const network = require('../src/engine/network');
const { parseAddress, explainSsh, openTunnel, forPage, RemoteHosts } = require('../src/main/remote');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ezhost-host-'));
const quiet = () => {};

/** A running host on a free port, and a small client for it. */
async function startHost(t) {
  const dataDir = tmp();
  const manager = new ServerManager(path.join(dataDir, 'data'));
  const host = createHost({ manager, dataDir, name: 'homelab', log: quiet });
  const port = await host.listen('127.0.0.1', 0);
  t.after(() => host.close());
  const base = `http://127.0.0.1:${port}`;
  const post = (at, body, headers = {}) => fetch(base + at, {
    method: 'POST', redirect: 'manual', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'X-EZ-Host': '1', ...headers },
  });
  const signIn = async (body) => {
    const res = await post('/api/sign-in', body);
    return { status: res.status, cookie: (res.headers.get('set-cookie') || '').split(';')[0], header: res.headers.get('set-cookie') || '' };
  };
  const call = async (cookie, channel, ...args) => (await post('/api/call', { channel, args }, { Cookie: cookie })).json();
  return { dataDir, manager, host, base, post, signIn, call };
}

// ---------- who may come in ----------

test('a code works once, and only for two minutes', () => {
  let now = 1e12;
  const access = new Access(tmp(), { now: () => now });
  const code = access.createCode();
  assert.ok(access.useCode(code));
  assert.ok(!access.useCode(code));
  const late = access.createCode();
  now += 121000;
  assert.ok(!access.useCode(late));
  assert.ok(!access.useCode('guess'));
  assert.ok(!access.useCode(undefined));
});

test('sign-ins survive a restart, run out, and the file does not hold anything that opens the page', () => {
  const dir = tmp();
  let now = 1e12;
  const first = new Access(dir, { now: () => now });
  first.setPassword('correct horse');
  const token = first.signIn();
  const file = fs.readFileSync(path.join(dir, 'host-access.json'), 'utf8');
  assert.ok(!file.includes(token));
  assert.ok(!file.includes('correct horse'));
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, 'host-access.json')).mode & 0o077, 0);
  const second = new Access(dir, { now: () => now });
  assert.ok(second.checkOwner('correct horse'));
  assert.ok(!second.checkOwner('wrong horse!'));
  assert.strictEqual(second.find(token).cohost, null);
  second.setPassword('another password');
  assert.strictEqual(second.find(token), null, 'a new password signs everyone out');
  const other = second.signIn();
  now += SESSION_MS + 1;
  assert.strictEqual(second.find(other), null);
  assert.throws(() => second.setPassword('short'), /10 to 128/);
});

test('guessing is stopped after ten tries, for that address only', () => {
  let now = 1e12;
  const access = new Access(tmp(), { now: () => now });
  for (let i = 0; i < 10; i++) { access.requireAllowed('a'); access.noteFailure('a'); }
  assert.throws(() => access.requireAllowed('a'), /Too many/);
  access.requireAllowed('b');
  now += 15 * 60 * 1000 + 1;
  access.requireAllowed('a');
});

test('authenticator keys are encrypted, and a changed one is refused', () => {
  const dir = tmp();
  const secret = new Vault(dir).encrypt('JBSWY3DPEHPK3PXP');
  assert.ok(!secret.includes('JBSWY3DPEHPK3PXP'));
  assert.strictEqual(new Vault(dir).decrypt(secret), 'JBSWY3DPEHPK3PXP');
  const bytes = Buffer.from(secret, 'base64');
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => new Vault(dir).decrypt(bytes.toString('base64')));
});

// ---------- the page ----------

test('nothing but the sign-in page opens without signing in', async (t) => {
  const { base, post } = await startHost(t);
  const home = await fetch(`${base}/`, { redirect: 'manual' });
  assert.strictEqual(home.status, 302);
  assert.strictEqual(home.headers.get('location'), '/enter');
  assert.strictEqual((await fetch(`${base}/enter`)).status, 200);
  assert.deepStrictEqual(await (await fetch(`${base}/api/hello`)).json(), { ezhost: true, name: 'homelab' });
  assert.strictEqual((await post('/api/call', { channel: 'servers:list' })).status, 401);
  assert.strictEqual((await fetch(`${base}/api/events`)).status, 401);
  for (const at of ['/../package.json', '/%2e%2e/%2e%2e/package.json', '/host/../../api/handlers.js', '/main/main.js']) assert.notStrictEqual((await fetch(base + at)).status, 200, at);
});

test('another website cannot use a sign-in', async (t) => {
  const { host, base, post, signIn } = await startHost(t);
  const { status, cookie, header } = await signIn({ code: host.access.createCode() });
  assert.strictEqual(status, 200);
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  const body = { channel: 'servers:list', args: [] };
  assert.strictEqual((await post('/api/call', body, { Cookie: cookie })).status, 200);
  assert.strictEqual((await post('/api/call', body, { Cookie: cookie, Origin: 'https://example.com' })).status, 403);
  assert.strictEqual((await post('/api/call', body, { Cookie: cookie, 'X-EZ-Host': '' })).status, 403);
  const form = await fetch(`${base}/api/call`, { method: 'POST', headers: { Cookie: cookie, 'X-EZ-Host': '1', 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
  assert.strictEqual(form.status, 415);
});

test('every button has an answer on the host', async (t) => {
  const { host } = await startHost(t);
  const { calls, events } = readBridge();
  assert.ok(Object.keys(calls).length > 150);
  assert.ok(Object.keys(events).length > 10);
  const missing = Object.values(calls).filter((channel) => !host.api.channels.has(channel) && !NOT_HERE.has(channel));
  assert.deepStrictEqual(missing, []);
});

test('a co-host only gets what was ticked, and is out as soon as the account is removed', async (t) => {
  const { host, signIn, call } = await startHost(t);
  const owner = (await signIn({ code: host.access.createCode() })).cookie;
  const made = await call(owner, 'auth:create', { username: 'sam', password: 'a long password', permissions: ['server', 'console'], twoFactor: false });
  assert.ok(made.ok, made.error);
  assert.strictEqual((await signIn({ username: 'sam', password: 'not this one' })).status, 401);
  const sam = (await signIn({ username: 'sam', password: 'a long password' })).cookie;
  assert.ok((await call(sam, 'servers:list')).ok);
  for (const channel of ['servers:delete', 'auth:list', 'servers:createRust']) assert.strictEqual((await call(sam, channel, 'x')).ok, false, channel);
  assert.ok((await call(owner, 'auth:remove', 'sam')).ok);
  const after = await call(sam, 'servers:list');
  assert.strictEqual(after.ok, false);
  assert.match(after.error, /Sign in/);
});

test('files can be sent and fetched, but not by someone else', async (t) => {
  const { host, base, signIn } = await startHost(t);
  const one = (await signIn({ code: host.access.createCode() })).cookie;
  const two = (await signIn({ code: host.access.createCode() })).cookie;
  const sent = await (await fetch(`${base}/api/upload?name=${encodeURIComponent('../../evil.zip')}`, { method: 'POST', headers: { Cookie: one, 'X-EZ-Host': '1' }, body: 'hello' })).json();
  assert.ok(sent.ok);
  for (const cookie of [one, two]) assert.strictEqual((await fetch(`${base}/api/download/${sent.id}`, { headers: { Cookie: cookie } })).status, 404, 'an upload is not a download');
});

test('live updates reach the page', async (t) => {
  const { host, base, signIn } = await startHost(t);
  const { cookie } = await signIn({ code: host.access.createCode() });
  const res = await fetch(`${base}/api/events`, { headers: { Cookie: cookie } });
  const reader = res.body.getReader();
  const read = async () => Buffer.from((await reader.read()).value).toString();
  await read(); // "retry:"
  host.send('servers:changed');
  host.send('host:notify', { title: 'Hi' });
  const text = await read();
  assert.deepStrictEqual(JSON.parse(text.replace(/^data: /, '')), [['servers:changed'], ['host:notify', { title: 'Hi' }]]);
  await reader.cancel();
});

// ---------- the computer it runs on ----------

test('a server that does not fit in memory is not started on a shared computer', async (t) => {
  const { manager } = await startHost(t);
  manager.readConfig = () => ({ name: 'Huge', game: 'minecraft', memoryMb: 1024 * 1024, installed: true, eulaAccepted: true });
  await assert.rejects(manager.start('huge'), /needs about 1024\.5 GB of memory and only .* is free/);
  // A Rust map's number has room in it already, the others get some on top.
  const free = require('../src/engine/memory').freeMemoryMb();
  manager.readConfig = () => ({ name: 'Island', game: 'rust', memoryMb: free - 200 });
  assert.doesNotThrow(() => manager.requireFreeMemory('island'));
  manager.readConfig = () => ({ name: 'Island', game: 'rust', memoryMb: free + 1024 });
  assert.throws(() => manager.requireFreeMemory('island'), /pick a smaller map/);
  manager.readConfig = () => ({ name: 'Blocks', game: 'minecraft', memoryMb: free - 700 });
  assert.throws(() => manager.requireFreeMemory('blocks'), /less memory in Settings/);
});

test('a shared computer gets the memory back that building a map took', async () => {
  const { RustGame } = require('../src/games/rust');
  const run = async ({ remote = true, newWorld = true, online = [] }) => {
    const proc = { newWorld, restartRequested: false, stops: 0, stop: async () => { proc.stops += 1; } };
    const game = Object.assign(Object.create(RustGame.prototype), { m: { remote, isRunning: () => true, players: () => online } });
    await game.freeBuildMemory('a', proc, () => {});
    return [proc.restartRequested, proc.stops];
  };
  assert.deepStrictEqual(await run({}), [true, 1]);
  assert.deepStrictEqual(await run({ newWorld: false }), [false, 0]); // the second start: no endless restarts
  assert.deepStrictEqual(await run({ online: ['Sam'] }), [false, 0]);
  assert.deepStrictEqual(await run({ remote: false }), [false, 0]);
});

test('the Tailscale address is found, and a home network address is never taken for it', () => {
  const { tailscaleAddress } = require('../src/engine/network');
  const v4 = (address) => ({ family: 'IPv4', address, internal: false });
  assert.strictEqual(tailscaleAddress({ eth0: [v4('192.168.1.20')], tailscale0: [{ family: 'IPv6', address: 'fd7a::1' }, v4('100.64.0.5')] }), '100.64.0.5');
  assert.strictEqual(tailscaleAddress({ Ethernet: [v4('192.168.1.20')] }), null);
});

test('the service stays inside its own memory limit, not counting files kept in memory', () => {
  const root = tmp();
  const self = path.join(root, 'self');
  const dir = path.join(root, 'system.slice', 'ez-host.service');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(self, '0::/system.slice/ez-host.service\n');
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), `${text}\n`);
  write('memory.high', 8 * 1024 ** 3); write('memory.max', 9 * 1024 ** 3);
  write('memory.stat', `anon ${3 * 1024 ** 3}\nfile ${5 * 1024 ** 3}`);
  assert.strictEqual(underLimit({ self, root }), 5 * 1024);
  write('memory.high', 'max'); write('memory.max', 'max');
  assert.strictEqual(underLimit({ self, root }), Infinity);
  assert.strictEqual(underLimit({ self: '/nowhere', root }), Infinity);
});

test('downloads are unpacked without GNU tar, which the locked down service breaks', { skip: process.platform !== 'linux' }, async (t) => {
  try { execFileSync('bsdtar', ['--version']); } catch { return t.skip('bsdtar is not installed'); }
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'in', 'linux32'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'in', 'linux32', 'steamcmd'), 'x', { mode: 0o755 });
  execFileSync('tar', ['-czf', path.join(dir, 'a.tar.gz'), '-C', path.join(dir, 'in'), 'linux32']);
  // A "tar" that fails the way it does in the service on Ubuntu 26.04.
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'tar'), '#!/bin/sh\necho "tar: linux32/steamcmd: Cannot open: Function not implemented" >&2\nexit 2\n', { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  t.after(() => { process.env.PATH = before; });
  fs.mkdirSync(path.join(dir, 'out'));
  await unpackTar(path.join(dir, 'a.tar.gz'), path.join(dir, 'out'));
  assert.ok(fs.statSync(path.join(dir, 'out', 'linux32', 'steamcmd')).mode & 0o100);
});

test('the install bar shows real sizes, the time left and the right step', () => {
  const { readProgress } = require('../src/games/zomboid/steamcmd');
  assert.deepStrictEqual(readProgress('Update state (0x61) downloading, progress: 12.23 (684147178 / 5595739994)'), { label: 'Downloading', done: 684147178, total: 5595739994 });
  assert.strictEqual(readProgress('Update state (0x5) verifying install, progress: 50.00 (5 / 10)').label, 'Checking the files');
  assert.strictEqual(readProgress('Connecting anonymously to Steam Public...OK'), null);
  // These functions of the page need nothing of the page.
  const page = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  const part = page.slice(page.indexOf('/** New numbers for the install bar.'), page.indexOf('function renderInstall('));
  const { state, noteInstallProgress, installText } = new Function(`const state = { install: {} };${part};return { state, noteInstallProgress, installText };`)();
  const GB = 1024 ** 3;
  noteInstallProgress('a', { label: 'Rust server: Downloading', done: 1 * GB, total: 5 * GB }, 0);
  assert.deepStrictEqual(installText(state.install.a), ['Downloading · 1.0 GB of 5.0 GB', '20 %']);
  noteInstallProgress('a', { label: 'Rust server: Downloading', done: 1.5 * GB, total: 5 * GB }, 20000);
  assert.deepStrictEqual(installText(state.install.a), ['Downloading · 1.5 GB of 5.0 GB', '30 % · about 2 minutes left']);
  assert.strictEqual(state.install.a.step, 1);
  noteInstallProgress('a', { label: 'Rust server: Checking the files', done: 0, total: 5 * GB }, 21000);
  assert.deepStrictEqual(installText(state.install.a), ['Checking the files · 0.0 GB of 5.0 GB', '0 %']);
  assert.deepStrictEqual(installText({ label: 'Java', done: 20 * 1048576, total: 40 * 1048576 }), ['Downloading Java · 20 MB of 40 MB', '50 %']);
  assert.deepStrictEqual(installText({ label: 'Mods', done: 3, total: 12 }), ['3 of 12 files', '25 %']);
});

test('an empty Rust server on a shared computer runs slowly, and at full speed with someone on it', async () => {
  const { RustGame } = require('../src/games/rust');
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'server.cfg'), 'fps.limit "60"\n');
  let online = [];
  const sent = [];
  const game = Object.assign(Object.create(RustGame.prototype), {
    m: { remote: true, isRunning: () => true, players: () => online, rcon: async (_id, command) => sent.push(command) },
    building: new Set(), hurried: new Set(), serverCfg: () => path.join(dir, 'server.cfg'),
  });
  await game.pace('a');
  online = ['Sam'];
  await game.pace('a');
  game.m.remote = false;
  online = [];
  await game.pace('a'); // your own PC: nothing changes by itself
  assert.deepStrictEqual(sent, ['fps.limit 15', 'fps.limit 60']);
});

test('servers that were running come back after a restart; stopped ones do not', async () => {
  const root = tmp();
  const listeners = [];
  const started = [];
  const manager = {
    paths: { root }, shuttingDown: false,
    list: () => ['a', 'b'].map((id) => ({ id, name: id })),
    on: (event, fn) => listeners.push([event, fn]),
    off: (event, fn) => listeners.splice(listeners.findIndex((l) => l[1] === fn), 1),
    say: (id, status) => [...listeners].forEach(([event, fn]) => event === 'status' && fn(id, status)),
    start: async (id) => { started.push(id); setImmediate(() => manager.say(id, 'running')); },
  };
  await startAutomatically(manager);
  manager.say('a', 'running');
  manager.say('b', 'running');
  manager.say('b', 'stopping');
  manager.shuttingDown = true;
  manager.say('a', 'stopping'); // the computer restarts
  assert.deepStrictEqual(remembered(manager), ['a']);
  manager.shuttingDown = false;
  await startAutomatically(manager);
  assert.deepStrictEqual(started, ['a']);
  // Not enough memory right after the restart: it tries again, and says why if it stays that way.
  const why = new Map();
  let full = 1;
  Object.assign(manager, { notStarted: why, emit: () => {}, start: async (id) => { if (full-- > 0) throw new Error('only 1 GB is free'); setImmediate(() => manager.say(id, 'running')); } });
  await startAutomatically(manager, quiet, { pause: 1 });
  assert.strictEqual(why.size, 0);
  full = 99;
  await startAutomatically(manager, quiet, { pause: 1 });
  assert.deepStrictEqual([...why], [['a', 'only 1 GB is free']]);
});

test('home addresses are told apart from the internet and from other networks', () => {
  const here = [{ address: '192.168.1.20', netmask: '255.255.255.0' }];
  assert.ok(network.isNeighbour('192.168.1.9', here));
  assert.ok(!network.isNeighbour('192.168.0.9', here));
  assert.ok(!network.isNeighbour('203.0.113.7', here));
  assert.ok(network.isPrivate('172.20.1.1'));
  assert.ok(!network.isPrivate('172.32.1.1'));
  assert.ok(!network.isIPv4('999.1.1.1'));
});

test('backups are real zip files', async (t) => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'level.dat'), 'world');
  try {
    await zipTar(['-a', '-cf', path.join(dir, 'b.zip'), '-C', dir, 'level.dat']);
  } catch (err) {
    if (/libarchive-tools/.test(err.message)) return t.skip('bsdtar is not installed');
    throw err;
  }
  assert.strictEqual(fs.readFileSync(path.join(dir, 'b.zip')).subarray(0, 4).toString('latin1'), 'PK\x03\x04');
  return undefined;
});

test('a Minecraft server that hangs up on two packets at once still answers', async (t) => {
  // Minecraft reads one packet per read and drops the connection when a second one is stuck to it.
  const reply = (id, type, body) => {
    const b = Buffer.alloc(14 + body.length);
    b.writeInt32LE(10 + body.length, 0); b.writeInt32LE(id, 4); b.writeInt32LE(type, 8); b.write(body, 12);
    return b;
  };
  const server = net.createServer((socket) => {
    socket.on('error', quiet);
    socket.on('data', (chunk) => {
      if (chunk.length !== chunk.readInt32LE(0) + 4) return socket.destroy();
      const [id, type] = [chunk.readInt32LE(4), chunk.readInt32LE(8)];
      return setTimeout(() => socket.write(reply(id, type === 3 ? 2 : 0, type === 3 ? '' : type === 2 ? 'There are 0 players' : 'Unknown request')), 2);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const rcon = new Rcon({ port: server.address().port, password: 'x' });
  t.after(() => { rcon.close(); server.close(); });
  for (let i = 0; i < 20; i++) assert.strictEqual(await rcon.command('list'), 'There are 0 players');
});

// ---------- the Windows app connecting to it ----------

test('addresses: an SSH login or a page', () => {
  assert.deepStrictEqual(parseAddress(' anna@192.168.1.20 '), { type: 'ssh', login: 'anna@192.168.1.20', port: null, label: '192.168.1.20' });
  assert.deepStrictEqual(parseAddress('ssh anna@nas.local:2222'), { type: 'ssh', login: 'anna@nas.local', port: 2222, label: 'nas.local' });
  assert.deepStrictEqual(parseAddress('http://100.64.0.5:27800/enter'), { type: 'page', url: 'http://100.64.0.5:27800', label: '100.64.0.5:27800' });
  for (const bad of ['', '192.168.1.20', '-oProxyCommand=calc@host', 'anna@-oProxyCommand=calc', 'anna@host; calc', 'anna@host calc', 'file:///c:/x', 'anna@host:99999']) assert.throws(() => parseAddress(bad), Error, bad);
});

test('a failed connection says what to do', () => {
  assert.match(explainSsh('anna@host: Permission denied (publickey).', 255), /did not accept the login/);
  assert.match(explainSsh('ssh: connect to host 10.0.0.9 port 22: Connection timed out', 255), /does not answer/);
  assert.match(explainSsh('sh: 1: ez-host: not found', 127), /not installed/);
  assert.match(explainSsh('ez-host: EZ Host is not running. Start it.', 1), /^EZ Host is not running/);
});

test('the tunnel waits for the host and closes with the window', { skip: process.platform === 'win32' }, async () => {
  const dir = tmp();
  const ssh = path.join(dir, 'ssh');
  fs.writeFileSync(ssh, `#!/bin/sh\nprintf '%s\\n' "$@" > ${dir}/args\necho 'EZHOST {"version":1,"port":27800,"code":"abc"}'\ncat > /dev/null\n`, { mode: 0o755 });
  const link = await openTunnel(parseAddress('anna@nas:2222'), { ssh });
  assert.strictEqual(link.url, `http://127.0.0.1:${link.local}/enter#abc`);
  const args = fs.readFileSync(path.join(dir, 'args'), 'utf8').split('\n');
  assert.ok(args.includes(`127.0.0.1:${link.local}:127.0.0.1:27800`));
  assert.ok(args.includes('BatchMode=yes'));
  assert.strictEqual(args.indexOf('--') + 1, args.indexOf('anna@nas'));
  const closed = new Promise((resolve) => link.onClose(resolve));
  link.close();
  await closed;
  fs.writeFileSync(ssh, '#!/bin/sh\necho "anna@nas: Permission denied (publickey)." >&2\nexit 255\n', { mode: 0o755 });
  await assert.rejects(openTunnel(parseAddress('anna@nas'), { ssh }), /did not accept the login/);
});

test('saved computers are remembered and can be forgotten', async () => {
  const remote = new RemoteHosts({ dir: tmp(), electron: {} });
  remote.open = async () => ({ local: 40000, name: 'homelab' });
  await remote.connect('anna@nas');
  await remote.setAtStart('anna@nas', true);
  assert.deepStrictEqual(remote.list(), [{ address: 'anna@nas', name: 'homelab', local: 40000, atStart: true, open: false }]);
  await remote.forget('anna@nas');
  assert.deepStrictEqual(remote.read(), { hosts: [], openAtStart: null });
});

test('a Steam name cannot break out of the line that hands it to the page', () => {
  const players = [{ steamId: '76561198000000001', name: '</script>"\'\u2028`${1}' }];
  const text = forPage(players);
  assert.ok(!/[<\u2028]/.test(text));
  assert.deepStrictEqual(new Function(`return ${text}`)(), players);
});

test('the installer and the service are sound', { skip: process.platform === 'win32' }, () => {
  const dir = path.join(__dirname, '..', 'host');
  for (const file of ['install.sh', 'uninstall.sh', 'ez-host']) execFileSync('sh', ['-n', path.join(dir, file)]);
  const service = fs.readFileSync(path.join(dir, 'ez-host.service'), 'utf8');
  for (const line of ['User=ezhost', 'ProtectHome=yes', 'ProtectSystem=strict', 'NoNewPrivileges=yes']) assert.ok(service.includes(`\n${line}\n`), line);
});

test('the console keeps the app\'s own messages, and a question asked twice is answered twice', async () => {
  const { ServerManager } = require('../src/engine/manager');
  const { RustProcess } = require('../src/games/rust/process');
  const m = new ServerManager(fs.mkdtempSync(path.join(os.tmpdir(), 'ezhost-console-')));
  const proc = new RustProcess({ rcon: {} });
  Object.assign(proc, { child: {}, status: 'running', rcon: { command: async () => 'fps 60\nplayers 0' } });
  proc.on('line', (text, stream) => m.emit('console', 'a', { text, stream }));
  m.processes.set('a', proc);
  proc.pushLine('from the server', 'system');
  m.emit('console', 'a', { text: 'Quests: added a first set to start with.', stream: 'system' });
  assert.deepStrictEqual(m.consoleHistory('a').map((l) => l.text), ['from the server', 'Quests: added a first set to start with.']);
  for (let i = 0; i < 2; i++) { proc.send('status'); await new Promise((r) => setTimeout(r, 1500)); }
  assert.strictEqual(m.consoleHistory('a').filter((l) => l.text === 'fps 60').length, 2);
});
