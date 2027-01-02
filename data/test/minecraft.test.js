// Checks for Minecraft modpacks, mods and plugins, and Zomboid's suggested mods: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const { openJar } = require('../src/engine/jar');
const { neoforgePrefix, newest } = require('../src/engine/loaders');
const { missingRequirements, readPluginInfo } = require('../src/engine/mod-metadata');
const { markRecommended } = require('../src/engine/modrinth');
const mods = require('../src/engine/mods');
const picks = require('../src/engine/minecraft-picks');
const zomboidPicks = require('../src/games/zomboid/picks');
const { ServerManager } = require('../src/engine/manager');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ezhost-mc-'));

function jar(file, files) {
  const zip = new AdmZip();
  for (const [name, text] of Object.entries(files)) zip.addFile(name, Buffer.isBuffer(text) ? text : Buffer.from(text));
  if (file) zip.writeZip(file);
  return zip.toBuffer();
}
const fabric = (id, depends = {}, more = {}) => JSON.stringify({ schemaVersion: 1, id, version: '1.0.0', name: id, depends, ...more });

test('a jar that holds the same name twice can still be read', () => {
  const buf = jar(null, { 'LICENSE_A': 'one', 'LICENSE_B': 'two', 'plugin.yml': 'name: Homes\nversion: 2\n' });
  // Give both entries the same name, as some real plugins have.
  for (let at = buf.indexOf('LICENSE_B'); at >= 0; at = buf.indexOf('LICENSE_B', at + 1)) buf.write('LICENSE_A', at);
  assert.throws(() => new AdmZip(buf).getEntries());
  assert.equal(openJar(buf).read('plugin.yml').toString(), 'name: Homes\nversion: 2\n');
  assert.equal(openJar(buf).read('nothing'), null);
  assert.throws(() => openJar(Buffer.from('<html>not a jar</html>')), /Not a jar/);
});

test('a plugin\'s name is read from both ways of writing plugin.yml', () => {
  const dir = tmp();
  jar(path.join(dir, 'a.jar'), { 'plugin.yml': 'name: \'HuskHomes\'\nversion: \'4.11.2\'\ndepend: [Vault, LuckPerms]\n' });
  jar(path.join(dir, 'b.jar'), { 'paper-plugin.yml': JSON.stringify({ name: 'sleep', version: '1-v4', description: 'One player sleep' }) });
  const a = readPluginInfo(path.join(dir, 'a.jar'));
  assert.deepEqual([a.name, a.version, a.depends], ['HuskHomes', '4.11.2', ['Vault', 'LuckPerms']]);
  assert.equal(readPluginInfo(path.join(dir, 'b.jar')).name, 'sleep');
});

test('mods a pack left out are noticed when another mod needs them', () => {
  const dir = tmp();
  jar(path.join(dir, 'a.jar'), { 'fabric.mod.json': fabric('a', { minecraft: '*', fabricloader: '*', java: '>=21', b: '*', inner: '*', offered: '*' }), 'META-INF/jars/inner.jar': jar(null, { 'fabric.mod.json': fabric('inner') }) });
  jar(path.join(dir, 'c.jar'), { 'fabric.mod.json': fabric('c', {}, { provides: ['offered'] }) });
  assert.deepEqual([...missingRequirements(dir)].map((m) => m.id || m), ['b']);
});

test('the version of a pack that is picked is its newest finished one', () => {
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
  const pick = (list) => markRecommended(list.map(([id, type, age]) => ({ id, type, datePublished: day(age), published: day(age), date: day(age) }))).find((v) => v.recommended).id;
  assert.equal(pick([['new', 'beta', 1], ['ok', 'release', 20], ['old', 'release', 90]]), 'ok');
  assert.equal(pick([['new', 'beta', 1], ['ancient', 'release', 400]]), 'new');
  assert.equal(pick([['only', 'alpha', 3]]), 'only');
});

