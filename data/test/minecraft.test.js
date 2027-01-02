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
