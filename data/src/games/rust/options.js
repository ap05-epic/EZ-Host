// Everything about a Rust server's rules that the app can change:
//   GROUPS   the settings worth knowing, in plain words
//   RATES    what the app's own plugin changes (gathering, crafting speed, ...)
//   EVENTS   how often things happen by themselves
//   PRESETS  complete sets of rules to start from
// Every other setting of the game can be found too: the server lists them itself.
const fs = require('fs');
const path = require('path');
const { request } = require('../../engine/http');
const cfg = require('./config');

const on = (key, name, help, def, extra) => ({ key, name, help, type: 'switch', def, ...extra });
const num = (key, name, help, def, min, max, step, extra) => ({ key, name, help, type: 'number', def, min, max, step, ...extra });

const GROUPS = [
  { id: 'fighting', name: 'Fighting', options: [
    on('server.pve', 'Players cannot hurt each other', 'Animals, scientists and falls still can.', false),
    num('server.bulletdamage', 'Bullet damage', 'For every gun, against everything.', 1, 0, 10, 0.1, { unit: '×' }),
    num('server.pvebulletdamagemultiplier', 'Bullet damage to animals and scientists', 'On top of the setting above.', 1, 0, 10, 0.1, { unit: '×' }),
    num('server.pvp_ttk_global', 'How long players survive each other', '2 means fights between players last twice as long.', 1, 0.1, 10, 0.1, { unit: '×' }),
    num('server.meleedamage', 'Melee damage', 'Spears, swords and tools used as weapons.', 1, 0, 10, 0.1, { unit: '×' }),
    num('server.arrowdamage', 'Bow and crossbow damage', '', 1, 0, 10, 0.1, { unit: '×' }),
    on('server.woundingenabled', 'Knocked down before dying', 'Friends can pick someone up instead of losing them at once.', true),
    num('server.woundedrecoverchance', 'Chance to get up alone', '1 means always.', 0.2, 0, 1, 0.05),
  ] },
  { id: 'survival', name: 'Survival', options: [
    num('server.metabolismtick', 'Hunger and thirst', '0.5 is half as hungry; 0 turns it off.', 1, 0, 5, 0.1, { unit: '×' }),
    on('server.radiation', 'Radiation at landmarks', '', true),
    on('server.foodspoiling', 'Food goes bad', '', true),
    on('player.dropbackpackondeath', 'Drop your backpack when you die', '', true),
    num('server.corpsedespawn', 'Bodies stay for', 'How long you have to get your things back.', 300, 30, 86400, 60, { unit: 'seconds' }),
    num('server.itemdespawn', 'Dropped items stay for', '', 300, 30, 86400, 60, { unit: 'seconds' }),
    num('server.idlekick', 'Remove players who do nothing after', '0 never removes anyone.', 30, 0, 1440, 5, { unit: 'minutes' }),
    num('server.max_sleeping_bags', 'Sleeping bags per player', '', 15, 1, 200, 1),
    num('server.defaultblueprintresearchcost', 'Scrap to research the first blueprints', '', 10, 0, 1000, 5),
  ] },
  { id: 'building', name: 'Building and decay', options: [
    num('decay.scale', 'Decay speed', '0 means buildings never rot away.', 1, 0, 10, 0.1, { unit: '×' }),
    on('decay.upkeep', 'Bases cost upkeep', 'The tool cupboard needs materials to stop decay.', true),
    num('decay.upkeep_period_minutes', 'Upkeep materials last', 'A higher number makes keeping a base cheaper. Normal is 1440 (one day).', 1440, 60, 43200, 60, { unit: 'minutes' }),
    num('decay.build_twig_cost_multiplier', 'Cost to place a block', '', 1, 0, 10, 0.1, { unit: '×' }),
    num('decay.upgrade_wood_cost_multiplier', 'Cost to upgrade to wood', '', 1, 0, 10, 0.1, { unit: '×' }),
    num('decay.upgrade_stone_cost_multiplier', 'Cost to upgrade to stone', '', 1, 0, 10, 0.1, { unit: '×' }),
    num('decay.upgrade_metal_cost_multiplier', 'Cost to upgrade to metal', '', 1, 0, 10, 0.1, { unit: '×' }),
    num('decay.upgrade_hqm_cost_multiplier', 'Cost to upgrade to armoured', '', 1, 0, 10, 0.1, { unit: '×' }),
    on('server.stability', 'Buildings need support', 'Off lets you build things that float.', true),
    on('decay.upkeep_group_scaling', 'Bigger teams pay more upkeep', '', true),
    num('server.max_tool_cupboards', 'Tool cupboards per player', '0 is no limit.', 0, 0, 1000, 1),
  ] },
  { id: 'map', name: 'Map and vehicles', options: [
    on('server.mapenabled', 'Players have a map (G key)', '', true),
    on('server.hideplayeronmap', 'Hide your own position on the map', 'For a harder game.', false),
    on('server.fogofwar', 'Map starts dark', 'You uncover it by walking around.', false),
    on('server.compassenabled', 'Compass at the top of the screen', '', true),
    num('spawn.max_density', 'How full the island is', 'Roadside loot, ore, animals, plants and trees. More also uses more memory.', 1, 0.5, 2, 0.1, { unit: '×' }),
    num('spawn.max_rate', 'How fast they come back', 'After someone took them.', 1, 0.1, 5, 0.1, { unit: '×' }),
    num('minicopter.population', 'Minicopters lying around', 'Per square kilometre. The normal game has none; you buy them at Bandit Camp.', 0, 0, 20, 0.5),
    num('hotairballoon.population', 'Hot air balloons', 'Per square kilometre.', 1, 0, 20, 0.5),
    num('modularcar.population', 'Cars along the roads', 'They need parts and fuel before they drive.', 3, 0, 20, 1),
    num('motorrowboat.population', 'Boats on the beach', '', 1, 0, 20, 0.5),
    on('server.events', 'Airdrops, helicopter, cargo ship and other events', 'Off stops all of them, whatever is chosen above.', true),
    on('vehicle.trainskeeprunning', 'Trains keep going without a driver', '', false),
    on('bradley.enabled', 'Bradley tank at the Launch Site', '', true),
    num('bradley.respawndelayminutes', 'Bradley comes back after', '', 60, 1, 1440, 5, { unit: 'minutes' }),
  ] },
  { id: 'creatures', name: 'Animals and scientists', options: [
    num('ai.npchealthmultiplier', 'Scientist health', 'Lower is easier.', 1, 0.1, 10, 0.1, { unit: '×' }),
    on('ai.npc_enable', 'Scientists', 'Off removes them from the landmarks.', true, { restart: true }),
    num('bear.population', 'Bears', 'Per square kilometre.', 2, 0, 50, 1),
    num('boar.population', 'Boars', 'Per square kilometre.', 5, 0, 50, 1),
    num('stag.population', 'Deer', 'Per square kilometre.', 3, 0, 50, 1),
    num('chicken.population', 'Chickens', 'Per square kilometre.', 3, 0, 50, 1),
    num('halloween.scarecrowpopulation', 'Scarecrows', 'Zombie-like enemies, per square kilometre. Normally only at Halloween.', 0, 0, 50, 1),
    num('halloween.murdererpopulation', 'Murderers', 'Per square kilometre. Normally only at Halloween.', 0, 0, 50, 1),
    num('heli.bulletdamagescale', 'Attack helicopter damage', '', 1, 0, 10, 0.1, { unit: '×' }),
    num('heli.lifetimeminutes', 'Attack helicopter stays for', '', 30, 1, 240, 5, { unit: 'minutes' }),
  ] },
  { id: 'farming', name: 'Farming and factories', options: [
    num('server.planttickscale', 'Plant growth', '', 1, 0.1, 50, 0.5, { unit: '×' }),
    num('server.composterupdateinterval', 'Composter works every', '', 300, 5, 3600, 5, { unit: 'seconds' }),
    num('server.conveyormovefrequency', 'Conveyors move items every', '', 5, 1, 60, 1, { unit: 'seconds' }),
    num('server.industrialcrafterfrequency', 'Industrial crafters work every', '', 5, 1, 60, 1, { unit: 'seconds' }),
  ] },
  { id: 'weather', name: 'Weather', options: [
    num('weather.clear_chance', 'Chance of clear weather', 'Compared with the others below.', 0.9, 0, 1, 0.05),
    num('weather.rain_chance', 'Chance of rain', '', 0.08, 0, 1, 0.05),
    num('weather.storm_chance', 'Chance of storms', '', 0.02, 0, 1, 0.05),
    num('weather.fog_chance', 'Chance of fog', '', 0.03, 0, 1, 0.05),
    num('weather.overcast_chance', 'Chance of clouds', '', 0.03, 0, 1, 0.05),
  ] },
  { id: 'chat', name: 'Chat and server', options: [
    on('chat.globalchat', 'Everyone can read the chat', '', true),
    on('chat.localchat', 'Nearby chat', 'A second channel that only people close by can read.', false),
    num('server.saveinterval', 'Save the world every', '', 600, 60, 3600, 60, { unit: 'seconds' }),
    { key: 'server.era', name: 'Era', help: 'Limits everyone to older equipment.', type: 'choice', def: 'None', choices: [['None', 'Everything'], ['Primitive', 'Primitive (bows and spears)'], ['Medieval', 'Medieval'], ['Frontier', 'Frontier'], ['Rust', 'Rust']], restart: true },
    num('fps.limit', 'Highest server speed', 'Lower uses less of your processor. 60 is plenty for a few friends.', 240, 20, 240, 10, { unit: 'fps' }),
  ] },
];

