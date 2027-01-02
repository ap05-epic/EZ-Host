// The Controls tab of a Minecraft server: one-tap actions, and the rules of the
// world as plain switches. Minecraft renamed its game rules in 1.21.11 and moved
// some settings into them, so each rule lists its newest name first.

const B = (...names) => names.map((n) => (typeof n === 'string' ? { name: n } : n));

const RULES = [
  { key: 'keepItems', group: 'Easier', title: 'Keep your items when you die', why: 'No running back to your grave.', def: false, names: B('keep_inventory', 'keepInventory') },
  { key: 'oneSleeper', group: 'Easier', title: 'One person in bed skips the night', why: 'Off: everybody has to sleep.', def: false, names: B({ name: 'players_sleeping_percentage', on: '1', off: '100' }, { name: 'playersSleepingPercentage', on: '1', off: '100' }) },
  { key: 'foodHeals', group: 'Easier', title: 'A full stomach heals you', why: 'Off: only potions and golden apples heal.', def: true, names: B('natural_health_regeneration', 'naturalRegeneration') },
  { key: 'fallDamage', group: 'Easier', title: 'Falling hurts', why: 'Off: jump from any height.', def: true, names: B('fall_damage', 'fallDamage') },
  { key: 'fastRespawn', group: 'Easier', title: 'Come back at once after dying', why: 'Skips the "You died" screen.', def: false, names: B('immediate_respawn', 'doImmediateRespawn') },
  { key: 'pvp', group: 'Easier', title: 'Players can hurt each other', why: 'Called PvP.', def: true, names: B('pvp', { property: 'pvp' }) },

  { key: 'griefing', group: 'Monsters', title: 'Creepers break blocks', why: 'Off also stops endermen taking blocks, and villagers farming.', def: true, names: B('mob_griefing', 'mobGriefing') },
  { key: 'mobs', group: 'Monsters', title: 'Animals and monsters appear', why: 'Off: no new ones come.', def: true, names: B('spawn_mobs', 'doMobSpawning') },
  { key: 'phantoms', group: 'Monsters', title: 'Phantoms after nights without sleep', why: 'They attack from the sky.', def: true, names: B('spawn_phantoms', 'doInsomnia') },
  { key: 'raids', group: 'Monsters', title: 'Village raids', why: 'Bad Omen brings a raid to a village.', def: true, names: B('raids', { name: 'disableRaids', on: 'false', off: 'true' }) },
  { key: 'patrols', group: 'Monsters', title: 'Pillager patrols', why: 'Small groups that walk the world.', def: true, names: B('spawn_patrols', 'doPatrolSpawning') },
  { key: 'wardens', group: 'Monsters', title: 'Wardens in the deep dark', why: 'The strongest monster down there.', def: true, names: B('spawn_wardens', 'doWardenSpawning') },

  { key: 'dayNight', group: 'World', title: 'Day and night pass', why: 'Off: the time stands still.', def: true, names: B('advance_time', 'doDaylightCycle') },
  { key: 'weather', group: 'World', title: 'The weather changes', why: 'Off: it stays as it is now.', def: true, names: B('advance_weather', 'doWeatherCycle') },
  { key: 'fire', group: 'World', title: 'Fire spreads', why: 'Off: a fireplace is safe in a wooden house.', def: true, names: B({ name: 'fire_spread_radius_around_player', on: '128', off: '0' }, 'doFireTick') },
  { key: 'traders', group: 'World', title: 'Wandering traders visit', why: 'With their two llamas.', def: true, names: B('spawn_wandering_traders', 'doTraderSpawning') },
  { key: 'coordinates', group: 'World', title: 'Show coordinates on F3', why: 'Off hides where you are.', def: true, names: B({ name: 'reduced_debug_info', on: 'false', off: 'true' }, { name: 'reducedDebugInfo', on: 'false', off: 'true' }) },
  { key: 'locator', group: 'World', title: 'See friends on the bar below', why: 'Coloured dots point to the others.', def: true, names: B('locator_bar', 'locatorBar') },
  { key: 'growth', group: 'World', title: 'How fast plants grow', def: '3', options: [['3', 'Normal'], ['9', '3 times'], ['30', '10 times']], names: B('random_tick_speed', 'randomTickSpeed') },
  { key: 'commandBlocks', group: 'World', title: 'Command blocks work', why: 'Some downloaded maps need them.', def: false, names: B('command_blocks_work', { property: 'enable-command-block' }) },
];

