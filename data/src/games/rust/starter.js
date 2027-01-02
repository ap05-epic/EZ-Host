// Some recommended plugins do nothing until somebody fills them: Raidable Bases
// has no bases, Quests has no quests, Kits has no kits. This puts a first set
// in, sized for a small group. It only fills what is still empty, so what the
// host made is never touched.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { BASES, toCopyPaste } = require('./raid-bases');

const readJson = async (file) => JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));

async function writeJson(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(`${file}.tmp`, JSON.stringify(value, null, 2));
  await fsp.rename(`${file}.tmp`, file);
}

// ---------- Raidable Bases ----------

// How hard each size is: guards, their weapons, and how much there is to take.
const SIZES = {
  small: { title: 'small', guards: 1, fighters: 1, guns: ['pistol.semiauto', 'shotgun.pump'], turret: 'pistol.semiauto', items: 16, loot: 0.8 },
  medium: { title: 'medium', guards: 3, fighters: 1, guns: ['smg.2', 'smg.thompson', 'shotgun.pump'], turret: 'smg.2', items: 24, loot: 1.1 },
  large: { title: 'large', guards: 4, fighters: 2, guns: ['smg.thompson', 'rifle.semiauto', 'rifle.ak'], turret: 'rifle.semiauto', items: 34, loot: 1.5 },
};

// [item, least, most, chance]. The plugin's own list hands out assault rifles,
// explosives and thousands of sulfur in the first base, and then there is
// nothing left to play for.
const LOOT = [
  ['scrap', 60, 150, 1], ['metal.fragments', 400, 1200, 1], ['stones', 1000, 3000, 0.8], ['metal.refined', 10, 40, 0.6],
  ['sulfur', 300, 900, 0.7], ['gunpowder', 100, 400, 0.5], ['cloth', 50, 150, 0.5], ['leather', 30, 80, 0.4], ['lowgradefuel', 60, 150, 0.7],
  ['gears', 2, 5, 0.5], ['metalpipe', 2, 5, 0.5], ['metalspring', 1, 3, 0.4], ['roadsigns', 2, 4, 0.4], ['techparts', 1, 3, 0.25],
  ['semibody', 1, 1, 0.3], ['smgbody', 1, 1, 0.25], ['riflebody', 1, 1, 0.15],
  ['hatchet', 1, 1, 0.4], ['pickaxe', 1, 1, 0.4], ['chainsaw', 1, 1, 0.15], ['jackhammer', 1, 1, 0.15],
  ['pistol.semiauto', 1, 1, 0.35], ['shotgun.pump', 1, 1, 0.25], ['smg.2', 1, 1, 0.25], ['smg.thompson', 1, 1, 0.2], ['rifle.semiauto', 1, 1, 0.25],
  ['rifle.bolt', 1, 1, 0.07], ['rifle.ak', 1, 1, 0.05],
  ['ammo.pistol', 30, 90, 0.7], ['ammo.rifle', 20, 60, 0.5], ['ammo.shotgun', 8, 24, 0.5],
  ['syringe.medical', 3, 8, 0.6], ['largemedkit', 1, 3, 0.35],
  ['coffeecan.helmet', 1, 1, 0.3], ['roadsign.jacket', 1, 1, 0.25], ['roadsign.kilt', 1, 1, 0.25], ['hoodie', 1, 1, 0.3], ['pants', 1, 1, 0.3], ['shoes.boots', 1, 1, 0.3],
  ['metal.facemask', 1, 1, 0.08], ['metal.plate.torso', 1, 1, 0.08],
  ['explosive.satchel', 1, 3, 0.25], ['grenade.beancan', 2, 4, 0.3], ['explosive.timed', 1, 1, 0.06], ['supply.signal', 1, 1, 0.12],
];

