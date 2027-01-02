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
const { RustProcess, busyPort, JOINED, LEFT, REJECTED, PHONE_PROBLEM } = require('../src/games/rust/process');
const { RustGame, pathsBuilt, memoryForMap, explainRejection } = require('../src/games/rust');
const options = require('../src/games/rust/options');
const map = require('../src/games/rust/map');
const { PICKS, readHeader, isPlugin } = require('../src/games/rust/plugins');
const { addStarter, STARTERS, QUESTS } = require('../src/games/rust/starter');
const { BASES, layOut, toCopyPaste } = require('../src/games/rust/raid-bases');
const { InviteServer, joinLink, plainIp } = require('../src/games/rust/invite');
const { VEHICLES, CREATURES, vehicleName } = require('../src/games/rust/vehicles');
const { rustAdvice } = require('../src/games/rust/advice');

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

test('the phone app gets its own TCP port, and a router that says no does not stop the game', async () => {
  const home = await fakeRouter();
  try {
    const c = connection(home, { phonePort: 28082 });
    assert.strictEqual((await c.start()).state, 'open');
    assert.deepStrictEqual(c.opened, [{ port: 28015, protocol: 'UDP' }, { port: 28082, protocol: 'TCP' }]);
    await c.stop();
    assert.strictEqual(home.mappings.size, 0);
  } finally {
    home.close();
  }
  const strict = await fakeRouter({ refuse: (action, field) => (action === 'AddPortMapping' && field('NewProtocol') === 'TCP' ? 501 : null) });
  try {
    const c = connection(strict, { phonePort: 28082 });
    assert.strictEqual((await c.start()).state, 'open');
    assert.deepStrictEqual(c.opened, [{ port: 28015, protocol: 'UDP' }]);
    await c.stop();
  } finally {
    strict.close();
  }
});