const whole = (min, max) => (v) => (/^\d{1,6}$/.test(String(v)) && Number(v) >= min && Number(v) <= max ? String(Number(v)) : undefined);
const oneOf = (...list) => (v) => (list.includes(String(v)) ? String(v) : undefined);

// Lines in server.properties. With `live` the running server follows at once.
const SETTINGS = {
  difficulty: { def: 'easy', check: oneOf('peaceful', 'easy', 'normal', 'hard'), live: (v) => `difficulty ${v}` },
  gamemode: { def: 'survival', check: oneOf('survival', 'creative', 'adventure', 'spectator'), live: (v) => `defaultgamemode ${v}` },
  'view-distance': { def: '10', check: whole(3, 32) },
  'simulation-distance': { def: '10', check: whole(3, 32) },
  'max-players': { def: '20', check: whole(1, 200) },
  'spawn-protection': { def: '16', check: whole(0, 1000) },
  'allow-flight': { def: 'false', check: oneOf('true', 'false') },
  'force-gamemode': { def: 'false', check: oneOf('true', 'false') },
};

const PRESETS = [
  { id: 'relaxed', title: 'Relaxed', why: 'Explore and build without losing things. Good for a first time.', difficulty: 'easy', rules: { keepItems: true, oneSleeper: true, griefing: false, phantoms: false, fire: false } },
  { id: 'classic', title: 'Classic', why: 'Minecraft as it comes, on Normal.', difficulty: 'normal', rules: {} },
  { id: 'tough', title: 'Tough', why: 'Hard, and food does not heal you.', difficulty: 'hard', rules: { foodHeals: false } },
];