/** The plugin's settings for one size of base, made from its own standard ones. */
function raidProfile(standard, size, files) {
  const s = SIZES[size];
  const p = structuredClone(standard);
  const how = Object.values(standard['Additional Bases'] || {})[0] || { 'CopyPaste Options': [{ Option: 'stability', Value: 'false' }, { Option: 'autoheight', Value: 'false' }, { Option: 'height', Value: '1.0' }] };
  p['Profile Enabled'] = true;
  p['Additional Bases'] = Object.fromEntries(files.map((file) => [file, structuredClone(how)]));
  p['Amount Of Items To Spawn'] = s.items;
  p['Minimum Amount Of Items To Spawn (0 = Use Max Value)'] = Math.round(s.items * 0.7);
  p['Loot Amount Multiplier'] = s.loot;
  // The ring of high walls keeps the players out as well, unless they bring ladders.
  if (p['Arena Walls']) p['Arena Walls'].Enabled = false;
  const npcs = p.NPCs || {};
  npcs['Amount Of Scientists To Spawn'] = npcs['Minimum Amount Of Scientists To Spawn'] = s.guards;
  npcs['Amount Of Murderers To Spawn'] = npcs['Minimum Amount Of Murderers To Spawn'] = s.fighters;
  if (npcs['Scientist (Items)']) npcs['Scientist (Items)'].Weapon = s.guns;
  if (p['Auto Turrets']) {
    p['Auto Turrets']['Random Weapons To Equip When Unequipped'] = [s.turret];
    p['Auto Turrets']['Start Health'] = 400;
  }
  return p;
}

async function raidableBases({ data, configs, worldSize }) {
  const home = path.join(data, 'RaidableBases');
  const standardFile = path.join(home, 'Profiles', 'RaidBases.json');
  const configFile = path.join(configs, 'RaidableBases.json');
  if (!fs.existsSync(standardFile) || !fs.existsSync(configFile)) return null; // the plugin has not run yet
  const pastes = path.join(data, 'copypaste');
  const profiles = (await fsp.readdir(path.join(home, 'Profiles'))).filter((f) => f.endsWith('.json') && !f.startsWith('_'));
  for (const file of profiles) {
    const p = await readJson(path.join(home, 'Profiles', file)).catch(() => ({}));
    const names = [file.replace(/\.json$/, ''), ...Object.keys(p['Additional Bases'] || {})];
    if (names.some((name) => fs.existsSync(path.join(pastes, `${name}.json`)))) return false; // there are bases already
  }
  for (const plan of BASES) await writeJson(path.join(pastes, `${plan.file}.json`), toCopyPaste(plan));
  const standard = await readJson(standardFile);
  for (const size of Object.keys(SIZES)) {
    const [first, ...more] = BASES.filter((b) => b.size === size).map((b) => b.file);
    await writeJson(path.join(home, 'Profiles', `${first}.json`), raidProfile(standard, size, more));
  }
  await writeJson(standardFile, { ...standard, 'Profile Enabled': false });

  // Only the list the plugin made itself is replaced (it is known by these amounts).
  const lootFile = path.join(home, 'Default_Loot.json');
  const loot = await readJson(lootFile).catch(() => []);
  const amount = (name) => (loot.find((i) => i.shortname === name) || {}).amount;
  if (!loot.length || (amount('stones') === 15000 && amount('sulfur') === 7500 && amount('gunpowder') === 3500)) {
    await writeJson(lootFile, LOOT.map(([shortname, amountMin, most, probability]) => ({ shortname, name: null, text: null, amount: most, skin: 0, amountMin, probability, stacksize: -1 })));
  }

  // By itself the plugin waits for an admin to call each base.
  const config = await readJson(configFile);
  const always = (config.Settings || {})['Maintained Events'];
  const timed = (config.Settings || {})['Scheduled Events'];
  if (always && !always['Always Maintain Max Events'] && !(timed && timed.Enabled)) {
    always['Always Maintain Max Events'] = true;
    for (const key of Object.keys(always).filter((k) => k.startsWith('Max Maintained Events'))) always[key] = worldSize >= 3000 ? 2 : 1;
    // On a road a base stands in the car wrecks, and in a river half under water.
    const rules = config.Settings['Raid Management'] || {};
    for (const key of ['Allow Raid Bases On Roads', 'Allow Raid Bases On Rivers']) if (key in rules) rules[key] = false;
    await writeJson(configFile, config);
  }
  return true;
}

