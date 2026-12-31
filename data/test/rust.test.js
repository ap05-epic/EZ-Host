// Checks for the Rust support that need no game server: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const dgram = require('dgram');
const cfg = require('../src/games/rust/config');
const router = require('../src/games/rust/router');
const steam = require('../src/games/rust/steam');
const { RustConnection, blockedBy } = require('../src/games/rust/connection');
const { RustProcess, busyPort, JOINED, LEFT, REJECTED } = require('../src/games/rust/process');
const { memoryForMap, explainRejection } = require('../src/games/rust');
const { ensureSteamCmd } = require('../src/games/zomboid/steamcmd');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ezhost-rust-'));
const A = '76561198000000001';
const B = '76561198000000002';

test('server.cfg keeps lines it does not know and cannot be broken by a name', () => {
  const file = path.join(tmp(), 'cfg', 'server.cfg');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '// my notes\r\nserver.stability "1"\r\nserver.pve "false"\r\n');
  cfg.writeServerCfg(file, { 'server.pve': 'true', 'server.hostname': cfg.plain('A "quoted"\nname\\') });
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /\/\/ my notes/);
  const values = cfg.readServerCfg(file);
  assert.strictEqual(values['server.stability'], '1');
  assert.strictEqual(values['server.pve'], 'true');
  assert.strictEqual(values['server.hostname'], 'A quoted name');
  cfg.writeServerCfg(file, { 'server.hostname': null });
  assert.strictEqual(cfg.readServerCfg(file)['server.hostname'], undefined);
});

test('admins and bans can be edited while the server is stopped', () => {
  const dir = tmp();
  cfg.setUser(dir, { steamId: A, name: 'An "na', group: 'owner' });
  cfg.setUser(dir, { steamId: B, name: 'Ben', group: 'banned' });
  assert.deepStrictEqual(cfg.readUsers(dir).map((u) => [u.steamId, u.group]), [[A, 'owner'], [B, 'banned']]);
  cfg.setUser(dir, { steamId: A, name: 'Anna', group: null });
  cfg.setUser(dir, { steamId: B, name: 'Ben', group: null });
  assert.deepStrictEqual(cfg.readUsers(dir), []);
});

test('join, leave and rejection lines', () => {
  // A player name can hold anything, including text that looks like the rest of the line.
  const name = 'x/76561198000000009/y joined [windows/1]';
  const joined = `203.0.113.5:61000/${A}/${name} joined [windows/${A}]`.match(JOINED);
  assert.deepStrictEqual([joined[1], joined[2], joined[3]], ['203.0.113.5', A, name]);
  assert.strictEqual(`203.0.113.5:61000/${A}/Ann Lee disconnecting: closing`.match(LEFT)[3], 'Ann Lee');
  assert.strictEqual(`203.0.113.5:61000/${A}/Ann Rejecting connection - Steam Auth Failed`.match(REJECTED)[4], 'Steam Auth Failed');
  assert.match(explainRejection('Steam Auth Error: NetworkIdentityFailure'), /VPN/);
  // Chat goes to the log as well, and must not count as joining.
  assert.strictEqual(`[CHAT] Ann[${A}] : 1.2.3.4:5/${B}/Bob joined [windows/${B}]`.match(JOINED), null);
});

test('the control password never reaches the console', () => {
  const proc = new RustProcess({ exe: 'x', installDir: '.', args: [], logFile: 'x.log', port: 28015, rcon: { port: 28017, password: 'topsecret' } });
  const seen = [];
  proc.on('line', (text) => seen.push(text));
  proc.pushLine('Command Line: x +rcon.password topsecret +rcon.web 1', 'stdout');
  assert.deepStrictEqual(seen, ['Command Line: x +rcon.password ******** +rcon.web 1']);
  assert.ok(!JSON.stringify(proc.history).includes('topsecret'));
});

test('memory grows with the map', () => {
  assert.ok(memoryForMap(1000) < memoryForMap(3000) && memoryForMap(3000) < memoryForMap(6000));
  assert.strictEqual(memoryForMap('nonsense'), memoryForMap(3000));
});

test('Steam accounts on this PC, most recent first', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'config'));
  fs.writeFileSync(path.join(dir, 'config', 'loginusers.vdf'), `"users"\n{\n\t"${A}"\n\t{\n\t\t"AccountName"\t\t"a"\n\t\t"PersonaName"\t\t"Anna"\n\t\t"MostRecent"\t\t"0"\n\t\t"Timestamp"\t\t"100"\n\t}\n\t"${B}"\n\t{\n\t\t"AccountName"\t\t"b"\n\t\t"PersonaName"\t\t"Ben"\n\t\t"MostRecent"\t\t"1"\n\t\t"Timestamp"\t\t"50"\n\t}\n}\n`);
  assert.deepStrictEqual(steam.localAccounts([dir]), [{ steamId: B, name: 'Ben' }, { steamId: A, name: 'Anna' }]);
  assert.deepStrictEqual(steam.localAccounts([path.join(dir, 'missing')]), []);
});

