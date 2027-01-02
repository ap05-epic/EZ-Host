// The one file friends open to play on a Minecraft server: the server's mods,
// the extras its host picked (looks, minimap, resource packs) and the server
// itself, already in their list. It is a normal .mrpack, which the Modrinth App
// and Prism Launcher open with a double-click.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');
const modrinth = require('./modrinth');
const clientPack = require('./client-pack');
const { readIndex, describeDependencies } = require('./mrpack');
const { listMods } = require('./mods');
const { newestLoader } = require('./loaders');
const { mapLimit } = require('./http');
const { writeNbt, T } = require('./nbt');
const { SERVER_MODS } = require('./minecraft-picks');

const LOADER_KEY = { fabric: 'fabric-loader', quilt: 'quilt-loader', forge: 'forge', neoforge: 'neoforge' };
const FOLDER = { mod: 'mods', pack: 'resourcepacks', shader: 'shaderpacks' };

// Only the player's own game changes, so these work on every server. "start" ones
// are on for servers that do not come from a modpack, which has its own set.
const EXTRAS = [
  { id: 'smooth', title: 'Smoother game', group: 'Comfort', start: true, mods: ['sodium', 'lithium', 'entityculling', 'immediatelyfast', 'ferrite-core', 'dynamic-fps'], why: 'Many more frames per second, also on older PCs. The game looks the same.' },
  { id: 'map', title: 'Minimap and world map', group: 'Comfort', start: true, mods: ['xaeros-minimap', 'xaeros-world-map'], why: 'A small map in the corner, and a big one of everywhere you have been.' },
  { id: 'info', title: 'Food and block info', group: 'Comfort', start: true, mods: ['appleskin', 'jade'], why: 'Shows how filling food is, and the name of what you are looking at.' },
  { id: 'zoom', title: 'Zoom', group: 'Comfort', start: true, mods: ['zoomify'], why: 'Hold C to look far into the distance.' },
  { id: 'bags', title: 'Quicker inventory', group: 'Comfort', mods: ['mouse-tweaks', 'shulkerboxtooltip'], why: 'Move items by dragging, and see what is inside a shulker box.' },
  { id: 'shader', title: 'Beautiful light and water', group: 'Looks', mods: ['sodium', 'iris'], shaders: ['complementary-reimagined'], why: 'Soft shadows, waving plants and clear water. Needs a gaming PC. K turns it off and on.' },
  { id: 'animals', title: 'Moving animals and monsters', group: 'Looks', mods: ['entity-model-features', 'entitytexturefeatures'], packs: ['fresh-animations'], why: 'They walk, look and breathe like in the trailers.' },
  { id: 'people', title: 'Livelier players', group: 'Looks', mods: ['not-enough-animations', '3dskinlayers'], why: 'You see each other eat, climb and read maps, with real 3D skins.' },
  { id: 'leaves', title: 'Fuller trees and grass', group: 'Looks', packs: ['better-leaves', 'fast-better-grass'], why: 'Bushy leaves, and grass that covers the whole block.' },
  { id: 'faithful', title: 'Sharper blocks', group: 'Looks', packs: ['faithful-32x'], why: 'The look you know, with twice the detail.' },
  { id: 'light', title: 'Torches light up in your hand', group: 'Looks', mods: ['lambdynamiclights'], why: 'Carry a torch and see the cave around you.' },
  { id: 'ores', title: 'Glowing ores', group: 'Looks', packs: ['new-glowing-ores'], why: 'Ores get a bright edge, so you miss fewer of them.' },
  { id: 'fire', title: 'Lower fire', group: 'Looks', packs: ['low-on-fire'], why: 'When you burn, flames no longer cover half the screen.' },
  { id: 'dark', title: 'Dark menus', group: 'Looks', packs: ['default-dark-mode'], why: 'Inventory and menus in dark grey instead of bright.' },
  { id: 'sound', title: 'Sound that fits the place', group: 'Looks', mods: ['sound-physics-remastered', 'ambientsounds'], why: 'Echoes in caves, wind on mountains, birds in forests.' },
];

