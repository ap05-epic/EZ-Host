// The second half of the Rust checks: plugins, the live map, players' inventories,
// rules, the invite page and friends-only. Drives a real server through the engine,
// with stand-in players from rust-test-players.cs instead of real ones.
//
//   node scripts/rust-plugins-smoke.js [data folder]
//
// Same data folder and EZHOST_TEST_ARGS as rust-smoke.js. KEEP=1 leaves the server
// running so the app can be opened on it.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ServerManager } = require('../src/engine/manager');
const carbon = require('../src/games/rust/carbon');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..', '.dev-data'));
const HOST = '76561198000000001';
const FRIEND = '76561198000000002';
const step = (text) => console.log(`\n== ${text}`);
// The page restarts when its link changes; a kept-alive connection to the old one fails once.
const get = (url, options) => fetch(url, options).catch(() => fetch(url, options));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, test, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Waited ${seconds} s for: ${what}`);
    await wait(700);
  }
}

/** A router that answers at once, so no real one is touched. */
function fakeNetwork(manager, calls) {
  const connect = manager.rust.connect.bind(manager.rust);
  const { RustConnection } = require('../src/games/rust/connection');
  const router = { name: 'Test router', localAddress: '192.168.1.20', externalAddress: async () => '203.0.113.7', open: async (port, _d, protocol = 'UDP') => calls.push(`open ${port} ${protocol}`), close: async (port, protocol = 'UDP') => calls.push(`close ${port} ${protocol}`) };
  manager.rust.connect = (id, log) => {
    const real = RustConnection.prototype.start;
    RustConnection.prototype.start = function start() {
      this.net = { ...this.net, publicAddress: async () => '203.0.113.7', findRouter: async () => router, gatewayAddress: async () => '192.168.1.1', lanAddresses: () => [{ adapter: 'eth', address: '192.168.1.20' }] };
      return real.call(this);
    };
    try {
      return connect(id, log);
    } finally {
      RustConnection.prototype.start = real;
    }
  };
  const extra = (process.env.EZHOST_TEST_ARGS || '').split(' ').filter(Boolean);
  const buildArgs = manager.rust.buildArgs.bind(manager.rust);
  manager.rust.buildArgs = (...args) => [...buildArgs(...args), ...extra];
}

async function main() {
  const manager = new ServerManager(root);
  const calls = [];
  fakeNetwork(manager, calls);
  const lines = [];
  manager.on('console', (_id, l) => {
    lines.push(l.text);
    if (process.env.VERBOSE === '1') console.log(`  | ${l.text}`);
    else if (l.stream === 'system') console.log(`  [app] ${l.text}`);
  });
  const { rust } = manager;

  step('Create with a preset');
  const { id } = await rust.create({ name: 'Plugin test', worldSize: 1500, seed: 4711, hostSteamId: HOST, preset: 'duo', settings: { maxPlayers: 6 } });
  try {
    await until('install', () => manager.describe(id).status === 'stopped' && manager.describe(id).installed, 300);
    carbon.prepare(manager.serverDir(id), {});
    fs.copyFileSync(path.join(__dirname, 'rust-test-players.cs'), path.join(carbon.folder(manager.serverDir(id), 'plugins'), 'EZTest.cs'));

    step('Start with plugins');
    await manager.start(id);
    await until('running', () => {
      const s = manager.describe(id);
      if (s.status === 'stopped') throw new Error(`It stopped: ${JSON.stringify(s.lastFailure)}`);
      return s.status === 'running';
    }, 400);
    await until('the app plugin', () => rust.linked(id), 120);
    console.log(`  ${JSON.stringify(rust.pluginStatus(id))}`);
    const value = async (name) => (await manager.rcon(id, name)).replace(/^[^:]*:\s*/, '').replace(/^"|"$/g, '');
    assert.strictEqual(await value('decay.scale'), '0.25');
    assert.match(await manager.rcon(id, 'events.print_server_events'), /airdrop\s+- enabled: True\s+- min hours: 4\.5/);

    step('Map');
    const info = await until('map picture', async () => {
      const i = await rust.map.info(id);
      return i.picture && i;
    }, 90);
    console.log(`  ${info.monuments.map((m) => `${m.name} ${m.x},${m.z}`).join(' · ')}`);
    console.log(`  picture ${Math.round(info.picture.length / 1365)} KB, ${info.monuments.length} landmarks, size ${info.worldSize}`);
    assert.strictEqual(info.worldSize, 1500);
    await manager.rcon(id, 'eztest.players');
    rust.map.forget(id);
    const live = await rust.map.live(id);
    assert.strictEqual(live.players.length, 3);
    for (const type of ['base', 'bag']) assert.ok(live.entities.some((e) => e.type === type), `no ${type} on the map`);
    await rust.mapAction(id, 'airdrop', { x: 50, z: 50 });
    await rust.mapAction(id, 'spawn', { vehicle: 'minicopter', x: 60, z: 60 });
    const heli = (await rust.map.live(id)).entities.find((e) => e.type === 'vehicle');
    assert.ok(heli, 'no minicopter on the map');
    await rust.mapAction(id, 'remove', { entity: heli.id });
    assert.ok(!(await rust.map.live(id)).entities.some((e) => e.id === heli.id), 'the minicopter is still there');
    // Animals need dry, open ground, so first look which parts of this island have it.
    const land = [];
    for (const z of [240, 120, 0, -120, -240]) {
      let row = '';
      for (const x of [-240, -120, 0, 120, 240]) {
        const ok = await rust.mapAction(id, 'spawn', { vehicle: 'chicken', x, z }).then(() => true, (err) => { assert.match(err.message, /open ground/); return false; });
        row += ok ? ' o' : ' .';
        if (ok) land.push({ x, z });
      }
      console.log(`  land${row}`);
    }
    assert.ok(land.length >= 6, 'almost nowhere to place an animal');
    for (const v of rust.vehicles()) await rust.mapAction(id, 'spawn', { vehicle: v.id, ...land[0] }).catch((err) => assert.fail(`${v.name}: ${err.message}`));

    step('Player');
    rust.remember(id, [{ steamId: HOST, name: 'Test Host' }, { steamId: FRIEND, name: 'Test Friend' }]);
    let p = await rust.player(id, `rust:${HOST}`);
    assert.ok(p.live && p.live.main.items.length, p.note);
    const axe = p.live.belt.items.find((i) => i.item === 'hatchet');
    const wood = p.live.main.items.find((i) => i.item === 'wood') || p.live.belt.items.find((i) => i.item === 'wood');
    const act = (action, args) => rust.playerAction(id, `rust:${HOST}`, action, args);
    await act('item-amount', { uid: wood.uid, amount: 123 });
    await act('item-repair', { uid: axe.uid });
    await act('give', { item: 'scrap', count: 500 });
    await act('teleport', { x: 100, z: -50 });
    await act('vitals', { health: 55, food: 200, water: 100 });
    p = await rust.player(id, HOST);
    const all = [...p.live.main.items, ...p.live.belt.items];
    assert.strictEqual(all.find((i) => i.uid === wood.uid).amount, 123);
    assert.ok(all.find((i) => i.uid === axe.uid).condition > 95);
    assert.ok(all.some((i) => i.item === 'scrap' && i.amount === 500));
    assert.ok(Math.abs(p.live.x - 100) < 3 && Math.abs(p.live.z + 50) < 3, `at ${p.live.x}, ${p.live.z}`);
    assert.strictEqual(Math.round(p.live.health), 55);
    await act('item-remove', { uid: axe.uid });
    await act('learn', { item: 'rifle.ak' });
    await act('tp-to', { target: FRIEND });
    const bite = async () => Number((await manager.rcon(id, `eztest.bite ${HOST} 20`)).match(/health: ([\d.]+)/)[1]);
    await act('heal');
    assert.strictEqual((await act('protect', { on: true })).player.safe, true);
    assert.strictEqual(await bite(), 100);
    await act('protect', { on: false });
    assert.ok(await bite() < 100);
    assert.match(await manager.rcon(id, `eztest.hide ${HOST} true`), /hidden: True/);
    assert.strictEqual((await rust.player(id, HOST)).live.hidden, true);
    assert.match(await manager.rcon(id, `eztest.hide ${HOST} false`), /hidden: False/);
    await assert.rejects(act('hide', { on: true }), /online/);
    assert.strictEqual((await rust.mapAction(id, 'spawn', { vehicle: 'wolf', count: 6, player: FRIEND })).count, 6);
    await act('clear');
    p = await rust.player(id, HOST);
    assert.strictEqual(p.live.main.items.length + p.live.belt.items.length + p.live.wear.items.length, 0);

    step('Friends only, and the invite page');
    const login = (steam, name, ip) => manager.rcon(id, `eztest.login ${steam} "${name}" ${ip}`);
    assert.match(await login(HOST, 'Test Host', '127.0.0.1'), /let in/);
    assert.match(await login(FRIEND, 'Test Friend', '198.51.100.4'), /friends only/);
    await until('the refusal in the app', () => manager.whitelistStatus(id).refused.some((r) => r.steamId === FRIEND), 10);
    const invite = rust.inviteInfo(id);
    console.log(`  ${JSON.stringify(invite)}`);
    assert.ok(invite.live && invite.reachable);
    const page = await get(invite.here);
    const html = await page.text();
    assert.ok(html.includes('Plugin test') && html.includes('steam://run/252490//+connect%20localhost:'));
    assert.strictEqual((await get(`${invite.here}/map.png`)).headers.get('content-type'), 'image/png');
    assert.strictEqual((await get(invite.here.replace(/[^/]+$/, 'wrong'))).status, 404);
    await get(`${invite.here}/join`, { method: 'POST' });
    assert.match(await login(FRIEND, 'Test Friend', '127.0.0.1'), /let in/);
    await until('the friend on the list', () => manager.whitelistStatus(id).players.some((f) => f.steamId === FRIEND), 10);
    assert.match(await login(FRIEND, 'Test Friend', '198.51.100.4'), /let in/);
    const old = invite.here;
    const fresh = await rust.setInvite(id, { renew: true });
    assert.notStrictEqual(fresh.here, old);
    assert.strictEqual((await get(old)).status, 404);
    assert.strictEqual((await get(fresh.here)).status, 200);

    step('Rules while running');
    await rust.rules.save(id, { 'server.bulletdamage': 0.5, 'server.pve': true });
    assert.strictEqual(await value('server.bulletdamage'), '0.5');
    await rust.rules.save(id, { 'server.bulletdamage': null });
    assert.strictEqual(await value('server.bulletdamage'), '1');
    await rust.rules.saveRates(id, { gather: 5, craftSpeed: 10, stackSize: 4 });
    const rates = JSON.parse(await manager.rcon(id, 'eztest.rates'));
    console.log(`  ${JSON.stringify(rates)}`);
    assert.strictEqual(rates.gather10, 50);
    assert.strictEqual(rates.woodStack, 4000);
    const view = await rust.rules.view(id);
    assert.ok(view.all.length > 1000, `only ${view.all.length} settings`);
    assert.strictEqual(view.groups[0].options[0].value, 'true');
    await rust.rules.applyPreset(id, 'normal');
    assert.strictEqual(await value('server.pve'), 'False');
    assert.strictEqual(await value('decay.scale'), '1');
    assert.strictEqual(JSON.parse(await manager.rcon(id, 'eztest.rates')).woodStack, 1000);
    for (const action of ['airdrop', 'heli', 'cargo', 'chinook', 'bradley', 'boats', 'day']) await rust.serverAction(id, action);
    await rust.serverAction(id, 'weather', { scene: 'Storm' });
    await rust.serverAction(id, 'weather', {});
    const events = (await rust.map.live(id)).entities.map((e) => e.type);
    console.log(`  on the map: ${[...new Set(events)].join(', ')}`);

    step('Plugins from uMod');
    const found = await rust.plugins.search(id, { query: 'backpacks' });
    assert.strictEqual(found.plugins[0].name, 'Backpacks');
    const result = await rust.plugins.install(id, { name: 'Backpacks', slug: found.plugins[0].slug });
    console.log(`  ${JSON.stringify(result)}`);
    assert.ok(result.loaded, result.error);
    let list = (await rust.plugins.list(id)).plugins;
    const bag = list.find((x) => x.name === 'Backpacks');
    assert.ok(bag.loaded && bag.enabled && bag.fromCatalog);
    assert.ok(!list.some((x) => x.name === 'EZHost'), 'the app plugin is listed');
    const rights = (await rust.plugins.rights(id, 'Backpacks')).rights;
    assert.strictEqual(rights.find((r) => r.name === 'backpacks.use').who, 'everyone');
    await rust.plugins.setRight(id, 'backpacks.fetch', 'admins');
    assert.strictEqual((await rust.plugins.rights(id, 'Backpacks')).rights.find((r) => r.name === 'backpacks.fetch').who, 'admins');
    const settings = await until('plugin settings', () => rust.plugins.settings(id, 'Backpacks').catch(() => null), 10);
    await rust.plugins.saveSettings(id, 'Backpacks', { value: settings.value });
    await assert.rejects(rust.plugins.saveSettings(id, 'Backpacks', { text: '{ broken' }), /not valid/);
    assert.deepStrictEqual(await rust.plugins.updates(id), []);
    await rust.plugins.setEnabled(id, 'Backpacks', false);
    await until('unloaded', async () => !(await rust.plugins.state(id)).has('Backpacks'), 20);
    assert.ok((await rust.plugins.setEnabled(id, 'Backpacks', true)).loaded);
    const broken = path.join(root, 'Broken.cs');
    fs.writeFileSync(broken, 'namespace Oxide.Plugins { [Info("Broken", "x", "1.0.0")] class Broken : RustPlugin { void Init() { Nope(); } } }');
    const bad = await rust.plugins.installFile(id, broken);
    fs.rmSync(broken);
    console.log(`  broken plugin: ${bad.error}`);
    assert.match(bad.error, /Nope/);
    await rust.plugins.remove(id, 'Broken');
    await rust.plugins.remove(id, 'Backpacks', { settings: true });
    list = (await rust.plugins.list(id)).plugins;
    assert.deepStrictEqual(list.map((x) => x.name), ['EZTest']);

    if (process.env.KEEP === '1') {
      console.log(`\nLeft running: ${id}`);
      await new Promise(() => {});
    }

    step('Stop, then start without plugins');
    await manager.stop(id);
    await wait(500);
    const { port } = manager.describe(id);
    assert.deepStrictEqual(calls.sort(), [`close ${port} TCP`, `close ${port} UDP`, `open ${port} TCP`, `open ${port} UDP`].sort());
    await assert.rejects(fetch(fresh.here));
    await rust.setPlugins(id, false);
    await manager.start(id);
    await until('running', () => manager.describe(id).status === 'running', 300);
    assert.ok(!/Carbon/.test(await manager.rcon(id, 'c.version')), 'the plugin loader is still active');
    const plain = await rust.map.live(id);
    assert.strictEqual(plain.linked, false);
    assert.ok(plain.entities.some((e) => e.type === 'base'), 'no bases without plugins');
    assert.ok((await rust.map.info(id)).picture);
    await assert.rejects(rust.mapAction(id, 'airdrop', { x: 0, z: 0 }), /needs plugins/);
    await get(`${rust.inviteInfo(id).here}/join`, { method: 'POST' });
    const NEW = '76561198000000055';
    fs.appendFileSync(manager.processes.get(id).logFile, `127.0.0.1:61000/${NEW}/Newcomer joined [windows/${NEW}]\n`);
    await until('the newcomer on the list', () => manager.whitelistStatus(id).players.some((f) => f.steamId === NEW), 10);
    await manager.stop(id);
    console.log('\nAll good.');
  } finally {
    await manager.stopAll();
    await manager.remove(id).catch((err) => console.error(err.message));
  }
}

main().then(() => process.exit(0), (err) => {
  console.error(`\nFAILED: ${err.stack}`);
  process.exit(1);
});