const KIT = ['iron_sword', 'iron_pickaxe', 'iron_axe', 'iron_shovel', 'shield', 'white_bed', 'bread 32', 'torch 32'];
const NAME = /^[A-Za-z0-9_.*-]{1,32}$/;
const nameOf = (args) => {
  if (!NAME.test(String(args.player || ''))) throw new Error('Pick a player first');
  return String(args.player);
};
const textOf = (args) => {
  const text = String(args.text || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  if (!text) throw new Error('Type a message first');
  return text;
};

const ACTIONS = {
  morning: () => ['time set day'],
  noon: () => ['time set noon'],
  evening: () => ['time set 12000'],
  night: () => ['time set night'],
  clear: () => ['weather clear'],
  rain: () => ['weather rain'],
  thunder: () => ['weather thunder'],
  heal: () => ['effect give @a instant_health 1 10 true', 'effect give @a saturation 1 20 true'],
  light: () => ['effect give @a night_vision 600 0 true'],
  cure: () => ['effect clear @a'],
  kit: () => KIT.map((item) => `give @a ${item}`),
  gather: (args) => [`tp @a ${nameOf(args)}`],
  mode: (args) => [`gamemode ${SETTINGS.gamemode.check(args.mode) || 'survival'} @a`],
  spawn: (args) => [`execute at ${nameOf(args)} run setworldspawn ~ ~ ~`],
  border: (args) => [`worldborder set ${whole(100, 59999968)(args.size) || '59999968'}`],
  items: () => ['kill @e[type=item]'],
  freeze: () => ['tick freeze'],
  unfreeze: () => ['tick unfreeze'],
  save: () => ['save-all'],
  message: (args) => [`tellraw @a ${JSON.stringify({ text: textOf(args), color: 'gold' })}`],
  title: (args) => [`title @a title ${JSON.stringify({ text: textOf(args), color: 'gold' })}`],
};

const plain = (out) => String(out || '').replace(/§./g, '').trim();
const unknown = (out) => /^(Incorrect argument|Unknown|Can't find element)|<--\[HERE\]/i.test(plain(out));

/** What the server says when a command did nothing, in words that help. Null when it worked. */
function problem(out) {
  const text = plain(out);
  if (/No (player|entity) was found/i.test(text)) return 'nobody';
  if (/<--\[HERE\]/.test(text) || /^(Unknown|Incorrect)/.test(text)) return 'This Minecraft version cannot do that';
  return null;
}

/** The value in "Game rule keep_inventory is currently set to false", or null. */
function ruleValue(out) {
  const m = plain(out).match(/(?:set to:?)\s*(true|false|-?\d+)\s*$/i);
  return m ? m[1].toLowerCase() : null;
}

const toCommand = (rule, name, value) => (rule.options ? String(value) : value ? name.on || 'true' : name.off || 'false');
function fromServer(rule, name, text) {
  if (rule.options) return text;
  // Halfway values ("20% must sleep") count as on, as long as they are not the off value.
  return name.off !== undefined && /\d/.test(name.off) ? text !== name.off : text === (name.on || 'true');
}

const cleanRule = (rule, value) => (rule.options ? (rule.options.some(([v]) => v === String(value)) ? String(value) : undefined) : typeof value === 'boolean' ? value : undefined);

/** Ticks of the in-game clock as { day, clock: "08:30", part }. Day one starts at 6:00. */
function clockOf(total) {
  const t = ((total % 24000) + 24000) % 24000;
  const minutes = Math.floor((t / 1000) * 60 + 360) % 1440;
  const part = t < 1000 || t >= 23000 ? 'Sunrise' : t < 11500 ? 'Day' : t < 13000 ? 'Sunset' : 'Night';
  return { day: Math.floor(total / 24000) + 1, clock: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`, part };
}

class Controls {
  /** `m` is the ServerManager. */
  constructor(m) {
    this.m = m;
    this.names = new Map(); // server -> rule key -> the name that works there
  }

  saved(id) { return this.m.readConfig(id).controls || {}; }

  /** The name this server knows a rule by. Null when its version does not have the rule. */
  async nameFor(id, rule) {
    if (!this.names.has(id)) this.names.set(id, new Map());
    const known = this.names.get(id);
    if (known.has(rule.key)) return known.get(rule.key);
    let found = null;
    for (const name of rule.names) {
      if (name.property) { found = name; break; }
      if (!unknown(await this.m.rcon(id, `gamerule ${name.name}`))) { found = name; break; }
    }
    known.set(rule.key, found);
    return found;
  }

  async read(id) {
    const { m } = this;
    const config = m.readConfig(id);
    const props = m.readProperties(id);
    const { seen = {}, pending = {} } = this.saved(id);
    const running = m.isRunning(id);
    const rules = [];
    for (const rule of RULES) {
      let value = pending[rule.key] ?? seen[rule.key] ?? rule.def;
      let restart = false;
      let missing = seen[rule.key] === null;
      if (running) {
        const name = await this.nameFor(id, rule);
        missing = !name;
        if (name && name.property) {
          restart = true;
          value = (props[name.property] ?? String(rule.def)) === 'true';
        } else if (name) {
          const text = ruleValue(await m.rcon(id, `gamerule ${name.name}`));
          if (text !== null) value = fromServer(rule, name, text);
        }
        seen[rule.key] = missing ? null : value;
      }
      if (!missing) rules.push({ key: rule.key, group: rule.group, title: rule.title, why: rule.why || '', options: rule.options || null, value, restart });
    }
    if (running && JSON.stringify(seen) !== JSON.stringify(this.saved(id).seen)) await m.updateConfig(id, { controls: { ...this.saved(id), seen } });
    return {
      running, installed: config.installed, rules, clock: running ? await this.clock(id) : null,
      settings: Object.fromEntries(Object.entries(SETTINGS).map(([key, s]) => [key, props[key] ?? s.def])),
      presets: PRESETS.map(({ id: preset, title, why }) => ({ id: preset, title, why })),
      players: running ? m.players(id) : [],
    };
  }

  async clock(id) {
    const modern = plain(await this.m.rcon(id, 'time query time')).match(/is at (\d+) tick/);
    if (modern) return clockOf(Number(modern[1]));
    const ticks = plain(await this.m.rcon(id, 'time query daytime')).match(/(\d+)\s*$/);
    const day = plain(await this.m.rcon(id, 'time query day')).match(/(\d+)\s*$/);
    return ticks ? clockOf(Number(ticks[1]) + 24000 * Number(day ? day[1] : 0)) : null;
  }

  /** Change rules ({ key: value }) and settings ({ 'view-distance': '12' }). Returns what read() returns. */
  async set(id, { rules = {}, settings = {} } = {}) {
    const { m } = this;
    const running = m.isRunning(id);
    const props = {};
    const later = {};
    for (const [key, raw] of Object.entries(settings)) {
      const s = SETTINGS[key];
      const value = s && s.check(raw);
      if (value === undefined) throw new Error('That value is not possible');
      props[key] = value;
      if (running && s.live) await m.rcon(id, s.live(value));
    }
    for (const rule of RULES) {
      if (!(rule.key in rules)) continue;
      const value = cleanRule(rule, rules[rule.key]);
      if (value === undefined) continue;
      // Old versions read these from server.properties, new ones drop the line there by themselves.
      const line = rule.names.find((n) => n.property);
      if (line && !running) props[line.property] = String(value);
      if (!running) { later[rule.key] = value; continue; }
      const name = await this.nameFor(id, rule);
      if (!name) continue;
      if (name.property) props[name.property] = String(value);
      else {
        const wrong = problem(await m.rcon(id, `gamerule ${name.name} ${toCommand(rule, name, value)}`));
        if (wrong) throw new Error(wrong);
      }
    }
    if (Object.keys(props).length) await m.writeProperties(id, props);
    const saved = this.saved(id);
    if (Object.keys(later).length) await m.updateConfig(id, { controls: { ...saved, pending: { ...saved.pending, ...later } } });
    await m.audit(id, 'Changed the game rules', { fields: [...Object.keys(rules), ...Object.keys(settings)] });
    return this.read(id);
  }

  async preset(id, name) {
    const preset = PRESETS.find((p) => p.id === name);
    if (!preset) throw new Error('Unknown preset');
    const touched = new Set(PRESETS.flatMap((p) => Object.keys(p.rules)));
    const rules = Object.fromEntries(RULES.filter((r) => touched.has(r.key)).map((r) => [r.key, preset.rules[r.key] ?? r.def]));
    return this.set(id, { rules, settings: { difficulty: preset.difficulty } });
  }

  /** The server finished starting: do what was changed while it was off. */
  async started(id) {
    this.names.delete(id);
    const { pending } = this.saved(id);
    if (!pending || !Object.keys(pending).length) return;
    // Plain Minecraft says it is ready a moment before it takes commands.
    for (let tries = 1; ; tries++) {
      try {
        await this.set(id, { rules: pending });
        break;
      } catch (err) {
        if (tries === 15 || !this.m.isRunning(id)) throw err;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    await this.m.updateConfig(id, { controls: { ...this.saved(id), pending: {} } });
  }

  async action(id, action, args = {}) {
    if (!Object.hasOwn(ACTIONS, action)) throw new Error('Unknown action');
    const answers = [];
    for (const command of ACTIONS[action](args || {})) answers.push(await this.m.rcon(id, command));
    // "execute at" somebody who left answers with nothing at all.
    const wrong = action === 'spawn' && !plain(answers[0]) ? 'nobody' : problem(answers[0]);
    if (wrong === 'nobody') throw new Error(action === 'items' ? 'There are no items on the ground near players' : 'Nobody is online right now');
    if (wrong) throw new Error(wrong);
    return answers.map(plain).filter(Boolean).join('\n');
  }
}

module.exports = { Controls, RULES, SETTINGS, PRESETS, ACTIONS, ruleValue, clockOf, problem };