const filesOf = (x) => [...(x.mods || []).map((slug) => ({ kind: 'mod', slug })), ...(x.packs || []).map((slug) => ({ kind: 'pack', slug })), ...(x.shaders || []).map((slug) => ({ kind: 'shader', slug }))];

// What Modrinth answered, for six hours: the screen asks for some thirty projects at once.
const answers = new Map();
const MAX_AGE = 6 * 3600 * 1000;

/** The newest version of a mod, resource pack or shader for this Minecraft, or null. */
function findFile(kind, slug, loader, minecraft) {
  const key = [kind, slug, loader, minecraft].join('|');
  const known = answers.get(key);
  if (known && Date.now() - known.at < MAX_AGE) return known.answer;
  const loaders = kind === 'pack' ? ['minecraft'] : kind === 'shader' ? ['iris'] : loader === 'quilt' ? ['quilt', 'fabric'] : [loader];
  const answer = modrinth.getCompatibleVersion(slug, loaders, minecraft);
  answers.set(key, { at: Date.now(), answer });
  answer.catch(() => answers.delete(key));
  return answer;
}

/** The extras that exist for this loader and Minecraft version. */
async function availableExtras(loader, minecraft) {
  const ok = await mapLimit(EXTRAS, 8, async (x) => (await Promise.all(filesOf(x).map((f) => findFile(f.kind, f.slug, loader, minecraft)))).every(Boolean));
  return EXTRAS.filter((x, i) => ok[i]);
}

const entryFor = (kind, { file }) => ({
  path: `${FOLDER[kind]}/${path.basename(file.filename)}`,
  hashes: { sha1: file.hashes.sha1, sha512: file.hashes.sha512 },
  env: { client: 'required', server: 'unsupported' },
  downloads: [file.url],
  fileSize: file.size,
});

