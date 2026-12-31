// Drives a real Rust server through the engine without the UI: create, install,
// start, run commands, stop, back up, start a new map, delete.
//
//   node scripts/rust-smoke.js [data folder]
//
// Works on Windows and Linux (there, `tar` has to be bsdtar like on Windows, or
// restoring a backup fails). Downloads about 5 GB the first time; pass a data
// folder that already has games/rust-server to skip that. Set EZHOST_TEST_ARGS to
// add start options, e.g. "+server.autoUploadMap false" on a network that blocks it.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ServerManager } = require('../src/engine/manager');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..', '.dev-data'));
const verbose = process.env.VERBOSE === '1';
const FRIEND = '76561198000000001';
const step = (text) => console.log(`\n== ${text}`);

async function main() {
  const manager = new ServerManager(root);
  // No real router, public address or firewall is touched by this script.
  const calls = [];
  const connect = manager.rust.connect.bind(manager.rust);
  manager.rust.connect = (id, log) => {
    const { RustConnection } = require('../src/games/rust/connection');
    const router = {
      name: 'Test router', localAddress: '192.168.1.20',
      externalAddress: async () => '203.0.113.7',
      open: async (port, _description, protocol = 'UDP') => calls.push(`open ${port} ${protocol}`),
      close: async (port, protocol = 'UDP') => calls.push(`close ${port} ${protocol}`),
    };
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

  const lines = [];
  manager.on('console', (_id, l) => {
    lines.push(l.text);
    if (verbose) console.log(`  | ${l.text}`);
  });
  manager.on('install', (_id, e) => e.message && console.log(`  [install] ${e.message}`));
  let lastStage = '';
  manager.on('startup', (_id, s) => {
    const text = `${s.label}${s.progress ? ` ${s.progress.done}%` : ''}`;
    if (text !== lastStage) console.log(`  [start] ${text}`);
    lastStage = text;
  });
  const waitFor = (id, status, minutes = 10) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Still not ${status}`)), minutes * 60000);
    const check = () => {
      const s = manager.describe(id);
      const failed = status === 'running' && s.status === 'stopped';
      if (s.status !== status && !failed) return;
      clearTimeout(timer);
      manager.off('status', check);
      if (failed) reject(new Error(`It stopped instead of starting: ${JSON.stringify(s.lastFailure)}`));
      else resolve(s);
    };
    manager.on('status', check);
    check();
  });
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));

  step('Create');
  const { id } = await manager.rust.create({
    name: 'Anna\'s "Rust" & Friends', worldSize: 1500, seed: 1234,
    settings: { pve: true, decay: false, radiation: false, maxPlayers: 6, description: 'Line one\nLine two' },
    hostSteamId: '76561198000000009',
  });
  try {
    await waitFor(id, 'stopped');
    assert.ok(manager.describe(id).installed, `not installed: ${manager.describe(id).installError}`);

    step('First start: builds the map');
    await manager.start(id);
    const proc = manager.processes.get(id);
    await waitFor(id, 'running');
    console.log(`  started in ${Math.round(proc.startupMs / 1000)} s`);
    assert.ok(!lines.some((l) => l.includes(proc.secret)), 'the control password was shown in the console');
    assert.ok(lines.some((l) => l.includes('********')), 'the start options were not shown');

    step('Settings reached the server');
    const ask = async (name) => (await manager.rcon(id, name)).replace(/^[^:]*:\s*/, '').replace(/^"|"$/g, '');
    const expected = {
      'server.hostname': "Anna's Rust & Friends", 'server.pve': 'True', 'decay.scale': '0', 'decay.upkeep': 'False',
      'server.radiation': 'False', 'server.maxplayers': '6', 'server.worldsize': '1500', 'server.seed': '1234', 'app.port': '-1',
    };
    for (const [name, value] of Object.entries(expected)) {
      const got = await ask(name);
      console.log(`  ${name} = ${got}`);
      assert.strictEqual(got, value, name);
    }
    console.log(`  server.description = ${JSON.stringify(await ask('server.description'))}`);
    // Answers differently when the server already read them from users.cfg as an owner.
    const again = await manager.rcon(id, 'ownerid 76561198000000009 "x" "y"');
    console.log(`  host admin: ${again}`);
    assert.match(again, /already/i, 'the host is not admin');

    step('Change settings while running');
    const saved = await manager.rust.saveSettings(id, { pve: false, decay: true, maxPlayers: 8, hostname: 'Second name', description: '' });
    assert.strictEqual(saved.needsRestart, false);
    assert.strictEqual(await ask('server.pve'), 'False');
    assert.strictEqual(await ask('decay.scale'), '1');
    assert.strictEqual(await ask('server.maxplayers'), '8');
    assert.strictEqual(await ask('server.hostname'), 'Second name');
    assert.strictEqual(manager.describe(id).name, 'Second name');

    step('Console commands');
    manager.sendCommand(id, 'server.pve');
    await settle(1500);
    assert.ok(lines.some((l) => /server\.pve: "False"/i.test(l)), 'no answer in the console');
    assert.deepStrictEqual(await manager.syncOnlinePlayers(id), []);
    await manager.rust.serverAction(id, 'message', { text: 'Hello "everyone"' });
    await manager.rust.serverAction(id, 'day');
    console.log(`  frame rate ${await manager.rust.framerate(id)}, metrics ${JSON.stringify(await manager.serverMetrics(id))}`);

    step('Friends only');
    const log = (line) => fs.appendFileSync(proc.logFile, `${line}\n`);
    log(`203.0.113.50:61000/${FRIEND}/Stran"ger joined [windows/${FRIEND}]`);
    await settle(1500);
    assert.deepStrictEqual(manager.whitelistStatus(id).refused.map(({ steamId, name }) => ({ steamId, name })), [{ steamId: FRIEND, name: 'Stran"ger' }]);
    await manager.whitelistAdd(id, FRIEND);
    assert.ok(manager.whitelistStatus(id).players.some((p) => p.steamId === FRIEND));
    assert.deepStrictEqual(manager.whitelistStatus(id).refused, []);
    log(`203.0.113.50:61000/${FRIEND}/Stran"ger joined [windows/${FRIEND}]`);
    await settle(1000);
    assert.deepStrictEqual(manager.players(id), ['Stran"ger']);
    log(`203.0.113.50:61000/${FRIEND}/Stran"ger disconnecting: closing`);
    await settle(1000);
    assert.deepStrictEqual(manager.players(id), []);

    step('Admin and ban');
    await manager.playerAction(id, `rust:${FRIEND}`, 'op');
    assert.ok((await manager.listPlayersWithNames(id)).find((p) => p.steamId === FRIEND).op);
    await manager.playerAction(id, `rust:${FRIEND}`, 'deop');
    await manager.playerAction(id, `rust:${FRIEND}`, 'ban');
    let friend = (await manager.listPlayersWithNames(id)).find((p) => p.steamId === FRIEND);
    assert.ok(friend.banned && !friend.op);
    await manager.playerAction(id, `rust:${FRIEND}`, 'pardon');
    friend = (await manager.listPlayersWithNames(id)).find((p) => p.steamId === FRIEND);
    assert.ok(!friend.banned);
    await assert.rejects(manager.playerAction(id, `rust:${FRIEND}`, 'kick'), /online/);
    assert.ok(manager.rust.items().length > 500);

    step('Connection');
    const join = await manager.rust.joinInfo(id);
    console.log(`  ${JSON.stringify(join.connection)}`);
    assert.strictEqual(join.connection.state, 'open');

    step('Backup while running, then stop');
    const backup = await manager.createBackup(id, 'Test');
    console.log(`  backup ${JSON.stringify(backup).slice(0, 160)}`);
    const before = Date.now();
    await manager.stop(id);
    console.log(`  stopped in ${((Date.now() - before) / 1000).toFixed(1)} s`);
    const stopped = manager.describe(id);
    assert.strictEqual(stopped.status, 'stopped');
    assert.strictEqual(stopped.crashed, false);
    await settle(200);
    // UDP for the game, TCP for the invite page.
    assert.deepStrictEqual([...calls].sort(), ['close', 'open'].flatMap((what) => [`${what} ${stopped.port} TCP`, `${what} ${stopped.port} UDP`]));

    step('Second start keeps the world');
    const saves = manager.rust.saves(id);
    assert.strictEqual(saves.length, 1);
    await manager.start(id);
    await waitFor(id, 'running');
    console.log(`  started in ${Math.round(manager.processes.get(id).startupMs / 1000)} s`);
    assert.strictEqual(await ask('server.pve'), 'False');
    assert.strictEqual(await ask('decay.scale'), '1');
    assert.strictEqual(await ask('server.hostname'), 'Second name');

    step('Two servers on one port');
    const { id: other } = await manager.rust.create({ name: 'Same port', worldSize: 1500, seed: 1234 });
    try {
      await waitFor(other, 'stopped');
      assert.notStrictEqual(manager.describe(other).port, manager.describe(id).port);
      await manager.updateConfig(other, { port: manager.describe(id).port });
      fs.cpSync(manager.rust.worldDir(id), manager.rust.worldDir(other), { recursive: true });
      await assert.rejects(manager.start(other), /already using this server's port/);
      assert.strictEqual(manager.describe(other).status, 'stopped');
    } finally {
      await manager.stop(other);
      await manager.remove(other);
    }

    step('"quit" typed in the console is a normal stop');
    manager.sendCommand(id, 'quit');
    await waitFor(id, 'stopped');
    assert.strictEqual(manager.describe(id).crashed, false);

    step('New map');
    const fresh = await manager.rust.newWorld(id, { worldSize: 1750 });
    assert.strictEqual(fresh.worldSize, 1750);
    assert.notStrictEqual(fresh.seed, 1234);
    assert.strictEqual(fresh.hasWorld, false);
    assert.strictEqual((await manager.listBackups(id)).length, 2);
    assert.ok(fs.existsSync(manager.rust.serverCfg(id)));

    step('Restoring a backup brings the old map back');
    const oldest = (await manager.listBackups(id)).pop();
    await manager.restoreBackup(id, oldest.id);
    const back = manager.rust.settings(id);
    assert.deepStrictEqual([back.worldSize, back.seed, back.hasWorld], [1500, 1234, true]);
    await manager.start(id);
    await waitFor(id, 'running');
    assert.strictEqual(manager.processes.get(id).newWorld, false);
    assert.strictEqual(await manager.rcon(id, 'server.seed').then((t) => /1234/.test(t)), true);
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