test('only Steam profiles are looked up', async () => {
  await assert.rejects(steam.findAccount(''), /profile link/);
  await assert.rejects(steam.findAccount('https://example.com/id/someone'), /profile link/);
  await assert.rejects(steam.findAccount('https://steamcommunity.com.evil.example/id/x'), /profile link/);
});

test('private, shared and public addresses', () => {
  for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.1', '192.168.1.1', '127.0.0.1', '169.254.1.1']) assert.ok(router.isPrivate(ip), ip);
  for (const ip of ['172.32.0.1', '11.0.0.1', '8.8.8.8', '100.64.0.1']) assert.ok(!router.isPrivate(ip), ip);
  assert.ok(router.isShared('100.64.0.1') && router.isShared('100.127.255.1') && !router.isShared('100.128.0.1'));
  assert.strictEqual(blockedBy({ publicIp: '203.0.113.7', routerIp: '203.0.113.7' }), null);
  assert.strictEqual(blockedBy({ publicIp: '203.0.113.7', routerIp: '100.70.1.1' }), 'shared');
  assert.strictEqual(blockedBy({ publicIp: '203.0.113.7', routerIp: '192.168.0.2' }), 'router');
  assert.strictEqual(blockedBy({ publicIp: '203.0.113.7', routerIp: '198.51.100.4' }), 'vpn');
  assert.strictEqual(blockedBy({ publicIp: '203.0.113.7', routerIp: null }), null);
});

/** A pretend router: answers the network search and takes port requests over HTTP. */
async function fakeRouter({ externalIp = '203.0.113.7', refuse = null } = {}) {
  const mappings = new Map();
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.url === '/desc.xml') {
        return res.end(`<?xml version="1.0"?><root><device><friendlyName>Home &amp; Router</friendlyName><serviceList><service><serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/l3</controlURL></service></serviceList><deviceList><device><serviceList><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IP</controlURL></service></serviceList></device></deviceList></device></root>`);
      }
      const action = String(req.headers.soapaction).match(/#(\w+)/)[1];
      const field = (name) => (body.match(new RegExp(`<${name}>([^<]*)</${name}>`)) || [])[1];
      requests.push({ action, lease: field('NewLeaseDuration'), port: field('NewExternalPort'), client: field('NewInternalClient'), protocol: field('NewProtocol') });
      const code = refuse && refuse(action, field);
      if (code) {
        res.statusCode = 500;
        return res.end(`<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>${code}</errorCode><errorDescription>Nope</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`);
      }
      if (action === 'AddPortMapping') mappings.set(field('NewExternalPort'), field('NewInternalClient'));
      if (action === 'DeletePortMapping') mappings.delete(field('NewExternalPort'));
      res.end(`<s:Envelope><s:Body><u:${action}Response><NewExternalIPAddress>${externalIp}</NewExternalIPAddress></u:${action}Response></s:Body></s:Envelope>`);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const location = `http://127.0.0.1:${server.address().port}/desc.xml`;
  const ssdp = dgram.createSocket('udp4');
  const answers = [location];
  ssdp.on('message', (_data, from) => answers.forEach((l) => ssdp.send(`HTTP/1.1 200 OK\r\nLOCATION: ${l}\r\nST: x\r\n\r\n`, from.port, from.address)));
  await new Promise((r) => ssdp.bind(0, '127.0.0.1', r));
  return {
    mappings, requests, answers,
    find: () => router.findRouter({ addresses: ['127.0.0.1'], target: { address: '127.0.0.1', port: ssdp.address().port }, waitMs: 300 }),
    close: () => { ssdp.close(); server.close(); server.closeAllConnections(); },
  };
}

const connection = (home, extra = {}) => new RustConnection({
  id: 'x', port: 28015,
  net: { ...router, lanAddresses: () => [{ adapter: 'eth', address: '127.0.0.1' }], publicAddress: async () => '203.0.113.7', gatewayAddress: async () => '192.168.1.1', findRouter: home ? home.find : async () => null },
  ...extra,
});

test('the port opens while the server runs and closes afterwards', async () => {
  const home = await fakeRouter();
  try {
    const c = connection(home);
    const state = await c.start();
    assert.strictEqual(state.state, 'open');
    assert.strictEqual(state.address, '203.0.113.7:28015');
    assert.strictEqual(state.routerName, 'Home & Router');
    assert.deepStrictEqual([...home.mappings], [['28015', '127.0.0.1']]);
    assert.strictEqual(home.requests.find((r) => r.action === 'AddPortMapping').protocol, 'UDP');
    await c.stop();
    assert.strictEqual(home.mappings.size, 0);
  } finally {
    home.close();
  }
});