/** Modrinth's project id out of a download address, or null. */
const projectOf = (url) => (String(url).match(/^https:\/\/cdn\.modrinth\.com\/data\/([A-Za-z0-9]+)\//) || [])[1] || null;

/**
 * Mods the host added to the server that friends need in their game too. Mods that
 * do their work on the server alone are left out. `known` has the sha1 of the jars
 * the modpack brings anyway. Returns { entries, jars, needed }: entries come from
 * Modrinth, jars are files only this server has.
 */
async function addedMods(serverDir, known = new Set()) {
  const mods = listMods(serverDir).filter((m) => m.enabled && !known.has(m.sha1) && m.environment !== 'server');
  if (!mods.length) return { entries: [], jars: [], needed: false };
  const found = await modrinth.versionsForHashes(mods.map((m) => m.sha1));
  const projects = new Map((found.size ? await modrinth.getProjects([...new Set([...found.values()].map((v) => v.projectId))]) : []).map((p) => [p.id, p]));
  const serverOnly = new Set([...SERVER_MODS.map((m) => m.slug), 'chunky']);
  const out = { entries: [], jars: [], needed: false };
  for (const mod of mods) {
    const version = found.get(mod.sha1);
    const project = version && projects.get(version.projectId);
    if (!version) {
      out.jars.push(path.join(serverDir, 'mods', mod.fileName));
      out.needed = true;
    } else if (!project || (project.clientSide !== 'unsupported' && !serverOnly.has(project.slug))) {
      out.entries.push(entryFor('mod', version));
      if (!project || project.clientSide === 'required') out.needed = true;
    }
  }
  return out;
}

/** Minecraft's own list of servers, with this one in it. Its resource pack is accepted in advance. */
function serverList({ name, address, icon }) {
  const server = { name: { type: T.STRING, value: name }, ip: { type: T.STRING, value: address }, acceptTextures: { type: T.BYTE, value: 1 } };
  if (icon) server.icon = { type: T.STRING, value: icon.toString('base64') };
  return writeNbt({ type: T.COMPOUND, name: '', value: { servers: { type: T.LIST, value: { itemType: T.COMPOUND, items: [server] } } } });
}

/** Set `key` in a settings file where `separator` is ":" (options.txt) or "=". */
function setLine(text, key, separator, value) {
  const lines = String(text || '').split(/\r?\n/).filter(Boolean);
  const at = lines.findIndex((l) => l.startsWith(`${key}${separator}`));
  if (at >= 0) lines[at] = `${key}${separator}${value}`;
  else lines.push(`${key}${separator}${value}`);
  return `${lines.join('\n')}\n`;
}

/** Turn resource packs on, above the ones a modpack already turns on. */
function turnOnPacks(options, fileNames) {
  const line = String(options || '').split(/\r?\n/).find((l) => l.startsWith('resourcePacks:'));
  let on = ['vanilla'];
  try {
    if (line) on = JSON.parse(line.slice('resourcePacks:'.length));
  } catch {
    // An unreadable line is replaced.
  }
  const ours = fileNames.map((f) => `file/${f}`);
  return setLine(options, 'resourcePacks', ':', JSON.stringify([...on.filter((x) => !ours.includes(x)), ...ours]));
}

/**
 * Write the file. `base` is the server's modpack (.mrpack) if it has one, `gameDir`
 * the launcher profile it was made from. `picks` are [{ kind, slug }].
 * Returns { outFile, sizeMb, minecraft, loader, loaderVersion, mods, packs, shaders, skipped }.
 */
async function buildFriendPack({ name, minecraft, loader, loaderVersion, serverDir, base, gameDir, picks = [], address, outFile, staging }) {
  const zip = new AdmZip();
  const overrides = new Map(); // path inside the game folder -> contents
  const files = new Map(); // path -> index entry
  const projects = new Set();
  const skipped = [];
  const add = (entry) => {
    if (!files.has(entry.path)) files.set(entry.path, entry);
    const project = projectOf(entry.downloads[0]);
    if (project) projects.add(project);
  };

  const known = new Set();
  if (base) {
    const from = new AdmZip(base);
    // Mods switched off on the server are off for friends too: the game compares the two lists.
    const off = new Set(listMods(serverDir).filter((m) => !m.enabled && m.environment !== 'client').map((m) => m.sha1));
    for (const f of readIndex(from).files || []) {
      known.add(f.hashes.sha1);
      if ((f.env && f.env.client === 'unsupported') || off.has(f.hashes.sha1)) continue;
      add(f);
    }
    for (const mod of clientPack.clientModsFromMrpack(base).mods) known.add(mod.sha1);
    // Client overrides win over shared ones, so they come second.
    for (const prefix of ['overrides/', 'client-overrides/']) {
      for (const e of from.getEntries()) {
        const at = e.entryName.replace(/\\/g, '/');
        if (!e.isDirectory && at.startsWith(prefix)) overrides.set(at.slice(prefix.length), e.getData());
      }
    }
  }
  if (gameDir) {
    await fsp.rm(staging, { recursive: true, force: true });
    await clientPack.addProfileFiles(gameDir, staging);
    for (const e of await fsp.readdir(staging, { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      const file = path.join(e.parentPath || e.path, e.name);
      overrides.set(path.relative(staging, file).split(path.sep).join('/'), await fsp.readFile(file));
    }
    await fsp.rm(staging, { recursive: true, force: true });
  }

  let needsLoader = Boolean(base || gameDir);
  if (!gameDir && loader && loader !== 'vanilla') {
    const added = await addedMods(serverDir, known);
    if (added.needed || needsLoader) {
      needsLoader = true;
      for (const entry of added.entries) {
        // A newer version of a mod the pack has: only one of them may be there.
        const project = projectOf(entry.downloads[0]);
        for (const [at, f] of files) if (project && projectOf(f.downloads[0]) === project) files.delete(at);
        add(entry);
      }
      for (const jar of added.jars) overrides.set(`mods/${path.basename(jar)}`, await fsp.readFile(jar));
    }
  }

  // Extras, with the mods they need themselves. What the pack has already stays as it is.
  let clientLoader = needsLoader ? loader : null;
  const wanted = [...new Map(picks.map((p) => [`${p.kind}/${p.slug}`, p])).values()];
  if (!clientLoader && wanted.some((p) => p.kind === 'mod')) {
    clientLoader = loader && loader !== 'vanilla' ? loader : 'fabric';
    if (clientLoader !== loader) loaderVersion = await newestLoader('fabric', minecraft);
  }
  const newPacks = [];
  const newShaders = [];
  for (let queue = wanted; queue.length;) {
    const found = await mapLimit(queue, 8, (p) => findFile(p.kind, p.slug, clientLoader || 'fabric', minecraft));
    const next = [];
    found.forEach((version, i) => {
      const { kind, slug } = queue[i];
      // A mod made for several loaders can name a need that only exists for another one.
      if (!version) { if (!queue[i].need) skipped.push(slug); return; }
      if (projects.has(version.projectId)) return;
      const entry = entryFor(kind, version);
      add(entry);
      projects.add(version.projectId);
      if (kind === 'pack') newPacks.push(path.basename(entry.path));
      if (kind === 'shader') newShaders.push(path.basename(entry.path));
      if (kind === 'mod') for (const id of version.requiredProjects) if (!projects.has(id)) next.push({ kind: 'mod', slug: id, need: true });
    });
    queue = [...new Map(next.map((p) => [p.slug, p])).values()];
  }

  if (newPacks.length) {
    // Packs with a default-settings mod keep their settings in its folder; an options.txt would undo those.
    const at = ['options.txt', 'config/yosbr/options.txt', 'config/defaultoptions/options.txt'].find((f) => overrides.has(f)) || 'options.txt';
    overrides.set(at, Buffer.from(turnOnPacks(overrides.get(at), newPacks)));
  }
  if (newShaders.length) {
    const at = 'config/iris.properties';
    overrides.set(at, Buffer.from(setLine(setLine(overrides.get(at), 'shaderPack', '=', newShaders[0]), 'enableShaders', '=', 'true')));
  }
  const iconFile = path.join(serverDir, 'server-icon.png');
  const icon = fs.existsSync(iconFile) ? await fsp.readFile(iconFile) : null;
  if (address) overrides.set('servers.dat', serverList({ name, address, icon }));
  if (icon) overrides.set('icon.png', icon);

  const dependencies = { minecraft };
  if (clientLoader) dependencies[LOADER_KEY[clientLoader]] = loaderVersion;
  const index = {
    formatVersion: 1, game: 'minecraft', name, summary: `For playing on the server "${name}". Made with EZ Host.`,
    versionId: new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '.'),
    files: [...files.values()], dependencies,
  };
  zip.addFile('modrinth.index.json', Buffer.from(JSON.stringify(index, null, 2)));
  for (const [at, data] of overrides) zip.addFile(`overrides/${at}`, data);
  await fsp.mkdir(path.dirname(outFile), { recursive: true });
  const data = zip.toBuffer();
  await fsp.writeFile(outFile, data);
  const count = (folder, ending) => [...files.keys(), ...overrides.keys()].filter((f) => f.startsWith(`${folder}/`) && ending.test(f) && !f.slice(folder.length + 1).includes('/')).length;
  return {
    outFile, sizeMb: Math.round(data.length / 1048576), ...describeDependencies(dependencies), skipped,
    mods: count('mods', /\.jar$/i), packs: count('resourcepacks', /\.zip$/i), shaders: count('shaderpacks', /\.zip$/i),
  };
}

module.exports = { EXTRAS, filesOf, findFile, availableExtras, addedMods, serverList, turnOnPacks, setLine, buildFriendPack };