test('a new island finishes its paths at full speed, then the empty server goes quiet', async () => {
  const report = (done) => `=== RustNav navmeshes (49) ===\ndefault                                  worker        0.0ms  tiles ${done}/178084 first full build building\noilrig_2.prefab worker 0.0ms  tiles    196/196    first full build 46.5s`;
  assert.strictEqual(pathsBuilt(report(89042)), 0.5);
  assert.strictEqual(pathsBuilt('Command not found'), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezhost-paths-'));
  const sent = [];
  const lines = [];
  const proc = {};
  const parts = [20000, 60000, 100000, 178084];
  let players = [];
  const rcon = async (_id, line) => {
    if (line !== 'rustnav.navmeshstats') { sent.push(line); return ''; }
    return report(parts.length > 1 ? parts.shift() : parts[0]);
  };
  const game = Object.assign(Object.create(RustGame.prototype), {
    building: new Set(), hurried: new Set(), serverCfg: () => path.join(dir, 'server.cfg'),
    m: { remote: true, processes: new Map([['a', proc]]), isRunning: () => true, players: () => players, rcon },
  });
  fs.writeFileSync(path.join(dir, 'server.cfg'), 'fps.limit "60"\n');
  await game.buildPaths('a', proc, (line) => lines.push(line), { every: 1 });
  assert.deepStrictEqual(sent, ['rustnav.collectbudgetms 10', 'fps.limit 240', 'rustnav.collectbudgetms 1', 'fps.limit 15']);
  assert.strictEqual(lines.length, 4);
  // An island that was finished before is left alone.
  sent.length = 0;
  await game.buildPaths('a', proc, () => assert.fail('nothing to report'), { every: 1 });
  assert.deepStrictEqual(sent, []);
  // Somebody is on already: their game goes first.
  players = [{}];
  parts.splice(0, parts.length, 20000, 178084);
  await game.buildPaths('a', proc, () => {}, { every: 1 });
  assert.deepStrictEqual(sent, ['rustnav.collectbudgetms 3', 'fps.limit 60', 'rustnav.collectbudgetms 1', 'fps.limit 60']);
});

test('the phone app is only called ready once the game says so', async () => {
  const look = async ({ phone = true, phoneProblem = false, answer = 'Server ID: 1' }) => {
    const game = Object.assign(Object.create(RustGame.prototype), { m: { readConfig: () => ({ port: 28015, rust: { phone } }), processes: new Map([['a', { child: {}, phoneProblem }]]), isRunning: () => true, rcon: async () => answer } });
    const { on, problem, ready, port } = await game.phoneInfo('a');
    assert.strictEqual(port, 28082);
    return [on, problem, ready];
  };
  assert.deepStrictEqual(await look({}), [true, false, true]);
  assert.deepStrictEqual(await look({ answer: 'Companion server is not enabled' }), [true, false, false]);
  assert.deepStrictEqual(await look({ phoneProblem: true }), [true, true, false]);
  assert.deepStrictEqual(await look({ phone: false }), [false, false, false]);
});

test('the app notices when the phone app cannot reach the server', () => {
  for (const line of ['Rust+ companion server connectivity test failed! Disabling Rust+ features.', 'Failed to setup companion server registration: x']) assert.match(line, PHONE_PROBLEM);
  assert.doesNotMatch('Rust+ companion server connectivity test has warnings:', PHONE_PROBLEM);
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

test('a router is left alone when its owner did not ask for the port', async () => {
  const home = await fakeRouter({});
  try {
    const c = connection(home);
    c.auto = false;
    const state = await c.start();
    assert.strictEqual(state.state, 'manual');
    assert.match(state.message, /leaves your router alone/);
    assert.strictEqual(home.mappings.size, 0);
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

// ---------- maps ----------

test('squares on the map are named like in the game', () => {
  assert.strictEqual(map.gridName(-1499, 1499, 3000), 'A0');
  assert.strictEqual(map.gridName(1499, -1499, 3000), 'T19');
  assert.strictEqual(map.gridName(0, 0, 3000), 'K10');
  assert.strictEqual(map.gridName(1600, 0, 3000), '');
  // After Z comes AA.
  assert.strictEqual(map.gridName(-2000 + 26.5 * (4000 / 27), 1990, 4000), 'AA0');
});

test('what the console says about the map is understood', () => {
  const [town] = map.parseMonuments('type name prefab pos\nRadtown Launch Site assets/bundled/prefabs/autospawn/monument/xlarge/launch_site_1.prefab (412.5, 3.0, -88.1)\nCave Cave assets/x.prefab (1, 2, 3)');
  assert.deepStrictEqual([town.name, town.x, town.z], ['Launch Site', 412.5, -88.1]);
  assert.deepStrictEqual(map.parsePlayers(`SteamID DisplayName POS ROT\n${A} Anna (B) (10.5, 2.0, -30.2) (0.0, 0.0, 1.0)`).map((p) => [p.id, p.name, p.x, p.z]), [[A, 'Anna (B)', 10.5, -30.2]]);
  assert.deepStrictEqual(map.parseCupboards('EntityId Position Authed\n901 (20.0, 5.1, 20.0) Anna, Ben').map((b) => [b.type, b.id, b.more.people]), [['base', '901', ['Anna', 'Ben']]]);
});

test('map links: RustMaps, Dropbox, and the ones Rust cannot use', () => {
  assert.deepStrictEqual(options.readRustMapsLink('https://rustmaps.com/map/4000_1337?x=1'), { worldSize: 4000, seed: 1337 });
  assert.strictEqual(options.readRustMapsLink('https://example.com/a.map'), null);
  assert.match(options.directLink('https://www.dropbox.com/scl/fi/abc/Island.map?rlkey=1&dl=0'), /dl=1/);
  assert.throws(() => options.directLink('https://drive.google.com/file/d/1/view'), /Google Drive/);
  assert.throws(() => options.directLink('file:///C:/a.map'), /https/);
  assert.throws(() => options.directLink('hello'), /full link/);
  assert.strictEqual(options.customMapName('https://example.com/maps/My+Island.v2.map?dl=1'), 'My Island.v2');
});

// ---------- rules ----------

test('rules are kept inside what Rust accepts', () => {
  assert.strictEqual(options.clean('server.pve', true), 'true');
  assert.strictEqual(options.clean('decay.scale', '99'), '10');
  assert.throws(() => options.clean('decay.scale', 'fast'), /needs a number/);
  assert.throws(() => options.clean('server.era', 'Future'), /Pick one/);
  assert.ok(!options.clean('some.setting', 'a"\nb').includes('\n'));
  assert.strictEqual(options.cleanRates({ gather: 5000, loot: '' }).gather, 100);
  assert.strictEqual(options.cleanRates({ gather: 5000, loot: '' }).loot, 1);
});

test('every preset only uses settings the app knows', () => {
  const known = new Set(options.GROUPS.flatMap((g) => g.options.map((o) => o.key)));
  const rates = new Set([...options.RATES.map((r) => r.key), 'dayMinutes', 'nightMinutes']);
  for (const p of options.PRESETS) {
    for (const [key, value] of Object.entries(p.cfg)) {
      assert.ok(known.has(key), `${p.id}: ${key}`);
      assert.strictEqual(options.clean(key, value), String(value), `${p.id}: ${key}`);
    }
    for (const key of Object.keys(p.rates)) assert.ok(rates.has(key), `${p.id}: ${key}`);
    assert.ok(options.OFTEN[p.events] !== undefined);
  }
  assert.strictEqual(known.size, options.GROUPS.flatMap((g) => g.options).length, 'a setting is listed twice');
});

test('the preset for two fills the island and doubles the scientists', () => {
  const duo = options.PRESETS.find((p) => p.id === 'duo');
  assert.strictEqual(options.companionSettings({ rates: duo.rates }).Scientists, 2);
  assert.strictEqual(options.companionSettings({}).Scientists, 1);
  assert.strictEqual(options.cleanRates({ scientists: 50 }).scientists, 5);
  assert.strictEqual(duo.cfg['spawn.max_density'], 1.5);
});

test('how often events happen becomes console commands', () => {
  assert.deepStrictEqual(options.eventCommands({ cargo: 'never' }), ['events.set_event_enabled cargo false']);
  assert.deepStrictEqual(options.eventCommands({ airdrop: 'often' }), ['events.set_event_enabled airdrop true', 'events.set_event_min_delay airdrop 4.5', 'events.set_event_max_delay airdrop 9']);
  assert.deepStrictEqual(options.eventCommands({}), []);
});

test('Rust\'s own list of settings is read, brackets and all', () => {
  const found = options.parseFind('Variables:\n decay.scale  How fast (0 = off) things rot (1)\n server.hostname   (My (nice) server)\nCommands:\n server.stop( string text ) (x)');
  assert.deepStrictEqual(found.map((o) => [o.key, o.value]), [['decay.scale', '1'], ['server.hostname', 'My (nice) server']]);
});

// ---------- plugins ----------

test('plugin files are recognised', () => {
  const source = 'using System;\n// Requires: CopyPaste\nnamespace Oxide.Plugins {\n[Info("Quick \\"Sort\\"", "Someone", "1.2.3")]\n[Description("Sorts boxes")]\nclass QuickSort : RustPlugin { [ChatCommand("sort")] void A() {} } }';
  assert.ok(isPlugin(source));
  assert.ok(!isPlugin('<!doctype html><title>Not found</title>'));
  const header = readHeader(source);
  assert.deepStrictEqual([header.name, header.version, header.author, header.needs, header.commands], ['QuickSort', '1.2.3', 'Someone', ['CopyPaste'], ['sort']]);
  assert.strictEqual(new Set(PICKS.map((p) => p.name)).size, PICKS.length);
  for (const v of [...VEHICLES, ...CREATURES]) assert.match(v.prefab, /^assets\/[a-z0-9_./ -]+\.prefab$/, v.name);
  assert.deepStrictEqual(['4module_car_spawned.entity', 'rhib.deepsea', 'workcart.entity', 'magnetcrane.entity', 'space_ship.entity'].map(vehicleName), ['Large car', 'RHIB', 'Work cart', 'Magnet crane', 'Space ship']);
});

test('every base to raid can be walked through, and nothing stands in the way', () => {
  const SIZE = { cupboard: [1.14, 0.89], box: [1.78, 1.05], furnace: [0.98, 1.04], bag: [1.04, 1.86], workbench: [1.9, 1], guntrap: [0.53, 1.05], turret: [1.02, 1.27] };
  assert.deepStrictEqual(['small', 'medium', 'large'].map((size) => BASES.filter((b) => b.size === size).length), [2, 2, 2]);
  for (const plan of BASES) {
    const parts = layOut(plan);
    const width = plan.floors[0].rooms[0].length;
    const depth = plan.floors[0].rooms.length;
    const spot = (x, y, z) => `${x * 3 - (width - 1) * 1.5},${y * 3},${z * 3 - (depth - 1) * 1.5}`;
    const at = (p) => `${p.x},${p.y},${p.z}`;
    const walls = parts.filter((p) => ['wall', 'window', 'doorway'].includes(p.part));
    assert.strictEqual(new Set(walls.map(at)).size, walls.length, `${plan.file}: a wall stands twice`);
    const open = new Map(walls.map((p) => [at(p), p.part === 'doorway']));
    const hatches = new Set(parts.filter((p) => p.part === 'hatch').map(at));
    const seen = new Set();
    const go = (x, y, z) => {
      if (x < 0 || z < 0 || x >= width || z >= depth || seen.has(spot(x, y, z))) return;
      seen.add(spot(x, y, z));
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (open.get(spot(x + dx / 2, y, z + dz / 2)) !== false) go(x + dx, y, z + dz);
      if (hatches.has(spot(x, y + 1, z))) go(x, y + 1, z);
      if (hatches.has(spot(x, y, z))) go(x, y - 1, z);
    };
    go(plan.floors[0].doors[0][0], 0, plan.floors[0].doors[0][1]);
    assert.strictEqual(seen.size, width * depth * plan.floors.length, `${plan.file}: a room has no way in`);
    const things = parts.filter((p) => SIZE[p.part]).map((p) => {
      const [w, d] = p.turn % 180 ? [...SIZE[p.part]].reverse() : SIZE[p.part];
      return { ...p, box: [p.x - w / 2, p.x + w / 2, p.z - d / 2, p.z + d / 2] };
    });
    for (const a of things) {
      for (const b of things) if (a !== b && a.y === b.y) assert.ok(a.box[0] > b.box[1] - 0.02 || b.box[0] > a.box[1] - 0.02 || a.box[2] > b.box[3] - 0.02 || b.box[2] > a.box[3] - 0.02, `${plan.file}: ${a.part} stands in ${b.part}`);
      for (const h of parts.filter((p) => p.part === 'hatch')) assert.ok(Math.abs(a.x - h.x) > 1.5 || Math.abs(a.z - h.z) > 1.5 || a.y > h.y + 1 || a.y < h.y - 3, `${plan.file}: ${a.part} blocks a hatch`);
    }
    assert.ok(things.some((p) => p.part === 'cupboard') && things.filter((p) => p.part === 'box').length >= 2, plan.file);
    const file = toCopyPaste(plan);
    assert.strictEqual(file.entities.length, parts.length);
    assert.ok(file.entities.every((e) => /^assets\/prefabs\/[a-z0-9_./ -]+\.prefab$/.test(e.prefabname) && !Object.values(e.pos).includes('NaN')));
  }
});

test('plugins that come empty get a first set, and the host\'s own things stay', async () => {
  const dir = tmp();
  const where = { data: path.join(dir, 'data'), configs: path.join(dir, 'configs'), worldSize: 4500 };
  const put = (file, value) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), JSON.stringify(value)); };
  const read = (file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  // Before a plugin has run there is nothing to go by.
  for (const name of Object.keys(STARTERS)) assert.strictEqual(await addStarter(name, where), null, name);
  assert.strictEqual(await addStarter('Backpacks', where), false);

  put('data/Quests/quests_data.json', { Quest: { Craft: {}, Delivery: {}, Gather: {}, Kill: {}, Loot: {} } });
  assert.strictEqual(await addStarter('Quests', where), true);
  const quests = Object.values(read('data/Quests/quests_data.json').Quest).flatMap((list) => Object.values(list));
  assert.strictEqual(quests.length, QUESTS.length);
  assert.ok(quests.every((q) => q.AmountRequired > 0 && q.Cooldown > 0 && q.Rewards.length && q.Rewards.every((r) => r.ShortName && r.Amount > 0)));
  put('data/Quests/quests_data.json', { Quest: { Gather: { Mine: {} } } });
  assert.strictEqual(await addStarter('Quests', where), false);
  assert.deepStrictEqual(read('data/Quests/quests_data.json'), { Quest: { Gather: { Mine: {} } } });

  put('configs/Kits.json', {});
  assert.strictEqual(await addStarter('Kits', where), true);
  assert.deepStrictEqual(Object.keys(read('data/Kits/kits_data.json')._kits), ['starter', 'builder']);
  assert.strictEqual(await addStarter('Kits', where), false);

  const standard = { 'Profile Enabled': true, 'Additional Bases': { RaidBase1: { 'CopyPaste Options': [{ Option: 'height', Value: '1.0' }] } }, 'Amount Of Items To Spawn': 30, NPCs: { 'Scientist (Items)': { Weapon: ['rifle.ak'] } }, 'Arena Walls': { Enabled: true }, 'Keep This': 7 };
  const config = { Settings: { 'Maintained Events': { 'Always Maintain Max Events': false, 'Max Maintained Events': 3 }, 'Scheduled Events': { Enabled: false } } };
  put('data/RaidableBases/Profiles/RaidBases.json', standard);
  put('configs/RaidableBases.json', config);
  put('data/RaidableBases/Default_Loot.json', [{ shortname: 'my.loot', amount: 1 }]);
  // The host has a base of their own: hands off.
  put('data/copypaste/RaidBase1.json', { mine: true });
  assert.strictEqual(await addStarter('RaidableBases', where), false);
  assert.deepStrictEqual(read('configs/RaidableBases.json'), config);
  fs.rmSync(path.join(dir, 'data/copypaste/RaidBase1.json'));
  assert.strictEqual(await addStarter('RaidableBases', where), true);
  const fort = read('data/RaidableBases/Profiles/ezhost-tower.json');
  assert.deepStrictEqual([Object.keys(fort['Additional Bases']), fort['Keep This'], fort['Arena Walls'].Enabled], [['ezhost-fort'], 7, false]);
  assert.strictEqual(read('data/RaidableBases/Profiles/RaidBases.json')['Profile Enabled'], false);
  const always = read('configs/RaidableBases.json').Settings['Maintained Events'];
  assert.deepStrictEqual([always['Always Maintain Max Events'], always['Max Maintained Events']], [true, 2]);
  assert.strictEqual(read('data/RaidableBases/Default_Loot.json')[0].shortname, 'my.loot');
  for (const plan of BASES) assert.ok(read(`data/copypaste/${plan.file}.json`).entities.length > 20);
});

test('a made map is never so small that it is all sea, and a shared map keeps its size', async () => {
  const { RustGame } = require('../src/games/rust');
  const choose = (what, before) => RustGame.prototype.chooseMap(what, before);
  assert.strictEqual((await choose({ worldSize: 1000, seed: 5 })).worldSize, 1500);
  assert.strictEqual((await choose({ worldSize: 9999 })).worldSize, 6000);
  assert.deepStrictEqual(await choose({ mapLink: 'https://rustmaps.com/map/1000_5' }), { worldSize: 1000, seed: 5, customMap: null });
});

// ---------- inviting friends ----------

test('the invite page needs its secret, hides nothing dangerous and reports who pressed Join', async () => {
  const pressed = [];
  const page = new InviteServer({ port: 0, token: 'abcdefghjkmn', describe: () => ({ name: '<script>x</script> & friends', address: '203.0.113.7:28015', players: [], maxPlayers: 6 }), onJoin: (ip) => pressed.push(ip) });
  await page.start();
  const at = `http://127.0.0.1:${page.port}`;
  const get = (where, init = {}) => fetch(at + where, { ...init, headers: { connection: 'close' } });
  try {
    const res = await get('/abcdefghjkmn');
    const html = await res.text();
    assert.strictEqual(res.status, 200);
    assert.ok(!html.includes('<script>x</script>') && html.includes('&#60;script&#62;'));
    assert.ok(res.headers.get('content-security-policy').includes("default-src 'none'"));
    for (const wrong of ['/', '/wrong', '/abcdefghjkm', '/abcdefghjkmn/other']) assert.strictEqual((await get(wrong)).status, 404, wrong);
    assert.strictEqual((await get('/wrong/join', { method: 'POST' })).status, 404);
    assert.deepStrictEqual(pressed, []);
    assert.strictEqual((await get('/abcdefghjkmn/join', { method: 'POST' })).status, 204);
    assert.deepStrictEqual(pressed, ['127.0.0.1']);
  } finally {
    page.stop();
  }
  assert.strictEqual(plainIp('::ffff:203.0.113.9'), '203.0.113.9');
  assert.strictEqual(joinLink('203.0.113.7:28015'), 'steam://run/252490//+connect%20203.0.113.7:28015');
});

test('the invite page shows the map zoomed in on the island, and nothing in its place without one', async () => {
  const zoom = map.RustMap.prototype.seaZoom({ worldSize: 1500, scale: 1 });
  assert.strictEqual(zoom.toFixed(2), '1.67');
  assert.strictEqual(map.RustMap.prototype.seaZoom({ worldSize: 4000, scale: 0.5 }), 1.5);
  const shown = async (extra) => {
    const page = new InviteServer({ port: 0, token: 'abcdefghjkmn', describe: () => ({ name: 'Island', players: [], maxPlayers: 6, ...extra }) });
    await page.start();
    try {
      return await (await fetch(`http://127.0.0.1:${page.port}/abcdefghjkmn`, { headers: { connection: 'close' } })).text();
    } finally {
      page.stop();
    }
  };
  assert.match(await shown({ picture: 'x.png', zoom }), /scale\(1\.67\)/);
  assert.match(await shown({ picture: 'x.png', zoom: '9;}body{' }), /scale\(1\.00\)/);
  assert.ok(!(await shown({})).includes('id="map"'));
});

test('advice names what is worth changing on this PC and stays quiet otherwise', () => {
  const calm = { totalMb: 32768, serverMb: 5632, worldSize: 3000, players: 6, fpsLimit: 60, fps: 58, entities: 40000, uptimeSeconds: 3600, freeDiskGb: 200, dailyRestart: true };
  const states = (change) => Object.fromEntries(rustAdvice({ ...calm, ...change }).map((c) => [c.id, c.state]));
  assert.ok(Object.values(states({})).every((s) => s === 'good'), JSON.stringify(states({})));
  assert.strictEqual(states({ totalMb: 8192 }).memory, 'bad');
  assert.strictEqual(states({ totalMb: 16384 }).memory, 'better');
  assert.strictEqual(states({ worldSize: 4500 }).map, 'better');
  assert.strictEqual(states({ worldSize: 4500, players: 60 }).map, 'good');
  assert.strictEqual(states({ fpsLimit: 240 }).fps, 'better');
  assert.strictEqual(states({ fpsLimit: -1 }).fps, 'better');
  assert.strictEqual(states({ fps: 12 }).speed, 'bad');
  assert.strictEqual(states({ fps: null }).speed, undefined);
  assert.strictEqual(states({ dailyRestart: false }).restart, 'better');
  assert.strictEqual(states({ dailyRestart: false, uptimeSeconds: 60 * 3600 }).restart, 'bad');
  assert.strictEqual(states({ freeDiskGb: 3 }).disk, 'bad');
  assert.strictEqual(states({ entities: 200000 }).world, 'better');
});