// ---------- Quests ----------

const MINUTES = { day: 24 * 60, evening: 4 * 60, hour: 60 };
// [kind, name, what to do, item or creature, its name, how many, wait before doing it again (minutes), rewards]
const QUESTS = [
  ['Gather', 'Lumberjack', 'A base needs a lot of wood.', 'wood', 'Wood', 4000, MINUTES.evening, [['hatchet', 'Hatchet', 1], ['lowgradefuel', 'Low Grade Fuel', 60]]],
  ['Gather', 'Stone age', 'Get enough stone for real walls.', 'stones', 'Stones', 4000, MINUTES.evening, [['pickaxe', 'Pickaxe', 1], ['metal.fragments', 'Metal Fragments', 300]]],
  ['Gather', 'Miner', 'Find the brown nodes and bring home the ore.', 'metal.ore', 'Metal Ore', 4000, MINUTES.evening, [['metal.refined', 'High Quality Metal', 20]]],
  ['Gather', 'Yellow gold', 'Sulfur makes gunpowder. The yellow nodes like snow and desert.', 'sulfur.ore', 'Sulfur Ore', 3000, MINUTES.evening, [['gunpowder', 'Gunpowder', 200]]],
  ['Gather', 'Hemp picker', 'Cloth is always needed somewhere.', 'cloth', 'Cloth', 300, MINUTES.evening, [['syringe.medical', 'Medical Syringe', 3], ['bandage', 'Bandage', 5]]],
  ['Gather', 'Pumpkin season', 'Pick pumpkins, or grow your own.', 'pumpkin', 'Pumpkin', 8, MINUTES.evening, [['largemedkit', 'Large Medkit', 1]]],
  ['Kill', 'Dinner', 'Pigs are food on legs.', 'boar', 'Boar', 5, MINUTES.evening, [['bow.hunting', 'Hunting Bow', 1], ['arrow.wooden', 'Wooden Arrow', 40]]],
  ['Kill', 'Wolf hunter', 'They come in packs, so bring your friend.', 'wolf', 'Wolf', 5, MINUTES.evening, [['crossbow', 'Crossbow', 1], ['arrow.hv', 'High Velocity Arrow', 20]]],
  ['Kill', 'Bear hunter', 'Stand on a rock. Trust me.', 'bear', 'Bear', 2, MINUTES.evening, [['shotgun.pump', 'Pump Shotgun', 1], ['ammo.shotgun', '12 Gauge Buckshot', 16]]],
  ['Kill', 'Trespasser', 'The scientists guard the best loot.', 'scientist', 'Scientist', 10, MINUTES.evening, [['smg.2', 'Custom SMG', 1], ['ammo.pistol', 'Pistol Bullet', 60]]],
  ['Kill', 'Clean-up crew', 'Empty a few monuments together.', 'scientist', 'Scientist', 40, MINUTES.day, [['rifle.semiauto', 'Semi-Automatic Rifle', 1], ['ammo.rifle', '5.56 Rifle Ammo', 60], ['scrap', 'Scrap', 150]]],
  ['Kill', 'Below ground', 'The tunnels under the map have their own people.', 'tunneldweller', 'Tunnel Dweller', 8, MINUTES.day, [['scrap', 'Scrap', 250]]],
  ['Kill', 'Shark bait', 'Go diving and come back.', 'simpleshark', 'Shark', 2, MINUTES.day, [['diving.tank', 'Diving Tank', 1], ['speargun', 'Speargun', 1]]],
  ['Kill', 'Tank buster', 'The tank drives around the Launch Site. Plan this one.', 'bradleyapc', 'Bradley APC', 1, MINUTES.day, [['metal.plate.torso', 'Metal Chest Plate', 1], ['metal.facemask', 'Metal Facemask', 1]]],
  ['Kill', 'Out of the sky', 'Shoot down the attack helicopter.', 'patrolhelicopter', 'Patrol Helicopter', 1, MINUTES.day, [['explosive.timed', 'Timed Explosive Charge', 1], ['scrap', 'Scrap', 300]]],
  ['Craft', 'First aid', 'Make bandages before you need them.', 'bandage', 'Bandage', 10, MINUTES.evening, [['syringe.medical', 'Medical Syringe', 2]]],
  ['Craft', 'Under lock and key', 'A base with open doors is a gift shop.', 'lock.code', 'Code Lock', 2, MINUTES.day, [['door.hinged.metal', 'Sheet Metal Door', 1]]],
  ['Loot', 'Scrap collector', 'Barrels and crates by the road are a good start.', 'scrap', 'Scrap', 300, MINUTES.evening, [['gears', 'Gears', 3], ['metalspring', 'Metal Spring', 2]]],
  ['Loot', 'Tech hunter', 'Look in the crates of the bigger monuments.', 'techparts', 'Tech Trash', 5, MINUTES.day, [['supply.signal', 'Supply Signal', 1]]],
];