// Set in another place in the app, or only useful to break a server.
const MANAGED = /^(rcon\.|app\.|console\.|server\.(identity|port|queryport|ip|worldsize|seed|salt|level|levelurl|maxplayers|filefolderoverride|hostname|description|headerimage|logoimage|gamemode|server_id|official|encryption|anticheattoken|randomize_seed)$|world\.config|antihack\.objectplacement$)/;

const RATES = [
  { key: 'gather', name: 'Gathering', help: 'Trees, stone, metal and sulfur nodes, animals.', max: 100 },
  { key: 'pickup', name: 'Picking up from the ground', help: 'Hemp, mushrooms, small stones and wood.', max: 100 },
  { key: 'quarry', name: 'Quarries and the excavator', help: '', max: 100 },
  { key: 'loot', name: 'Loot in barrels and crates', help: 'More scrap, parts and materials. Weapons stay single.', max: 50 },
  { key: 'craftSpeed', name: 'Crafting speed', help: '', max: 1000 },
  { key: 'smeltSpeed', name: 'Furnace speed', help: 'Furnaces, refineries and campfires.', max: 100 },
  { key: 'scientists', name: 'Scientists', help: 'At landmarks, oil rigs, in tunnels, on the cargo ship and at junk piles. Safe zone guards stay as they are.', max: 5 },
  { key: 'stackSize', name: 'Stack size', help: 'How much fits in one slot. Weapons and armour stay single.', max: 1000 },
];