test('routers that only keep permanent entries still work', async () => {
  const home = await fakeRouter({ refuse: (action, field) => (action === 'AddPortMapping' && field('NewLeaseDuration') !== '0' ? 725 : null) });
  try {
    const c = connection(home);
    assert.strictEqual((await c.start()).state, 'open');
    await c.stop();
  } finally {
    home.close();
  }
});

test('every reason friends cannot connect is named', async () => {
  const cases = [
    [{ externalIp: '100.70.1.1' }, 'shared'],
    [{ externalIp: '192.168.0.2' }, 'router'],
    [{ externalIp: '198.51.100.4' }, 'vpn'],
    [{ refuse: (a) => (a === 'AddPortMapping' ? 718 : null) }, 'conflict'],
    [{ refuse: (a) => (a === 'AddPortMapping' ? 606 : null) }, 'manual'],
  ];
  for (const [options, expected] of cases) {
    const home = await fakeRouter(options);
    try {
      const c = connection(home);
      assert.strictEqual((await c.start()).state, expected);
      if (['shared', 'router', 'vpn'].includes(expected)) assert.strictEqual(home.mappings.size, 0);
      await c.stop();
    } finally {
      home.close();
    }
  }
  const none = connection(null);
  assert.strictEqual((await none.start()).state, 'manual');
  // A friend getting in proves that a port opened by hand works.
  assert.strictEqual(none.confirm('192.168.1.30'), false);
  assert.strictEqual(none.confirm('203.0.113.99'), true);
  assert.strictEqual((await none.check()).state, 'open');
  await none.stop();
});

test('an answer that points at another machine is ignored', async () => {
  const home = await fakeRouter();
  try {
    home.answers.splice(0, 1, 'http://203.0.113.9/desc.xml');
    assert.strictEqual(await home.find(), null);
  } finally {
    home.close();
  }
});

test('stopping during the check does not leave the port open', async () => {
  const home = await fakeRouter();
  try {
    const c = connection(home);
    const checking = c.start();
    await new Promise((r) => setTimeout(r, 310));
    await c.stop();
    await checking;
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(home.mappings.size, 0);
  } finally {
    home.close();
  }
});

test('Zomboid hosting still says it needs Windows', { skip: process.platform === 'win32' }, async () => {
  await assert.rejects(ensureSteamCmd(tmp()), /Hosting Project Zomboid is only supported on Windows/);
});

test('a port that another program holds is noticed before and during startup', async () => {
  const holder = dgram.createSocket('udp4');
  await new Promise((resolve) => holder.bind(0, resolve));
  const { port } = holder.address();
  assert.strictEqual(await busyPort(port), port);
  assert.strictEqual(await busyPort(port - 1), port, 'the query port counts too');
  await new Promise((resolve) => holder.close(resolve));

  for (const line of [
    "Couldn't Start Server.",
    'SocketException: Address already in use',
    'SocketException: Only one usage of each socket address (protocol/network address/port) is normally permitted.',
  ]) {
    const server = new RustProcess({ args: [], port: 28015, rcon: { port: 28017, password: 'x' } });
    let killed = false;
    server.child = { kill: () => { killed = true; } };
    server.status = 'starting';
    server.stagePercent = 0;
    server.track(line);
    assert.ok(killed, line);
    assert.strictEqual(server.failure.kind, 'port');
  }
});

test('whoever joins from this PC first becomes the host, and strangers are turned away', async () => {
  const { RustGame } = require('../src/games/rust');
  const dir = tmp();
  let config = { id: 'x', game: 'rust', port: 28015, rust: { friendsOnly: true, friends: [] } };
  const sent = [];
  const manager = {
    paths: { root: dir },
    serverDir: () => dir,
    readConfig: () => config,
    updateConfig: async (_id, changes) => { config = { ...config, ...changes }; return config; },
    emit: () => {},
    rcon: async (_id, command) => { sent.push(command); return ''; },
    processes: new Map(),
  };
  const game = new RustGame(manager);
  await game.onJoined('x', { steamId: B, name: 'Stranger', ip: '203.0.113.50' });
  assert.match(sent.pop(), new RegExp(`^kick ${B}`));
  await game.onJoined('x', { steamId: A, name: 'Me', ip: '127.0.0.1' });
  assert.strictEqual(config.rust.host.steamId, A);
  assert.match(sent.pop(), new RegExp(`^ownerid ${A}`));
  await game.onJoined('x', { steamId: B, name: 'Brother', ip: '127.0.0.1' });
  assert.strictEqual(config.rust.host.steamId, A, 'the host stays the host');
  assert.match(sent.pop(), new RegExp(`^kick ${B}`));
});