async function quests({ data }) {
  const file = path.join(data, 'Quests', 'quests_data.json');
  if (!fs.existsSync(file)) return null;
  const stored = await readJson(file);
  if (Object.values(stored.Quest || {}).some((list) => Object.keys(list || {}).length)) return false;
  const out = { Craft: {}, Delivery: {}, Gather: {}, Kill: {}, Loot: {} };
  for (const [kind, name, description, objective, objectiveName, amount, wait, rewards] of QUESTS) {
    out[kind][name] = {
      QuestName: name, Description: description, Objective: objective, ObjectiveName: objectiveName, AmountRequired: amount, Cooldown: wait, ItemDeduction: false,
      Rewards: rewards.map(([ShortName, DisplayName, Amount]) => ({ isRP: false, isCoins: false, isHuntXP: false, DisplayName, ShortName, ID: 0, Amount, BP: false, Skin: 0 })),
    };
  }
  await writeJson(file, { ...stored, Quest: out });
  return true;
}

// ---------- Kits ----------

// [item, how many, condition]
const KITS = [
  { name: 'starter', description: 'To get going again after dying. Every 30 minutes.', wait: 30 * 60, belt: [['stonehatchet', 1, 100], ['stone.pickaxe', 1, 100], ['bow.hunting', 1, 50], ['bandage', 5]], main: [['arrow.wooden', 30], ['sleepingbag', 1], ['bearmeat.cooked', 4]] },
  { name: 'builder', description: 'Something to build with. Twice a day.', wait: 12 * 3600, belt: [['building.planner', 1], ['hammer', 1, 100]], main: [['wood', 2000], ['stones', 1500], ['lock.code', 1]] },
];

async function kits({ data, configs }) {
  const file = path.join(data, 'Kits', 'kits_data.json');
  if (!fs.existsSync(path.join(configs, 'Kits.json'))) return null;
  const stored = await readJson(file).catch(() => ({}));
  if (Object.keys(stored._kits || {}).length) return false;
  const items = (list) => list.map(([Shortname, Amount, condition = 0], Position) => ({ Shortname, DisplayName: '', Skin: 0, Amount, Condition: condition, MaxCondition: condition, Ammo: 0, Ammotype: null, Position, Frequency: -1, BlueprintShortname: null, Text: null, Contents: null, Container: null }));
  const made = Object.fromEntries(KITS.map((k) => [k.name, {
    Name: k.name, Description: k.description, RequiredPermission: '', MaximumUses: 0, RequiredAuth: 0, Cooldown: k.wait, Cost: 0, IsHidden: false, CopyPasteFile: '', KitImage: '',
    MainItems: items(k.main), WearItems: [], BeltItems: items(k.belt),
  }]));
  await writeJson(file, { ...stored, _kits: made });
  return true;
}

const STARTERS = { RaidableBases: raidableBases, Quests: quests, Kits: kits };

/**
 * Fill a plugin that is still empty. Returns true when something was added (the
 * plugin must be loaded again to see it), false when it has content already, and
 * null when it has not run yet, so nobody can tell.
 */
async function addStarter(name, where) {
  return STARTERS[name] ? STARTERS[name](where) : false;
}

module.exports = { addStarter, STARTERS, QUESTS, KITS, LOOT };