const NORMAL_RATES = { gather: 1, pickup: 1, quarry: 1, loot: 1, craftSpeed: 1, smeltSpeed: 1, scientists: 1, stackSize: 1, dayMinutes: 0, nightMinutes: 0 };

// Times are hours in the game, as the game itself counts them.
const EVENTS = [
  { id: 'airdrop', name: 'Airdrops', min: 9, max: 18 },
  { id: 'cargo', name: 'Cargo ship', min: 45, max: 78 },
  { id: 'patrol_heli', name: 'Attack helicopter', min: 36, max: 54 },
  { id: 'chinook', name: 'Chinook with a locked crate', min: 27, max: 54 },
  { id: 'bradley_road', name: 'Bradley on the roads', min: 7.5, max: 18 },
  { id: 'travelling_vendor', name: 'Travelling vendor', min: 45, max: 78 },
  { id: 'roaming_boats', name: 'Patrol boats', min: 90, max: 144 },
  { id: 'f15', name: 'Jet flyover', min: 15, max: 30 },
];
const OFTEN = { never: 0, rare: 2, normal: 1, often: 0.5, 'very-often': 0.25 };

const SCENES = [['Clear', 'Clear sky'], ['Dust', 'Dust'], ['Fog', 'Fog'], ['Overcast', 'Clouds'], ['RainMild', 'Light rain'], ['RainHeavy', 'Heavy rain'], ['Storm', 'Storm']];