test('plugins can be turned off and on', async () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'plugins'));
  jar(path.join(dir, 'plugins', 'homes.jar'), { 'plugin.yml': 'name: Homes\nversion: 2\n' });
  const list = () => mods.listMods(dir, { plugins: true }).map((m) => [m.name, m.enabled]);
  assert.deepEqual(list(), [['Homes', true]]);
  await mods.setModEnabled(dir, 'homes.jar', false, { plugins: true });
  assert.deepEqual(list(), [['Homes', false]]);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'plugins')).filter((f) => f.endsWith('.jar')), []);
  await mods.setModEnabled(dir, 'homes.jar', true, { plugins: true });
  assert.deepEqual(list(), [['Homes', true]]);
});

test('suggestions are complete and have no doubles', () => {
  for (const list of [picks.MODPACKS, picks.SERVER_MODS, picks.PLUGINS]) {
    assert.equal(new Set(list.map((p) => p.slug)).size, list.length);
    for (const p of list) assert.ok(/^[a-z0-9_!@$()`.+,"\-']{3,64}$/i.test(p.slug) && p.title && p.why && (p.group || p.mood), p.slug);
  }
  for (const p of picks.MODPACKS) assert.ok(p.memoryMb >= 2048 && p.memoryMb % 512 === 0 && typeof p.friends === 'boolean', p.slug);
  for (const p of picks.PLUGINS) assert.ok(p.use, p.slug);
  assert.equal(new Set(zomboidPicks.MODS.map((m) => m.workshopId)).size, zomboidPicks.MODS.length);
  for (const m of zomboidPicks.MODS) {
    assert.match(m.workshopId, /^\d{6,12}$/);
    assert.ok(m.modId && m.title && m.why && m.group, m.workshopId);
    for (const n of m.needs || []) assert.match(n, /^\d{6,12}\/\S+$/);
  }
  for (const c of zomboidPicks.COLLECTIONS) assert.ok(/^\d{6,12}$/.test(c.id) && c.title && c.why, c.id);
});

test('a mod or plugin that cannot be right is refused before anything is made', async () => {
  const manager = new ServerManager(tmp());
  await assert.rejects(manager.createVanilla({ name: 'x', minecraft: '1.21.1', plugins: ['../../etc'] }), /Unknown plugin/);
  await assert.rejects(manager.addServerMod('none', 'something-else'), /suggested/);
  await assert.rejects(manager.zomboid.applyPicks('none', ['123456789']), /suggested/);
  assert.equal(manager.list().length, 0);
});

test('the right mod loader version is found for a Minecraft version', () => {
  assert.equal(neoforgePrefix('1.21.1'), '21.1.');
  assert.equal(neoforgePrefix('1.21'), '21.0.');
  assert.equal(neoforgePrefix('26.3'), '26.3.0.');
  assert.equal(neoforgePrefix('26.4.1'), '26.4.1.');
  assert.equal(newest(['21.1.9', '21.1.100', '21.1.101-beta']), '21.1.100');
  assert.equal(newest(['26.4.1.9-beta', '26.4.1.13-beta']), '26.4.1.13-beta');
  assert.equal(newest([]), null);
});

test('a new mod loader brings what it needs and leaves the server\'s settings alone', async () => {
  const [stage, dir] = [tmp(), tmp()];
  const put = (at, name, text) => { fs.mkdirSync(path.dirname(path.join(at, name)), { recursive: true }); fs.writeFileSync(path.join(at, name), text); };
  for (const name of ['quilt-server-launch.jar', 'server.jar', 'forge-shim.jar', 'libraries/a/b.jar', 'server.properties', 'world/level.dat', 'installer.log']) put(stage, name, 'new');
  put(dir, 'server.properties', 'mine');
  await new ServerManager(tmp()).takeOver(stage, dir);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['forge-shim.jar', 'libraries', 'quilt-server-launch.jar', 'server.jar', 'server.properties']);
  assert.equal(fs.readFileSync(path.join(dir, 'server.properties'), 'utf8'), 'mine');
  assert.ok(fs.existsSync(path.join(dir, 'libraries/a/b.jar')));
});

test('a player is read from the save file when the server cuts its answer short', async () => {
  const manager = new ServerManager(tmp());
  const asked = [];
  Object.assign(manager, {
    isZomboid: () => false, isRust: () => false, isRunning: () => true, syncOnlinePlayers: async () => {},
    findPlayer: () => ({ name: 'Friend', online: true }), serverDir: () => '/none', readProperties: () => ({}),
    rcon: async (id, command) => { asked.push(command); return 'Friend has the following entity data: {recipeBook: {recipes: ["minecraft:stick", "minecraft:sta...'; },
  });
  await assert.rejects(manager.playerDetails('s', '00000000-0000-0000-0000-000000000000'), /No saved data/);
  await assert.rejects(manager.playerDetails('s', '00000000-0000-0000-0000-000000000000'), /No saved data/);
  assert.deepEqual(asked, ['data get entity Friend', 'save-all', 'data get entity Friend']); // one save for both looks
});

test('the map reads block names the way 26.3 writes them, and the older way', () => {
  const { blockName } = require('../src/engine/map-render');
  assert.equal(blockName('minecraft:stone'), 'minecraft:stone');
  assert.equal(blockName({ '': { type: 8, value: 'minecraft:dirt' } }), 'minecraft:dirt');
  assert.equal(blockName({ id: { type: 8, value: 'minecraft:oak_log' }, properties: { type: 10, value: {} } }), 'minecraft:oak_log');
  assert.equal(blockName({ Name: { type: 8, value: 'minecraft:sand' } }), 'minecraft:sand');
});

test('the Tailscale rule names the ports of every server here, and only those', () => {
  const servers = { a: { game: 'minecraft', port: 25565 }, b: { game: 'rust', port: 28015 }, c: { game: 'zomboid', port: 16261, udpPort: 16262 }, d: { game: 'rust', port: 28015 } };
  const ports = ServerManager.prototype.gamePorts.call({
    list: () => Object.keys(servers).map((id) => ({ id })), gameOf: (id) => servers[id].game, serverPort: (id) => servers[id].port, readConfig: (id) => servers[id],
  });
  assert.deepEqual(ports, ['tcp:25565', 'udp:28015', 'udp:16261-16262']);
});

test('the file for friends holds the modpack, their settings and the server itself', async () => {
  const { buildFriendPack } = require('../src/engine/friend-pack');
  const { readNbt, plain } = require('../src/engine/nbt');
  const dir = tmp();
  const serverDir = path.join(dir, 'server');
  fs.mkdirSync(path.join(serverDir, 'mods-disabled'), { recursive: true });
  const off = jar(path.join(serverDir, 'mods-disabled', 'off.jar'), { 'fabric.mod.json': fabric('off') });
  const sha1 = (data) => require('crypto').createHash('sha1').update(data).digest('hex');
  const file = (name, hash, env) => ({ path: `mods/${name}.jar`, hashes: { sha1: hash, sha512: hash }, env, downloads: [`https://cdn.modrinth.com/data/${name}/x.jar`], fileSize: 1 });
  const base = path.join(dir, 'base.mrpack');
  jar(base, {
    'modrinth.index.json': JSON.stringify({ formatVersion: 1, game: 'minecraft', name: 'Pack', versionId: '1', dependencies: { minecraft: '1.21.1', 'fabric-loader': '0.16.0' },
      files: [file('both', 'a'.repeat(40)), file('serveronly', 'b'.repeat(40), { client: 'unsupported', server: 'required' }), file('off', sha1(off))] }),
    'overrides/options.txt': 'fov:0.5\n', 'overrides/config/a.txt': 'shared', 'client-overrides/config/a.txt': 'client', 'server-overrides/secret.txt': 'no',
  });
  const outFile = path.join(dir, 'out.mrpack');
  const made = await buildFriendPack({ name: 'Ours', minecraft: '1.21.1', loader: 'fabric', loaderVersion: '0.16.0', serverDir, base, address: '100.64.0.5', outFile, staging: path.join(dir, 'staging') });
  assert.equal(made.mods, 1);
  const zip = new AdmZip(outFile);
  const index = JSON.parse(zip.readAsText('modrinth.index.json'));
  assert.deepEqual(index.files.map((f) => f.path), ['mods/both.jar']); // not the server's own mod, nor the one switched off
  assert.deepEqual(index.dependencies, { minecraft: '1.21.1', 'fabric-loader': '0.16.0' });
  assert.equal(zip.readAsText('overrides/config/a.txt'), 'client');
  assert.equal(zip.readAsText('overrides/options.txt'), 'fov:0.5\n');
  assert.equal(zip.getEntry('overrides/secret.txt'), null);
  assert.deepEqual(plain(readNbt(zip.getEntry('overrides/servers.dat').getData())), { servers: [{ name: 'Ours', ip: '100.64.0.5', acceptTextures: 1 }] });
  // A plain server without any extras: just the right Minecraft, no mod loader.
  await buildFriendPack({ name: 'Plain', minecraft: '26.3', loader: 'vanilla', serverDir: path.join(dir, 'none'), address: null, outFile, staging: path.join(dir, 'staging') });
  assert.deepEqual(JSON.parse(new AdmZip(outFile).readAsText('modrinth.index.json')).dependencies, { minecraft: '26.3' });
});

test('resource packs are switched on above the ones a modpack uses', () => {
  const { turnOnPacks, setLine } = require('../src/engine/friend-pack');
  assert.equal(turnOnPacks('fov:0.5\nresourcePacks:["vanilla","file/Theirs.zip"]\nlang:de\n', ['Ours §6.zip']), 'fov:0.5\nresourcePacks:["vanilla","file/Theirs.zip","file/Ours §6.zip"]\nlang:de\n');
  assert.equal(turnOnPacks(undefined, ['A.zip']), 'resourcePacks:["vanilla","file/A.zip"]\n');
  assert.equal(setLine('a=1\n', 'b', '=', 'x'), 'a=1\nb=x\n');
});

/** A server that knows game rules by the names of one Minecraft version. */
function ruleServer(rules, props = {}) {
  const dir = tmp();
  const m = {
    config: { installed: true }, props, running: true, asked: [],
    readConfig: () => m.config, updateConfig: async (id, patch) => Object.assign(m.config, patch), readProperties: () => m.props, serverDir: () => dir,
    writeProperties: async (id, patch) => Object.assign(m.props, patch), audit: async () => {}, isRunning: () => m.running, players: () => [],
    rcon: async (id, command) => {
      m.asked.push(command);
      const [, name, value] = command.match(/^gamerule (\S+)(?: (\S+))?$/) || [];
      if (!name) return '';
      if (!(name in rules)) return `Incorrect argument for command\n...gamerule ${name}<--[HERE]`;
      if (value !== undefined) rules[name] = value;
      return `Gamerule ${name} is ${value === undefined ? 'currently' : 'now'} set to: ${rules[name]}`;
    },
  };
  return m;
}

test('the rules work with the new names, the old names and the old settings file', async () => {
  const { Controls } = require('../src/engine/controls');
  const value = (read, key) => (read.rules.find((r) => r.key === key) || {}).value;
  const now = { keep_inventory: 'false', fire_spread_radius_around_player: '128', raids: 'true', pvp: 'true', players_sleeping_percentage: '100' };
  const modern = new Controls(ruleServer(now));
  let read = await modern.set('s', { rules: { keepItems: true, fire: false, pvp: false, oneSleeper: true } });
  assert.deepEqual(now, { keep_inventory: 'true', fire_spread_radius_around_player: '0', raids: 'true', pvp: 'false', players_sleeping_percentage: '1' });
  assert.deepEqual(['keepItems', 'fire', 'pvp', 'oneSleeper', 'raids'].map((k) => value(read, k)), [true, false, false, true, true]);
  assert.equal(value(read, 'locator'), undefined); // this version does not have it
  const old = { keepInventory: 'false', doFireTick: 'true', disableRaids: 'false' };
  const server = ruleServer(old, { pvp: 'true' });
  read = await new Controls(server).set('s', { rules: { keepItems: true, fire: false, raids: false, pvp: false } });
  assert.deepEqual(old, { keepInventory: 'true', doFireTick: 'false', disableRaids: 'true' });
  assert.equal(server.props.pvp, 'false');
  assert.deepEqual(['keepItems', 'fire', 'raids', 'pvp'].map((k) => value(read, k)), [true, false, false, false]);
});

test('rules changed while the server is off are set when it starts', async () => {
  const { Controls } = require('../src/engine/controls');
  const rules = { keep_inventory: 'false', mob_griefing: 'true' };
  const server = ruleServer(rules);
  server.running = false;
  const controls = new Controls(server);
  const read = await controls.preset('s', 'relaxed');
  assert.equal(read.rules.find((r) => r.key === 'griefing').value, false);
  assert.equal(server.props.difficulty, 'easy');
  assert.deepEqual(server.asked, []);
  server.running = true;
  await controls.started('s');
  assert.deepEqual(rules, { keep_inventory: 'true', mob_griefing: 'false' });
  assert.deepEqual(server.config.controls.pending, {});
  await assert.rejects(controls.set('s', { settings: { 'view-distance': '99' } }), /not possible/);
  await assert.rejects(controls.action('s', 'gather', { player: 'x; op me' }), /Pick a player/);
  await assert.rejects(controls.action('s', 'constructor'), /Unknown action/);
});

test('Zomboid: libraries in "common", add-ons, multiplayer versions and maps are all understood', () => {
  const zcfg = require('../src/games/zomboid/config');
  const zmods = require('../src/games/zomboid/mods');
  const root = tmp();
  const put = (file, text) => { const f = path.join(root, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  put('100/mods/Rooms/common/mod.info', 'name=Rooms\nid=rooms\nrequire=\\lib\n');
  put('100/mods/Rooms/common/media/maps/rooms/map.info', 'title=Rooms');
  put('100/mods/Rooms/42/media/maps/more rooms/map.info', 'title=More');
  put('200/mods/Library/common/mod.info', 'name=Library\nid=lib\n');
  put('300/mods/A picture pack/42/mod.info', 'name=Pictures\nid=pics\nrequire=\\better\n');
  put('300/mods/Better/42/mod.info', 'name=Better\nid=better\n');
  put('400/mods/Mark alone/42/mod.info', 'name=Auto Mark\nid=mark\n');
  put('400/mods/Mark together/42/mod.info', 'name=Auto Mark together\nid=markmp\n');
  put('500/mods/A Lamp/42/mod.info', 'name=Lamp\nid=lamp\n');
  const shop = zcfg.scanWorkshop([root]);
  const main = (id, wanted) => zmods.mainMod(shop.find((w) => w.workshopId === id), wanted).id;
  assert.deepEqual(['100', '200', '300', '400', '500'].map((id) => main(id)), ['rooms', 'lib', 'better', 'markmp', 'lamp']);
  assert.equal(main('300', 'pics'), 'pics'); // what somebody asked for by name wins
  assert.equal(zmods.mainMod({ mods: [{ id: 'a', name: 'Maps [Icons]' }, { id: 'b', name: 'Maps' }] }, null, 'MAPS!').id, 'b'); // the item's own name
  const ini = path.join(root, 'server.ini');
  fs.writeFileSync(ini, 'Mods=\nWorkshopItems=\nMap=Muldraugh, KY\n');
  zmods.setModEnabled(ini, 'rooms', true, shop);
  let now = zcfg.readIni(ini);
  assert.equal(now.Mods.replace(/\\/g, ''), 'lib;rooms');
  assert.deepEqual(now.Map.split(';').sort(), ['Muldraugh, KY', 'more rooms', 'rooms']);
  assert.ok(now.Map.endsWith(';Muldraugh, KY')); // the game's own world comes last
  zmods.setModEnabled(ini, 'rooms', false, shop);
  now = zcfg.readIni(ini);
  assert.equal(now.Map, 'Muldraugh, KY');
});