const PRESETS = [
  { id: 'duo', name: 'Two friends', tag: 'Recommended', about: 'Everything Rust has, made busy enough for two. Twice the scientists, half as much again of loot, ore and animals, more events and vehicles. Gather 3 times as much, craft faster, short nights and slow decay.',
    rates: { gather: 3, pickup: 3, quarry: 2, loot: 2, craftSpeed: 3, smeltSpeed: 3, stackSize: 3, scientists: 2, dayMinutes: 50, nightMinutes: 8 },
    cfg: { 'decay.scale': 0.25, 'decay.upkeep_period_minutes': 4320, 'server.corpsedespawn': 1200, 'server.idlekick': 0, 'spawn.max_density': 1.5, 'spawn.max_rate': 2, 'minicopter.population': 1, 'modularcar.population': 5, 'motorrowboat.population': 2, 'bradley.respawndelayminutes': 30 }, events: 'often' },
  { id: 'coop', name: 'Together against the island', about: 'You cannot hurt each other. More scientists and animals to fight, more events, nothing rots away while you are offline.',
    rates: { gather: 3, pickup: 3, quarry: 2, loot: 2, craftSpeed: 3, smeltSpeed: 3, stackSize: 3, scientists: 2, dayMinutes: 50, nightMinutes: 10 },
    cfg: { 'server.pve': true, 'spawn.max_density': 1.5, 'spawn.max_rate': 2, 'decay.scale': 0, 'decay.upkeep': false, 'server.corpsedespawn': 1800, 'server.idlekick': 0, 'bear.population': 3, 'halloween.scarecrowpopulation': 3, 'player.dropbackpackondeath': false }, events: 'often' },
  { id: 'fast', name: 'One evening', about: 'From spear to rockets in one night. 10 times everything, almost instant crafting.',
    rates: { gather: 10, pickup: 10, quarry: 5, loot: 4, craftSpeed: 20, smeltSpeed: 10, stackSize: 10, dayMinutes: 50, nightMinutes: 5 },
    cfg: { 'decay.scale': 0.5, 'server.corpsedespawn': 1200, 'server.idlekick': 0, 'minicopter.population': 2 }, events: 'very-often' },
  { id: 'builder', name: 'Just building', about: 'Build in peace. No fighting, no decay, no helicopter, building costs next to nothing.',
    rates: { gather: 20, pickup: 20, quarry: 10, loot: 4, craftSpeed: 100, smeltSpeed: 20, stackSize: 10, dayMinutes: 50, nightMinutes: 3 },
    cfg: { 'server.pve': true, 'decay.scale': 0, 'decay.upkeep': false, 'server.radiation': false, 'server.idlekick': 0, 'server.metabolismtick': 0.25, 'decay.build_twig_cost_multiplier': 0.1, 'decay.upgrade_wood_cost_multiplier': 0.1, 'decay.upgrade_stone_cost_multiplier': 0.1, 'decay.upgrade_metal_cost_multiplier': 0.1, 'decay.upgrade_hqm_cost_multiplier': 0.1, 'minicopter.population': 2 }, events: 'never' },
  { id: 'normal', name: 'Normal Rust', about: 'Exactly like the official servers. Made for big groups, so slow going for two.', rates: {}, cfg: {}, events: 'normal' },
];
// Applying a preset puts back what another preset changed, and leaves everything else alone.
const PRESET_KEYS = [...new Set(PRESETS.flatMap((p) => Object.keys(p.cfg)))];

const known = new Map(GROUPS.flatMap((g) => g.options.map((o) => [o.key, { ...o, group: g.id }])));

/** The value as Rust writes it, checked against what the setting allows. */
function clean(key, value) {
  const option = known.get(key);
  if (!option) return cfg.plain(value, 500);
  if (option.type === 'switch') return String(value === true || /^(true|1)$/i.test(String(value)));
  if (option.type === 'choice') {
    const found = option.choices.find(([v]) => v.toLowerCase() === String(value).toLowerCase());
    if (!found) throw new Error(`Pick one of the choices for "${option.name}"`);
    return found[0];
  }
  const n = Number(value);
  if (!Number.isFinite(n) || String(value).trim() === '') throw new Error(`"${option.name}" needs a number`);
  return String(Math.max(option.min, Math.min(option.max, n)));
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase() || (a !== '' && b !== '' && Number(a) === Number(b));

/** Variables from Rust's own "find ." list: [{ key, help, value }]. */
function parseFind(text) {
  const out = [];
  let variables = true;
  for (const line of String(text).split(/\r?\n/)) {
    if (/^Commands:/.test(line)) variables = false;
    if (/^Variables:/.test(line)) variables = true;
    const m = variables && line.match(/^ ([a-z0-9_]+\.[a-z0-9_]+)\s+(.*)$/i);
    if (!m) continue;
    // The value is the last thing in brackets. It can hold brackets of its own.
    const rest = m[2].trimEnd();
    if (!rest.endsWith(')')) continue;
    let depth = 0;
    let at = rest.length - 1;
    for (; at >= 0; at -= 1) {
      if (rest[at] === ')') depth += 1;
      if (rest[at] === '(' && (depth -= 1) === 0) break;
    }
    if (at < 0) continue;
    out.push({ key: m[1].toLowerCase(), help: rest.slice(0, at).replace(/^\(Generated\)\s*/, '').trim(), value: rest.slice(at + 1, -1) });
  }
  return out;
}

const cleanRates = (values = {}, before = {}) => {
  const out = { ...NORMAL_RATES, ...before };
  for (const { key, max } of RATES) if (Number.isFinite(Number(values[key])) && values[key] !== '' && values[key] !== null && values[key] !== undefined) out[key] = Math.max(0.1, Math.min(max, Number(values[key])));
  for (const key of ['dayMinutes', 'nightMinutes']) if (values[key] !== undefined && Number.isFinite(Number(values[key]))) out[key] = Math.max(0, Math.min(1440, Number(values[key])));
  return out;
};

/** What the app's plugin reads from its settings file. */
function companionSettings(rust, message) {
  const r = { ...NORMAL_RATES, ...rust.rates };
  return {
    FriendsOnly: rust.friendsOnly !== false,
    Friends: (rust.friends || []).map((f) => f.steamId),
    TurnAwayMessage: message || 'This server is for friends only. Ask the host to add you.',
    Gather: r.gather, Pickup: r.pickup, Quarry: r.quarry, Loot: r.loot, CraftSpeed: r.craftSpeed, SmeltSpeed: r.smeltSpeed, Scientists: r.scientists, StackSize: r.stackSize,
    DayMinutes: r.dayMinutes, NightMinutes: r.nightMinutes,
  };
}

/** Console commands that set how often events happen. */
function eventCommands(events = {}) {
  return EVENTS.filter((e) => events[e.id]).flatMap((e) => {
    const factor = OFTEN[events[e.id]];
    if (factor === undefined) return [];
    if (!factor) return [`events.set_event_enabled ${e.id} false`];
    return [`events.set_event_enabled ${e.id} true`, `events.set_event_min_delay ${e.id} ${e.min * factor}`, `events.set_event_max_delay ${e.id} ${e.max * factor}`];
  });
}

// ---------- maps ----------

/** Size and seed from a RustMaps link such as rustmaps.com/map/4000_1337, or null. */
function readRustMapsLink(text) {
  const m = String(text || '').match(/rustmaps\.com\/map\/(\d{4})_(\d{1,10})\b/i);
  return m ? { worldSize: Number(m[1]), seed: Number(m[2]) } : null;
}

/** A link that Rust can download the map file from, from the one the host pasted. */
function directLink(text) {
  let url;
  try {
    url = new URL(String(text || '').trim());
  } catch {
    throw new Error('Paste the full link to the map file, starting with https://');
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('The link has to start with https:// so your friends can download the map too');
  if (/(^|\.)dropbox\.com$/i.test(url.hostname)) url.searchParams.set('dl', '1');
  if (/(^|\.)(drive|docs)\.google\.com$/i.test(url.hostname)) throw new Error('Google Drive shows a page instead of the file, so Rust cannot download from it. Put the map on Dropbox and paste that link.');
  if (/["\s]/.test(url.href)) throw new Error('That link has characters Rust cannot use');
  return url.href;
}

/** The name Rust gives a custom map's save, worked out the same way the game does. */
function customMapName(url) {
  let text = String(url).replace(/\+/g, ' ');
  try {
    text = decodeURIComponent(text);
  } catch {
    // Rust keeps it as it is, too
  }
  const file = text.slice(Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\')) + 1);
  return file.includes('.') ? file.slice(0, file.lastIndexOf('.')) : file;
}

/** Make sure a link really gives a map file, before a server start fails on it. */
async function checkMapLink(text) {
  const url = directLink(text);
  const name = customMapName(url);
  if (!name || /[<>:"|?*]/.test(name)) throw new Error('The link has to end in the name of the map file, such as MyIsland.map');
  let res;
  try {
    res = await request(url, { headers: { Range: 'bytes=0-1023' } });
  } catch (err) {
    throw new Error(`That link did not work: ${err.message}`);
  }
  const type = res.headers.get('content-type') || '';
  if (res.body) await res.body.cancel().catch(() => {});
  if (/text\/html/i.test(type)) throw new Error('That link opens a web page, not the map file. Use the direct download link.');
  const range = res.headers.get('content-range');
  const bytes = Number((range && range.split('/')[1]) || (res.status === 200 && res.headers.get('content-length')) || 0);
  return { url, name, sizeMb: bytes ? Math.round(bytes / 1024 / 102.4) / 10 : null };
}

class RustOptions {
  constructor(game) {
    this.game = game;
    this.m = game.m;
  }

  listFile() {
    return path.join(this.m.paths.root, 'games', 'rust-options.json');
  }

  /** Every setting this version of Rust has, with the normal value. Read from a running server and kept. */
  cached() {
    try {
      return JSON.parse(fs.readFileSync(this.listFile(), 'utf8'));
    } catch {
      return [];
    }
  }

  async refresh(id) {
    const changed = cfg.readServerCfg(this.game.serverCfg(id));
    const before = new Map(this.cached().map((o) => [o.key, o]));
    const list = parseFind(await this.m.rcon(id, 'find .')).filter((o) => !MANAGED.test(o.key));
    if (list.length < 100) return this.cached();
    // The server only tells the value it has now, so a changed one is not taken for the normal one.
    const out = list.map(({ key, help, value }) => ({ key, help, def: known.has(key) ? String(known.get(key).def) : changed[key] === undefined ? value : (before.get(key) || {}).def ?? null }));
    fs.writeFileSync(this.listFile(), JSON.stringify(out));
    return out;
  }

  async view(id) {
    const values = cfg.readServerCfg(this.game.serverCfg(id));
    const options = this.game.options(id);
    let all = this.cached();
    if (!all.length && this.m.isRunning(id)) all = await this.refresh(id).catch(() => []);
    const auto = cfg.readServerCfg(path.join(this.game.cfgDir(id), 'serverauto.cfg'));
    if (this.m.remote) delete auto['fps.limit']; // may be the slow pace of an empty server, see RustGame.pace
    const value = (key, def) => values[key] ?? auto[key] ?? def;
    return {
      pluginsOn: this.game.pluginsOn(id),
      groups: GROUPS.map((g) => ({ ...g, options: g.options.map((o) => ({ ...o, value: String(value(o.key, o.def)), changed: !same(value(o.key, o.def), o.def) })) })),
      rates: RATES.map((r) => ({ ...r, value: { ...NORMAL_RATES, ...options.rates }[r.key] })),
      day: { dayMinutes: (options.rates || {}).dayMinutes || 0, nightMinutes: (options.rates || {}).nightMinutes || 0 },
      events: EVENTS.map(({ id: event, name }) => ({ id: event, name, often: (options.events || {})[event] || 'normal' })),
      presets: PRESETS.map(({ id: preset, name, tag, about }) => ({ id: preset, name, tag, about, active: options.preset === preset })),
      all: all.map((o) => ({ ...o, value: value(o.key, o.def), changed: values[o.key] !== undefined && !same(values[o.key], o.def) })),
      extra: Object.keys(values).filter((k) => !known.has(k) && !MANAGED.test(k) && !all.some((o) => o.key === k)).map((key) => ({ key, help: '', def: null, value: values[key], changed: true })),
      scenes: SCENES,
    };
  }

  /** Change any settings: { key: value }, null puts the normal value back. */
  async save(id, values = {}) {
    if (this.game.running(id) && !this.m.isRunning(id)) throw new Error('Wait until the server has finished starting');
    const normal = new Map(this.cached().map((o) => [o.key, o.def]));
    const patch = {};
    for (const [raw, value] of Object.entries(values)) {
      const key = raw.toLowerCase();
      if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(key) || MANAGED.test(key)) throw new Error(`"${raw}" is changed somewhere else in the app`);
      const option = known.get(key);
      const wanted = value === null ? null : clean(key, value);
      patch[key] = wanted !== null && option && same(wanted, option.def) ? null : wanted;
    }
    const keys = Object.keys(patch);
    if (!keys.length) return { restart: false };
    cfg.writeServerCfg(this.game.serverCfg(id), patch);
    const back = (key) => (known.has(key) ? String(known.get(key).def) : normal.get(key));
    let restart = false;
    for (const key of keys) {
      const value = patch[key] ?? back(key);
      if (this.m.isRunning(id) && value !== null && value !== undefined) await this.m.rcon(id, `${key} ${cfg.setting(value)}`);
      if ((known.get(key) || {}).restart || (patch[key] === null && (value === null || value === undefined))) restart = true;
    }
    if (this.m.isRunning(id)) await this.m.rcon(id, 'server.writecfg').catch(() => {});
    // Rust also keeps its own copy of some settings; without this line there, the normal value counts again.
    else cfg.writeServerCfg(path.join(this.game.cfgDir(id), 'serverauto.cfg'), Object.fromEntries(keys.filter((k) => patch[k] === null).map((k) => [k, null])), { create: false });
    if (patch['fps.limit'] !== undefined) await this.game.pace(id);
    await this.game.setOptions(id, { preset: null });
    return { restart: restart && this.game.running(id) };
  }

  async saveRates(id, values) {
    const rates = cleanRates(values, this.game.options(id).rates);
    await this.game.setOptions(id, { rates, preset: null });
    await this.game.pushCompanion(id);
    return rates;
  }

  async saveEvents(id, values = {}) {
    const events = { ...this.game.options(id).events };
    for (const { id: event } of EVENTS) if (OFTEN[values[event]] !== undefined) events[event] = values[event];
    await this.game.setOptions(id, { events, preset: null });
    if (this.m.isRunning(id)) await this.applyEvents(id);
    return events;
  }

  async applyEvents(id) {
    for (const command of eventCommands(this.game.options(id).events)) await this.m.rcon(id, command);
  }

  async applyPreset(id, presetId) {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) throw new Error('Unknown preset');
    const result = await this.save(id, Object.fromEntries(PRESET_KEYS.map((key) => [key, preset.cfg[key] ?? null])));
    await this.saveRates(id, { ...NORMAL_RATES, ...preset.rates });
    await this.saveEvents(id, Object.fromEntries(EVENTS.map((e) => [e.id, preset.events])));
    await this.game.setOptions(id, { preset: presetId });
    await this.m.audit(id, 'Applied Rust rules', { preset: preset.name });
    return result;
  }
}

module.exports = { RustOptions, GROUPS, RATES, EVENTS, PRESETS, NORMAL_RATES, SCENES, OFTEN, clean, cleanRates, companionSettings, eventCommands, parseFind, readRustMapsLink, directLink, customMapName, checkMapLink };
