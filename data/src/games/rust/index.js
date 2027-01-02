// Rust (the Facepunch game) support for ServerManager. A server's selfhost.json
// has game: 'rust'; everything game-specific goes through this class, and the
// manager keeps doing the shared parts (config, events, console, backups).
//
// Layout on disk:
//   <data>/games/steamcmd/       SteamCMD (shared with Project Zomboid)
//   <data>/games/rust-server/    the dedicated server (shared by all Rust servers)
//   <server>/world/              this server's own data: cfg/server.cfg, the map, saves, players
//   <server>/carbon/             plugins of this server with their settings and data
//   <server>/.selfhost/          the app's own files: rust.log, known players, the map picture
//
// A server runs with plugins (the default) or without. With plugins, the app also
// loads its own small one (plugin/EZHost.cs), which can see and do what the plain
// game cannot: positions, inventories, gather rates and a real friends-only door.
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { ensureSteamCmd, appUpdate } = require('../zomboid/steamcmd');
const { RustProcess } = require('./process');
const { RustConnection } = require('./connection');
const { firewallStatus, allowThroughFirewall } = require('./firewall');
const { localAccounts, findAccount, Avatars } = require('./steam');
const { isPrivate, lanAddresses, isNeighbour, tailscaleAddress } = require('../../engine/network');
const { freeMemoryMb } = require('../../engine/memory');
const { RustPlugins } = require('./plugins');
const { RustMap, parseEntities } = require('./map');
const { RustOptions, PRESETS, SCENES, companionSettings, checkMapLink, readRustMapsLink } = require('./options');
const { InviteServer, newToken, joinLink, INVITE_MINUTES } = require('./invite');
const { VEHICLES, CREATURES } = require('./vehicles');
const { rustAdvice, CALM_FPS, NORMAL_FPS, QUIET_FPS } = require('./advice');
const carbon = require('./carbon');
const cfg = require('./config');

const APP_ID = 258550;
const NEEDED_DISK_GB = 7; // about 5.3 GB installed, plus room to download and for the world
const FIRST_PORT = 28015;
// Rust takes 1000 and up, but below 1500 it makes next to no land: 1000 is a lighthouse in the sea.
// A map shared with a link was picked by looking at it, so that one keeps its size.
const MAP = { min: 1500, linkMin: 1000, max: 6000, default: 3000 };
const MAX_SEED = 2147483647;
const GAME_MODES = ['vanilla', 'softcore', 'hardcore'];
// Files the game itself starts over when its monthly update resets the map.
const WORLD_FILES = /^(proceduralmap\.|sv\.files\.|sv\.ugc_moderation\.|player\.states\.|relationship\.|clans\.)|\.(map|navmesh|sav|sav\.\d+)$|_(occlusion|oceanpatrol)_\d+\.dat$/;
const BLUEPRINT_FILES = /^player\.blueprints\./;
// What Rust uses when a setting is not in server.cfg, for changing it back while the server runs.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Events that can be sent right now: how to start one, and what shows that it came.
const SEND = {
  airdrop: { spawn: 'cargo_plane', look: 'cargo_plane' },
  heli: { spawn: 'patrolhelicopter', look: 'patrolhelicopter' },
  cargo: { run: 'spawn.cargoshipevent', look: 'cargoship' },
  chinook: { event: 'event_cargoheli', schedule: 'chinook', look: 'ch47scientists' },
  bradley: { event: 'event_roadbradley', schedule: 'bradley_road', look: 'bradleyapc', full: 'Bradley is already on the roads.', none: 'Bradley needs a long road, and this map has none. Bigger maps do.' },
  boats: { event: 'event_roamingboats', schedule: 'roaming_boats', look: 'rhib', full: 'Patrol boats are already out there. New ones can come once those are gone.' },
  vendor: { event: 'event_travellingvendor', schedule: 'travelling_vendor', look: 'travellingvendor', full: 'The vendor is already on the road.', none: 'The vendor drives around the ring road, and this map has none. Bigger maps do.' },
};

const DEFAULTS = { 'decay.scale': '1', 'decay.upkeep': 'true', 'server.description': '', 'server.headerimage': '', 'server.url': '' };

// What only the app's own plugin can do to a player.
const COMPANION_ACTIONS = ['heal', 'vitals', 'teleport', 'teleport-to', 'item-amount', 'item-repair', 'item-remove', 'clear', 'learn', 'protect', 'hide'];

/** The port the Rust+ phone app uses. Rust's own choice, and its service only accepts 10000 and up. */
const phonePort = (port) => Math.max(10000, Number(port) + 67);

const exeName = () => (process.platform === 'win32' ? 'RustDedicated.exe' : 'RustDedicated');
const whole = (value, min, max, fallback) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && String(value).trim() !== '' ? Math.max(min, Math.min(max, n)) : fallback;
};
const randomSeed = () => crypto.randomInt(1, MAX_SEED);
const onOff = (value, fallback) => (value === undefined ? fallback : /^(true|1|yes)$/i.test(String(value)));

/**
 * Memory a map size needs with a few players, in MB. Grows with the area of the
 * map: an empty server used 2.5 GB at size 1500, 4.1 GB at 3000 and 6.4 GB at 4500.
 * 1.5 GB on top is room for players and bases.
 */
function memoryForMap(worldSize) {
  const size = whole(worldSize, MAP.linkMin, MAP.max, MAP.default);
  return Math.ceil((2170 + 214 * (size / 1000) ** 2 + 1500) / 512) * 512;
}

/** Why Rust turned a player away, in words the host can act on. */
function explainRejection(reason) {
  if (/NetworkIdentityFailure|Steam Auth/i.test(reason)) {
    return /NetworkIdentityFailure/i.test(reason)
      ? 'Steam saw a different address than the one they connected to. Turn off any VPN on both PCs, and have them connect to the address shown in the app, not through a tunnel.'
      : 'Steam could not check their account. They should restart Steam and try again; also turn off any VPN.';
  }
  if (/Incompatible Version|protocol|Client update required/i.test(reason)) return 'Their game and this server are on different versions. They should update Rust in Steam, and you should restart this server so it updates too.';
  if (/banned/i.test(reason)) return 'They are banned.';
  if (/EAC|EasyAntiCheat|Anti/i.test(reason)) return 'The anti-cheat check failed. They should restart Rust from Steam.';
  return null;
}

/** How much of the island's paths is ready, 0 to 1, from Rust's own report. Null when it says nothing about it. */
function pathsBuilt(report) {
  const m = /^default\s.*\btiles\s+(\d+)\/(\d+)/m.exec(String(report || ''));
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
}

class RustGame {
  constructor(manager) {
    this.m = manager;
    this.installDir = path.join(manager.paths.root, 'games', 'rust-server');
    this.steamcmdDir = path.join(manager.paths.root, 'games', 'steamcmd');
    this.updating = null;
    this.connections = new Map();
    this.timers = new Map();
    this.building = new Set(); // new islands whose paths are not finished yet
    this.hurried = new Set(); // servers that were told to hurry with them
    this.refused = new Map(); // id -> Map(steamId -> { steamId, name, at })
    this.links = new Map(); // id -> { ok, problem } while a server with plugins runs
    this.pages = new Map(); // id -> InviteServer
    this.guests = new Map(); // id -> Map(ip -> until), who pressed Join on the invite page
    this.plugins = new RustPlugins(this);
    this.map = new RustMap(this);
    this.rules = new RustOptions(this);
    this.avatars = new Avatars(path.join(manager.paths.root, 'games', 'steam-avatars'));
  }

  exe() {
    return path.join(this.installDir, exeName());
  }

  worldDir(id) {
    return path.join(this.m.serverDir(id), 'world');
  }

  cfgDir(id) {
    return path.join(this.worldDir(id), 'cfg');
  }

  serverCfg(id) {
    return path.join(this.cfgDir(id), 'server.cfg');
  }

  options(id) {
    return this.m.readConfig(id).rust || {};
  }

  async setOptions(id, patch) {
    const rust = { ...this.options(id), ...patch };
    await this.m.updateConfig(id, { rust });
    return rust;
  }

  running(id) {
    const proc = this.m.processes.get(id);
    return Boolean((proc && proc.child) || this.m.startupStates.has(id));
  }

  /** Steam accounts on this PC, so the host can be made admin without looking up an ID. */
  hostAccounts() {
    return localAccounts();
  }

  /** A game port no other Rust server uses. The next port up lists the server; the one after takes commands. */
  freePort(exceptId) {
    const used = new Set(this.m.list().filter((s) => s.id !== exceptId && s.game === 'rust').map((s) => Number(s.port)));
    let port = FIRST_PORT;
    while (used.has(port)) port += 10;
    return port;
  }

  // ---------- installing ----------

  /** Install (first time) or update the shared dedicated server. Players must be on the same version. */
  async ensureServerInstalled({ log = () => {}, progress = () => {} } = {}) {
    if (this.updating) return this.updating;
    this.updating = (async () => {
      const first = !fs.existsSync(this.exe());
      if (first) await this.checkDisk();
      const steamcmd = await ensureSteamCmd(this.steamcmdDir, log);
      log(first ? 'Downloading the Rust dedicated server (about 5 GB on disk, one time only)...' : 'Checking for Rust server updates...');
      const run = () => appUpdate(steamcmd, this.installDir, APP_ID, {
        log,
        validate: first,
        onProgress: ({ label, done, total }) => progress(`Rust server: ${label}`, done, total),
      });
      try {
        await run();
      } catch {
        // SteamCMD updates itself on its first run and then exits; the second run installs.
        log('SteamCMD updated itself; trying again...');
        await run();
      }
    })().finally(() => {
      this.updating = null;
    });
    return this.updating;
  }

  async freeDiskGb() {
    try {
      const stat = await fsp.statfs(this.m.paths.root);
      return (stat.bavail * stat.bsize) / 1024 ** 3;
    } catch {
      return null;
    }
  }

  async checkDisk() {
    const freeGb = await this.freeDiskGb();
    if (freeGb === null) return; // unknown: let Steam report a full disk itself
    if (freeGb < NEEDED_DISK_GB) throw new Error(`Rust needs about ${NEEDED_DISK_GB} GB of free space on this drive, and ${freeGb.toFixed(1)} GB is free.`);
  }

  /** Create a Rust server and install it in the background. */
  async create({ name, worldSize, seed, mapLink = '', settings = {}, friendsOnly = true, openPort = null, hostSteamId = null, plugins = true, preset = null } = {}) {
    if (!String(name || '').trim()) throw new Error('Give the server a name');
    const map = await this.chooseMap({ worldSize, seed, mapLink });
    const size = map.worldSize;
    let host = hostSteamId ? this.hostAccounts().find((a) => a.steamId === hostSteamId) || null : null;
    // Chosen on another PC, which only sends the number: ask Steam for the name that goes with it.
    if (!host && cfg.STEAM_ID.test(hostSteamId || '')) host = await findAccount(hostSteamId).catch(() => ({ steamId: hostSteamId, name: '' }));
    const id = await this.m.createConfig(name, memoryForMap(size), { type: 'rust' });
    await this.m.updateConfig(id, {
      game: 'rust',
      port: this.freePort(id),
      packName: 'Rust',
      eulaAccepted: true, // Rust has no separate server licence prompt
      rust: {
        ...map,
        maxPlayers: whole(settings.maxPlayers, 1, 200, 10),
        friendsOnly: friendsOnly !== false,
        // A home server holds more than games, so its router only opens up when the owner asks for it.
        openPort: typeof openPort === 'boolean' ? openPort : !this.m.remote,
        listed: false,
        host,
        friends: host ? [host] : [],
        plugins: plugins !== false,
        // The page needs a second open port (TCP), so a home server only gets it when its owner wants it.
        invite: { enabled: !this.m.remote, token: newToken() },
      },
    });
    this.writeSettings(id, { hostname: name, ...settings });
    if (this.m.remote) await this.calmDown(id);
    if (PRESETS.some((p) => p.id === preset)) await this.rules.applyPreset(id, preset);
    if (host) cfg.setUser(this.cfgDir(id), { ...host, group: 'owner' });
    return this.beginSetup(id);
  }

  /** Continue an interrupted first-time setup without creating another server. */
  async retrySetup(id) {
    const config = this.m.readConfig(id);
    if (config.game !== 'rust') throw new Error('This is not a Rust server');
    if (config.installed) return this.m.describe(id);
    if (this.m.installing.has(id)) throw new Error('Rust setup is already running');
    return this.beginSetup(id);
  }

  beginSetup(id) {
    this.m.installing.add(id);
    this.m.emit('status', id, 'installing');
    const lines = this.m.installLogs.get(id) || [];
    this.m.installLogs.set(id, lines);
    const log = (message) => {
      lines.push({ text: message, stream: 'system', time: Date.now() });
      this.m.emit('install', id, { message });
    };
    const progress = (label, done, total) => this.m.emit('install', id, { progress: { label, done, total } });
    (async () => {
      await this.ensureServerInstalled({ log, progress });
      await this.m.updateConfig(id, { installed: true, installError: null });
      log('Install complete. Press Start. The first start builds the map, which takes a few minutes.');
    })()
      .catch(async (err) => {
        log(`Install failed: ${err.message}`);
        await this.m.updateConfig(id, { installError: err.message }).catch(() => {});
      })
      .finally(() => {
        this.m.installing.delete(id);
        this.m.emit('status', id, 'stopped');
        this.m.emit('changed');
      });
    return this.m.describe(id);
  }

  // ---------- starting ----------

  /** Saves of the current map: [{ file, version }], newest version first. */
  saves(id) {
    const { worldSize, seed, customMap } = this.options(id);
    if (customMap) return this.customSaves(id, customMap);
    return this.allSaves(id).filter((s) => s.worldSize === Number(worldSize) && s.seed === Number(seed));
  }

  /** A custom map's save carries the name of the map file. */
  customSaves(id, { name }) {
    let names = [];
    try {
      names = fs.readdirSync(this.worldDir(id));
    } catch {
      // no world yet
    }
    return names
      .filter((file) => file.startsWith(`${name}.`) && /^\.\d+\.sav$/.test(file.slice(name.length)))
      .map((file) => ({ file, version: Number(file.slice(name.length).match(/\d+/)[0]) }))
      .sort((a, b) => b.version - a.version);
  }

  /** Changes when the server gets another map. */
  mapKey(id) {
    const { worldSize, seed, customMap } = this.options(id);
    return customMap ? `link:${customMap.url}` : `${worldSize}.${seed}`;
  }

  /** What the host asked for (a size and seed, a RustMaps link, or a link to a map file) as options. */
  async chooseMap({ worldSize, seed, mapLink } = {}, before = {}) {
    const link = String(mapLink || '').trim();
    const shared = readRustMapsLink(link);
    if (shared) return { worldSize: whole(shared.worldSize, MAP.linkMin, MAP.max, MAP.default), seed: whole(shared.seed, 0, MAX_SEED, 0), customMap: null };
    const plain = { worldSize: whole(worldSize, MAP.min, MAP.max, before.worldSize || MAP.default), seed: whole(seed, 0, MAX_SEED, randomSeed()) };
    if (!link) return { ...plain, customMap: null };
    const { url, name } = await checkMapLink(link);
    return { ...plain, customMap: { url, name } };
  }

  /** Every saved map in the world folder, newest save format first. */
  allSaves(id) {
    let names = [];
    try {
      names = fs.readdirSync(this.worldDir(id));
    } catch {
      // no world yet
    }
    return names
      .map((file) => ({ file, m: file.match(/^proceduralmap\.(\d+)\.(\d+)\.(\d+)\.sav$/) }))
      .filter(({ m }) => m)
      .map(({ file, m }) => ({ file, worldSize: Number(m[1]), seed: Number(m[2]), version: Number(m[3]) }))
      .sort((a, b) => b.version - a.version);
  }

  buildArgs(id, rconPassword) {
    const config = this.m.readConfig(id);
    const { worldSize, seed, maxPlayers, customMap } = config.rust;
    const port = Number(config.port);
    // Paths are relative to the game folder, so a Windows user name with spaces
    // or accents never ends up in Rust's start options.
    const relative = (from, to) => path.relative(from, to).replace(/\\/g, '/');
    return [
      '-batchmode', '-nographics', '-noconsole',
      '-logfile', relative(this.installDir, this.logFile(id)),
      // If the app is closed by force, the server saves and stops by itself.
      '-parent-pid', String(process.pid),
      '+server.identity', relative(path.join(this.installDir, 'server'), this.worldDir(id)),
      '+server.port', String(port),
      '+server.queryport', String(port + 1),
      '+server.worldsize', String(worldSize),
      '+server.seed', String(seed),
      ...(customMap ? ['+server.levelurl', customMap.url] : []),
      // For the paths of a new island. Rust's own 4 stays where somebody may be playing on the same computer.
      ...(this.m.remote ? ['+rustnav.numthreads', String(Math.min(8, Math.max(2, Math.floor(os.cpus().length / 2))))] : []),
      '+server.maxplayers', String(maxPlayers),
      // Commands are only taken from this PC, with a password made for this run.
      '+rcon.web', '1',
      '+rcon.ip', '127.0.0.1',
      '+rcon.port', String(port + 2),
      '+rcon.password', rconPassword,
      ...(this.pluginsOn(id) ? carbon.startArgs(this.installDir, this.m.serverDir(id)) : []),
    ];
  }

  logFile(id) {
    return path.join(this.m.serverDir(id), '.selfhost', 'rust.log');
  }

  /** Update the server so players on the latest version can join, then get it ready to run. */
  async createProcess(id, { log = () => {}, progress = () => {} } = {}) {
    const others = [...this.m.processes].some(([other, p]) => other !== id && p.child && this.m.readConfig(other).game === 'rust');
    if (others) log('Another Rust server is running, so the update check is skipped this time.');
    else {
      try {
        await this.ensureServerInstalled({ log, progress });
      } catch (err) {
        if (!fs.existsSync(this.exe())) throw err;
        log(`Could not check for server updates (${err.message}); starting the installed version.`);
      }
    }
    await fsp.mkdir(this.cfgDir(id), { recursive: true });
    await fsp.mkdir(path.join(this.installDir, 'server'), { recursive: true });
    const config = this.m.readConfig(id);
    // The phone app link (Rust+) needs another open port, so it stays off until the host wants it.
    // A port somebody wrote in the file by hand stays as it is.
    const { phone } = this.options(id);
    if (typeof phone === 'boolean' || cfg.readServerCfg(this.serverCfg(id))['app.port'] === undefined) cfg.writeServerCfg(this.serverCfg(id), { 'app.port': phone ? String(phonePort(config.port)) : '-1' });
    if (this.pluginsOn(id)) {
      try {
        await carbon.ensureCarbon(this.installDir, { log, progress });
      } catch (err) {
        throw new Error(`The plugin loader could not be downloaded (${err.message}). Try again, or turn plugins off for this server on the Plugins tab.`);
      }
      carbon.setUp(this.installDir);
      carbon.prepare(this.m.serverDir(id), companionSettings(this.options(id)));
    }
    const newWorld = !this.saves(id).length;
    if (newWorld) await this.dropHalfBuiltMap(id);
    const rconPassword = crypto.randomBytes(16).toString('hex');
    return new RustProcess({
      exe: this.exe(),
      installDir: this.installDir,
      args: this.buildArgs(id, rconPassword),
      logFile: this.logFile(id),
      port: Number(config.port),
      rcon: { port: Number(config.port) + 2, password: rconPassword },
      env: carbon.isInstalled(this.installDir) ? carbon.startEnv(this.installDir, this.pluginsOn(id)) : {},
      lastStartMs: config.lastStartMs || 0,
      newWorld,
    });
  }

  /** A start that was cut off can leave an unfinished map file. With no save yet, build it again. */
  async dropHalfBuiltMap(id) {
    const { worldSize, seed, customMap } = this.options(id);
    if (customMap) return;
    const prefix = `proceduralmap.${worldSize}.${seed}.`;
    for (const name of await fsp.readdir(this.worldDir(id)).catch(() => [])) {
      if (name.startsWith(prefix)) await fsp.rm(path.join(this.worldDir(id), name), { force: true });
    }
  }

  /** Connect a new process to the app: joining players, the router and the regular check. */
  attach(id, proc, log) {
    proc.on('joined', (player) => this.onJoined(id, player).catch((err) => log(`Could not check ${player.name}: ${err.message}`)));
    proc.on('rejected', ({ name, reason }) => {
      const why = explainRejection(reason);
      if (why) log(`${name} could not join: ${why}`);
    });
    proc.on('companion', (event) => this.onCompanion(id, event).catch((err) => log(`Friends list: ${err.message}`)));
    proc.on('status', (status) => {
      if (status !== 'running') return;
      this.noteVersion(id, log).catch(() => {});
      this.afterStart(id, proc, log).catch((err) => {
        // Stopping the server halfway through is no problem to report.
        if (this.m.processes.get(id) === proc && this.m.isRunning(id)) log(`Not everything could be set up: ${err.message}`);
      });
      clearInterval(this.timers.get(id));
      const timer = setInterval(() => this.syncOnline(id).catch(() => {}), 20000);
      if (timer.unref) timer.unref();
      this.timers.set(id, timer);
    });
    proc.on('phone', () => this.m.emit('rust', id));
    proc.on('exit', () => {
      clearInterval(this.timers.get(id));
      this.timers.delete(id);
      const connection = this.connections.get(id);
      this.connections.delete(id);
      if (connection) connection.stop().catch(() => {});
      this.links.delete(id);
      this.guests.delete(id);
      this.map.forget(id);
      this.closePage(id);
      this.m.emit('rust', id);
    });
    this.openPage(id, log).finally(() => {
      if (this.m.processes.get(id) === proc && proc.child) this.connect(id, log);
    });
  }

  /** Once the world is up: reach the app's plugin, then set what only a running server can be told. */
  async afterStart(id, proc, log) {
    if (this.pluginsOn(id)) await this.link(id, proc, log);
    await this.rules.applyEvents(id);
    if (this.linked(id)) await this.plugins.finishPending(id);
    await this.rules.refresh(id).catch(() => {});
    // Drawn once per map, so the Map tab and the invite page have it ready.
    if (!this.map.saved(id)) await this.map.draw(id).catch((err) => log(`Map picture: ${err.message}`));
    await this.pace(id);
    proc.on('players', () => this.pace(id).catch(() => {}));
    await this.buildPaths(id, proc, log);
    await this.freeBuildMemory(id, proc, log);
  }

  /**
   * On a new island Rust first works out where its characters can walk. Until
   * that is done there is nobody at any landmark on land: no scientists, no
   * guards. It does a little per round, so the slow pace of an empty server
   * holds it up (a 4500 island: 11 minutes instead of 7, on 4 cores). This
   * lets it work at full speed, and reports on it.
   */
  async buildPaths(id, proc, log, { every = 5000, longest = 60 * 60000 } = {}) {
    const look = async () => pathsBuilt(await this.m.rcon(id, 'rustnav.navmeshstats').catch(() => ''));
    const here = () => this.m.processes.get(id) === proc && this.m.isRunning(id);
    let part = await look();
    if (part === null || part >= 1) return;
    const started = Date.now();
    let told = 0;
    log('Working out where scientists and guards can walk on this new island. They come to the landmarks when that is done. You can play already.');
    this.building.add(id);
    try {
      await this.pace(id); // and again whenever somebody comes or goes
      while (here() && part !== null && part < 1 && Date.now() - started < longest) {
        await new Promise((resolve) => setTimeout(resolve, every));
        part = await look();
        const quarter = Math.floor((part || 0) * 4);
        if (quarter > told && quarter < 4) { told = quarter; log(`Paths for scientists and guards: ${quarter * 25} % done.`); }
      }
    } finally {
      this.building.delete(id);
      if (here()) await this.pace(id).catch(() => {});
    }
    if (here() && part >= 1) log('The paths are done. Scientists and guards are on their way to the landmarks.');
  }

  /**
   * Building a map leaves 0.6 to 0.8 GB behind that Rust only gives back when it
   * starts again (measured at sizes 2500 and 3500). On a computer that also does
   * other work that is worth one restart, as long as nobody is on yet.
   */
  async freeBuildMemory(id, proc, log) {
    if (!this.m.remote || !proc.newWorld || this.m.players(id).length || !this.m.isRunning(id)) return;
    log('The map is built. Restarting once, which frees the memory that building it took.');
    proc.restartRequested = true;
    await proc.stop();
  }

  /**
   * On a computer that also does other work, an empty island runs slowly: that
   * takes less than half the processor time. Full speed is back the moment
   * someone connects, long before they are in.
   */
  async pace(id) {
    if (!this.m.isRunning(id)) return;
    const building = this.building.has(id);
    const empty = !this.m.players(id).length;
    // Milliseconds per round for the paths. Rust's own 1 is meant for a server full of people.
    if (building || this.hurried.has(id)) {
      await this.m.rcon(id, `rustnav.collectbudgetms ${!building ? 1 : empty ? 10 : 3}`);
      if (building) this.hurried.add(id); else this.hurried.delete(id);
    }
    if (!this.m.remote) return;
    const full = Number(cfg.readServerCfg(this.serverCfg(id))['fps.limit']) || NORMAL_FPS;
    await this.m.rcon(id, `fps.limit ${!empty ? full : building ? NORMAL_FPS : Math.min(QUIET_FPS, full)}`);
  }

  /** True while the server is slowed down because nobody is there. */
  resting(id) {
    return Boolean(this.m.remote) && !this.m.players(id).length;
  }

  // ---------- plugins ----------

  pluginsOn(id) {
    return this.options(id).plugins === true;
  }

  /** True while the app's own plugin answers. */
  linked(id) {
    return Boolean((this.links.get(id) || {}).ok) && this.m.isRunning(id);
  }

  async link(id, proc, log) {
    const set = (value) => {
      this.links.set(id, value);
      this.m.emit('rust', id);
    };
    const version = await this.m.rcon(id, 'c.version').catch(() => '');
    if (!/Carbon/i.test(version)) {
      const problem = 'Plugins did not load this time. This happens for a few hours after a Rust update, until the plugin loader is updated too. The server runs without them; restart it later to try again.';
      log(problem);
      return set({ ok: false, problem });
    }
    let last = 'no answer';
    // Plugins are still being prepared when the world is ready.
    for (let i = 0; i < 40 && proc.child && this.m.isRunning(id); i += 1) {
      try {
        const state = await this.ask(id, 'state');
        if (state.ready) return set({ ok: true, version: state.version, loader: (version.match(/[\d.]+/) || [])[0] || null });
      } catch (err) {
        last = err.message;
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    const problem = `The app's own plugin did not start (${last}). Plugins work, but the live map, inventories and gather rates do not.`;
    log(problem);
    return set({ ok: false, problem });
  }

  /** Ask the app's plugin something. Both sides speak JSON; the question goes as base64 so nothing in it needs quoting. */
  async ask(id, command, args = null) {
    const text = await this.m.rcon(id, `ezhost.${command}${args ? ` ${Buffer.from(JSON.stringify(args)).toString('base64')}` : ''}`);
    let reply;
    try {
      reply = JSON.parse(text);
    } catch {
      throw new Error('The app\'s plugin did not answer');
    }
    if (!reply.ok) throw new Error(reply.error || 'That did not work');
    return reply.data;
  }

  needsLink(id) {
    if (this.linked(id)) return;
    if (!this.m.isRunning(id)) throw new Error('Start the server first');
    throw new Error(this.pluginsOn(id) ? 'Plugins are still loading. Try again in a moment.' : 'This needs plugins. Turn them on on the Plugins tab and restart the server.');
  }

  /** Friends list and rates for the app's plugin, taken over at once when the server runs. */
  async pushCompanion(id) {
    if (!this.pluginsOn(id)) return;
    carbon.writeCompanionSettings(this.m.serverDir(id), companionSettings(this.options(id)));
    if (this.linked(id)) await this.ask(id, 'reload');
  }

  async setPlugins(id, enabled) {
    await this.setOptions(id, { plugins: Boolean(enabled) });
    if (enabled) carbon.prepare(this.m.serverDir(id), companionSettings(this.options(id)));
    await this.m.audit(id, enabled ? 'Turned plugins on' : 'Turned plugins off');
    this.m.emit('rust', id);
    return this.pluginStatus(id);
  }

  pluginStatus(id) {
    const link = this.links.get(id) || null;
    const enabled = this.pluginsOn(id);
    const running = this.m.isRunning(id);
    return { enabled, running, linked: this.linked(id), loading: running && enabled && !link, problem: link && !link.ok ? link.problem : null, loader: link ? link.loader || null : null, needsRestart: running && enabled !== Boolean(link || this.m.processes.get(id).args.includes('-carbon.scriptdir')) };
  }

  /** The app's plugin turned someone away at the door, or let in someone who used the invite page. */
  async onCompanion(id, { what, id: steamId, name }) {
    if (!cfg.STEAM_ID.test(String(steamId))) return;
    if (what === 'refused') this.noteRefused(id, { steamId, name });
    if (what === 'invited') await this.addFriend(id, { steamId, name }, 'opened your invite link and is now on your friends list.');
  }

  async addFriend(id, { steamId, name }, why) {
    const { friends = [] } = this.options(id);
    if (!friends.some((f) => f.steamId === steamId)) {
      await this.setOptions(id, { friends: [...friends, { steamId, name }] });
      await this.pushCompanion(id);
    }
    const refused = this.refused.get(id);
    if (refused) refused.delete(steamId);
    this.m.emit('console', id, { text: `${name} ${why}`, stream: 'system' });
    this.m.emit('whitelist', id, this.whitelistStatus(id));
  }

  // ---------- the invite page ----------

  async openPage(id, log = () => {}) {
    this.closePage(id);
    let { invite } = this.options(id);
    if (!invite || !invite.token) {
      invite = { enabled: invite ? invite.enabled !== false : !this.m.remote, token: newToken() };
      await this.setOptions(id, { invite });
    }
    if (!invite.enabled) return null;
    const page = new InviteServer({ port: Number(this.m.readConfig(id).port), token: invite.token, describe: () => this.describePage(id), onJoin: (ip) => this.onInvitePressed(id, ip) });
    try {
      await page.start();
    } catch (err) {
      log(`The invite page could not open (${err.code === 'EADDRINUSE' ? 'another program uses that port' : err.message}). Friends can still join with the address.`);
      return null;
    }
    this.pages.set(id, page);
    return page;
  }

  closePage(id) {
    const page = this.pages.get(id);
    this.pages.delete(id);
    if (page) page.stop();
  }

  describePage(id) {
    const { hostname, description, maxPlayers } = this.settings(id);
    const saved = this.map.saved(id);
    return {
      name: hostname,
      description,
      maxPlayers,
      status: this.m.isRunning(id) ? 'running' : 'starting',
      players: this.m.players(id),
      picture: saved ? this.map.files(id).picture : null,
      zoom: saved ? this.map.seaZoom(saved) : 1,
    };
  }

  /** Someone with the link is about to connect from this address: let one new person in from there. */
  async onInvitePressed(id, ip) {
    const connection = this.connections.get(id);
    if (connection) connection.confirmWeb(ip);
    if (this.options(id).friendsOnly === false) return;
    if (this.linked(id)) {
      await this.ask(id, 'invite', { ip, minutes: INVITE_MINUTES });
      return;
    }
    if (!this.guests.has(id)) this.guests.set(id, new Map());
    this.guests.get(id).set(ip, Date.now() + INVITE_MINUTES * 60000);
  }

  /** Without plugins the app checks people after they join. True once per press of the Join button. */
  usedInvite(id, ip) {
    const guests = this.guests.get(id);
    const until = guests && guests.get(ip);
    if (!until) return false;
    guests.delete(ip);
    return until > Date.now();
  }

  inviteInfo(id) {
    const { invite } = this.options(id);
    const port = Number(this.m.readConfig(id).port);
    const connection = (this.connections.get(id) || {}).state || {};
    const link = (host) => (host && invite && invite.token ? `http://${host}:${port}/${invite.token}` : null);
    const enabled = !invite || invite.enabled !== false;
    return {
      enabled,
      live: this.pages.has(id),
      // Whether the page's port was opened by the router, or somebody has used it from outside.
      reachable: Boolean(connection.web),
      url: enabled ? link(connection.publicIp) : null,
      home: enabled ? link((lanAddresses()[0] || {}).address) : null,
      here: enabled ? link('localhost') : null,
      steam: connection.address ? joinLink(connection.address) : null,
    };
  }

  /** Turn the page on or off, or make a new link so the old one stops working. */
  async setInvite(id, { enabled, renew = false } = {}) {
    const before = this.options(id).invite || {};
    const invite = { enabled: enabled === undefined ? before.enabled !== false : Boolean(enabled), token: renew || !before.token ? newToken() : before.token };
    await this.setOptions(id, { invite });
    const proc = this.m.processes.get(id);
    if (proc && proc.child) {
      if (invite.enabled) await this.openPage(id);
      else this.closePage(id);
    }
    this.m.emit('rust', id);
    return this.inviteInfo(id);
  }

  /** Rust's monthly update starts a new map. Say so, or it looks like the world was lost. */
  async noteVersion(id, log) {
    const [latest] = this.saves(id);
    if (!latest) return;
    const before = this.options(id).saveVersion;
    if (before && latest.version > before) log('This Rust update uses a new save format, so the server started on a fresh map. The big monthly Rust updates do this; nothing is wrong with your server.');
    if (before !== latest.version) await this.setOptions(id, { saveVersion: latest.version });
  }

  // ---------- how friends connect ----------

  connect(id, log = () => {}) {
    const config = this.m.readConfig(id);
    const port = Number(config.port);
    const connection = new RustConnection({
      id,
      port,
      // The second port only matters for the public server list.
      extraPorts: config.rust.listed ? [port + 1] : [],
      webPort: this.pages.has(id) ? port : null,
      phonePort: config.rust.phone ? phonePort(port) : null,
      auto: config.rust.openPort !== false,
      confirmedIp: config.rust.confirmedIp || null,
      log,
      onChange: () => this.m.emit('rust', id),
    });
    this.connections.set(id, connection);
    connection.start().catch(() => {});
    return connection;
  }

  /** Everything the "How friends join" card shows. */
  async joinInfo(id) {
    const config = this.m.readConfig(id);
    const port = Number(config.port);
    const connection = this.connections.get(id);
    const tailscale = tailscaleAddress();
    return {
      port,
      local: `localhost:${port}`,
      tailscale: tailscale ? `${tailscale}:${port}` : null,
      gamePorts: this.m.gamePorts(),
      lan: lanAddresses().map(({ adapter, address }) => ({ adapter, address: `${address}:${port}` })),
      openPort: config.rust.openPort !== false,
      listed: Boolean(config.rust.listed),
      running: this.running(id),
      connection: connection ? connection.state : null,
      invite: this.inviteInfo(id),
      phone: await this.phoneInfo(id),
      linked: this.linked(id),
      firewall: await firewallStatus(this.exe()),
    };
  }

  /** The Rust+ phone app. The game's own service tests the port at every start and says when it cannot get in. */
  async phoneInfo(id) {
    const { rust, port } = this.m.readConfig(id);
    const proc = this.m.processes.get(id);
    const on = rust.phone === true;
    const problem = Boolean(on && proc && proc.child && proc.phoneProblem);
    // "not enabled" without a problem means it is still signing in with the game's own service.
    const ready = on && !problem && this.m.isRunning(id) && !/not enabled/i.test(await this.m.rcon(id, 'app.info').catch(() => 'not enabled'));
    return { on, port: phonePort(port), problem, ready };
  }

  /** Let the game test the phone port again, for example after opening it on the router. */
  async retryPhone(id) {
    if (!this.m.isRunning(id)) throw new Error('Start the server first');
    const proc = this.m.processes.get(id);
    proc.phoneProblem = false;
    await this.m.rcon(id, 'app.retry_initialize true');
    let info = await this.phoneInfo(id);
    for (let i = 0; i < 15 && !info.problem && !info.ready; i += 1) {
      await new Promise((r) => setTimeout(r, 1000));
      info = await this.phoneInfo(id);
    }
    this.m.emit('rust', id);
    return info;
  }

  /** Look at the router again, for example after opening the port by hand. */
  async recheck(id) {
    const connection = this.connections.get(id);
    if (!connection) throw new Error('Start the server first');
    await connection.check();
    return this.joinInfo(id);
  }

  allowFirewall() {
    if (!fs.existsSync(this.exe())) throw new Error('Wait until the Rust server is installed');
    return allowThroughFirewall(this.exe());
  }

  // ---------- players ----------

  playersFile(id) {
    return path.join(this.m.serverDir(id), '.selfhost', 'rust-players.json');
  }

  /** Everyone who has joined: { steamId: { name, lastSeen } }. Rust locks its own player files while it runs. */
  knownPlayers(id) {
    try {
      return JSON.parse(fs.readFileSync(this.playersFile(id), 'utf8'));
    } catch {
      return {};
    }
  }

  remember(id, players) {
    if (!players.length) return;
    const known = this.knownPlayers(id);
    for (const p of players) known[p.steamId] = { ...known[p.steamId], name: p.name || (known[p.steamId] || {}).name || '', lastSeen: Date.now() };
    fs.mkdirSync(path.dirname(this.playersFile(id)), { recursive: true });
    fs.writeFileSync(this.playersFile(id), JSON.stringify(known, null, 2));
  }

  /** The person at this PC is the host: they connect through "localhost" or this PC's own address. */
  /** Whether this player is the owner: on this PC, or (when the servers run on another computer) at home with it. */
  isOwner(id, ip) {
    if (ip === '127.0.0.1' || ip === '::1' || lanAddresses().some((a) => a.address === ip)) return true;
    // Some routers show everybody from outside as the router itself, so that address proves nothing.
    const { gateway } = (this.connections.get(id) || {}).state || {};
    return this.m.remote && ip !== gateway && isNeighbour(ip);
  }

  isAllowed(id, steamId) {
    const { friendsOnly, friends = [] } = this.options(id);
    return friendsOnly === false || friends.some((f) => f.steamId === steamId);
  }

  async onJoined(id, player) {
    if (player.ip && !isPrivate(player.ip)) {
      const connection = this.connections.get(id);
      if (connection && connection.confirm(player.ip)) await this.setOptions(id, { confirmedIp: connection.confirmedIp });
    }
    if (player.ip && this.isOwner(id, player.ip)) await this.welcomeHost(id, player);
    if (!this.isAllowed(id, player.steamId)) {
      if (!this.usedInvite(id, player.ip)) return this.turnAway(id, player);
      await this.addFriend(id, player, 'opened your invite link and is now on your friends list.');
    }
    this.remember(id, [player]);
    const refused = this.refused.get(id);
    if (refused && refused.delete(player.steamId)) this.m.emit('whitelist', id, this.whitelistStatus(id));
  }

  /** First time the owner joins: put them on the list, and make them admin if nobody is yet. */
  async welcomeHost(id, { steamId, name }) {
    const options = this.options(id);
    if (options.host) return;
    const host = { steamId, name };
    await this.setOptions(id, { host, friends: [...(options.friends || []).filter((f) => f.steamId !== steamId), host] });
    await this.pushCompanion(id);
    if (!cfg.readUsers(this.cfgDir(id)).some((u) => u.group === 'owner')) {
      await this.m.rcon(id, `ownerid ${steamId} ${cfg.quote(name, 60)} "EZ Host"`);
      this.m.emit('console', id, { text: `${name} is playing ${this.m.remote ? 'from your home network' : 'on this PC'}, so they are now this server's admin. Reconnect once for it to work.`, stream: 'system' });
    }
    this.m.emit('whitelist', id, this.whitelistStatus(id));
  }

  noteRefused(id, { steamId, name }) {
    if (!this.refused.has(id)) this.refused.set(id, new Map());
    this.refused.get(id).set(steamId, { steamId, name, at: Date.now() });
    this.m.emit('console', id, { text: `${name} tried to join and is not on your friends list. Open Players to let them in.`, stream: 'system' });
    this.m.emit('whitelist', id, { ...this.whitelistStatus(id), justRefused: name });
  }

  async turnAway(id, { steamId, name }) {
    this.noteRefused(id, { steamId, name });
    await this.m.rcon(id, `kick ${steamId} "This server is for friends only. Ask the host to add you."`);
  }

  /** Who is online, from the server itself. Also catches anyone the console line was missed for. */
  async syncOnline(id) {
    const proc = this.m.processes.get(id);
    const list = this.parsePlayers(await this.m.rcon(id, 'playerlist'));
    if (!proc) return [];
    const before = new Set(proc.roster.keys());
    proc.setRoster(list);
    for (const p of list) if (!before.has(p.steamId) || !this.isAllowed(id, p.steamId)) await this.onJoined(id, p);
    this.remember(id, list.filter((p) => this.isAllowed(id, p.steamId)));
    return [...proc.players];
  }

  parsePlayers(text) {
    let rows;
    try {
      rows = JSON.parse(text);
    } catch {
      throw new Error('The server gave an unexpected answer');
    }
    return rows.filter((r) => cfg.STEAM_ID.test(String(r.SteamID))).map((r) => ({
      steamId: String(r.SteamID),
      name: String(r.DisplayName || ''),
      ip: String(r.Address || '').replace(/:\d+$/, ''),
      ping: Number(r.Ping) || 0,
      health: Math.round(Number(r.Health) || 0),
      connectedSeconds: Number(r.ConnectedSeconds) || 0,
    }));
  }

  listPlayers(id) {
    const proc = this.m.processes.get(id);
    const roster = (proc && proc.child && proc.roster) || new Map();
    const users = cfg.readUsers(this.cfgDir(id));
    const known = this.knownPlayers(id);
    const { friends = [], host } = this.options(id);
    const ids = new Set([...roster.keys(), ...Object.keys(known), ...friends.map((f) => f.steamId), ...users.map((u) => u.steamId)]);
    const group = (steamId) => (users.find((u) => u.steamId === steamId && u.group !== 'banned') || {}).group || null;
    return [...ids].map((steamId) => {
      const live = roster.get(steamId);
      const friend = friends.find((f) => f.steamId === steamId);
      const role = group(steamId);
      return {
        uuid: `rust:${steamId}`,
        steamId,
        name: (live && live.name) || (known[steamId] || {}).name || (friend && friend.name) || (users.find((u) => u.steamId === steamId) || {}).name || steamId,
        online: Boolean(live),
        op: role === 'owner',
        role,
        banned: users.some((u) => u.steamId === steamId && u.group === 'banned'),
        whitelisted: Boolean(friend),
        isHost: Boolean(host && host.steamId === steamId),
        avatar: this.avatars.get(steamId),
        lastPlayed: (known[steamId] || {}).lastSeen || null,
        hasData: false,
        ping: live ? live.ping : null,
        health: live ? live.health : null,
        connectedSeconds: live ? live.connectedSeconds : null,
      };
    }).sort((a, b) => b.online - a.online || (b.lastPlayed || 0) - (a.lastPlayed || 0) || a.name.localeCompare(b.name));
  }

  /** Everything about one player. Inventory, food and position need the app's plugin. */
  async player(id, player) {
    const steamId = String(player).replace(/^rust:/, '');
    const found = this.listPlayers(id).find((p) => p.steamId === steamId);
    if (!found) throw new Error('Player not found');
    const out = { ...found, linked: this.linked(id), pluginsOn: this.pluginsOn(id), live: null, note: null };
    if (!out.linked) return out;
    try {
      const { player: where, ...rest } = await this.ask(id, 'player', { id: steamId });
      out.live = { ...where, ...rest };
    } catch (err) {
      out.note = err.message;
    }
    return out;
  }

  /** Add names and pictures the app knows to players from the live map. */
  async dress(id, players) {
    const { host } = this.options(id);
    return players.map((p) => ({ ...p, isHost: Boolean(host && host.steamId === p.id), avatar: this.avatars.get(p.id) }));
  }

  async playerAction(id, player, action, args = {}) {
    const steamId = String(player).replace(/^rust:/, '');
    if (!cfg.STEAM_ID.test(steamId)) throw new Error('Player not found');
    const found = this.listPlayers(id).find((p) => p.steamId === steamId);
    const name = (found && found.name) || steamId;
    const live = this.m.isRunning(id);
    const target = () => {
      const other = String(args.target || '').replace(/^rust:/, '');
      if (!cfg.STEAM_ID.test(other)) throw new Error('Choose the other player');
      return other;
    };
    const change = async (group, commands) => {
      if (this.running(id) && !live) throw new Error('Wait until the server has finished starting');
      if (!live) return cfg.setUser(this.cfgDir(id), { steamId, name, group });
      const out = [];
      for (const command of commands) out.push(await this.m.rcon(id, command));
      return out.join('\n');
    };
    const label = cfg.quote(name, 60);
    switch (action) {
      case 'op': return change('owner', [`removemoderator ${steamId}`, `ownerid ${steamId} ${label} "EZ Host"`]);
      case 'moderator': return change('moderator', [`removeowner ${steamId}`, `moderatorid ${steamId} ${label} "EZ Host"`]);
      case 'deop': return change(null, [`removeowner ${steamId}`, `removemoderator ${steamId}`]);
      // Rust only keeps bans in memory until it writes its settings, so do that right away. "banid" also kicks.
      case 'ban': return change('banned', [`banid ${steamId} ${label} "Banned by the host"`, 'server.writecfg']);
      case 'pardon': return change(null, [`unban ${steamId}`, 'server.writecfg']);
      default:
    }
    if (!live) throw new Error('Start the server first');
    if (COMPANION_ACTIONS.includes(action)) {
      this.needsLink(id);
      return this.ask(id, 'do', { ...args, action, id: steamId, ...(action === 'teleport-to' ? { target: target() } : {}) });
    }
    // These also work on someone who is asleep in the world.
    if (this.linked(id) && ['give', 'tp-to', 'tp-from'].includes(action)) {
      if (action === 'give') return this.ask(id, 'do', { action: 'give', id: steamId, item: String(args.item || ''), count: whole(args.count, 1, 100000, 1) });
      const [who, where] = action === 'tp-to' ? [steamId, target()] : [target(), steamId];
      return this.ask(id, 'do', { action: 'teleport-to', id: who, target: where });
    }
    if (!found || !found.online) throw new Error(`${name} needs to be online for that`);
    switch (action) {
      case 'kick': return this.m.rcon(id, `kick ${steamId} "Kicked by the host"`);
      case 'kill': return this.m.rcon(id, `killplayer ${steamId}`);
      case 'tp-to': return this.m.rcon(id, `teleport ${steamId} ${target()}`);
      case 'tp-from': return this.m.rcon(id, `teleport ${target()} ${steamId}`);
      case 'give': {
        const item = this.items().find((i) => i.id === String(args.item || '').trim());
        if (!item) throw new Error('Pick an item from the list');
        const count = whole(args.count, 1, 100000, 1);
        const out = await this.m.rcon(id, `inventory.giveto ${steamId} ${item.id} ${count}`);
        if (/Couldn't|Invalid/i.test(out)) throw new Error(out);
        return out;
      }
      default:
        throw new Error('That action is not available in Rust');
    }
  }

  presets() {
    return PRESETS.map(({ id, name, tag, about }) => ({ id, name, tag: tag || null, about }));
  }

  /** Vehicles, animals and enemies that can be placed: [{ id, name, group, alive }]. */
  vehicles() {
    return [...VEHICLES, ...CREATURES].map(({ id, name, group, alive }) => ({ id, name, group, alive: Boolean(alive) }));
  }

  /** Something done from the live map, at a spot or to a thing on it. */
  async mapAction(id, action, args = {}) {
    this.needsLink(id);
    const spot = { x: Number(args.x), z: Number(args.z) };
    const steamId = String(args.player || '').replace(/^rust:/, '');
    this.map.forget(id);
    switch (action) {
      case 'teleport': return this.ask(id, 'do', { action: 'teleport', id: steamId, ...spot });
      case 'airdrop': return this.ask(id, 'do', { action: 'airdrop', ...spot });
      case 'spawn': {
        const thing = [...VEHICLES, ...CREATURES].find((v) => v.id === args.vehicle);
        if (!thing) throw new Error('Pick something from the list');
        const kind = thing.alive ? { alive: true, count: whole(args.count, 1, 20, 1) } : { fuel: 100 };
        return this.ask(id, 'do', { action: 'spawn', prefab: thing.prefab, ...kind, ...(steamId ? { id: steamId } : spot) });
      }
      case 'remove': return this.ask(id, 'do', { action: 'remove', entity: String(args.entity) });
      default: throw new Error('Unknown action');
    }
  }

  /** Items that can be given, from the server's own files: [{ id, name, mod }]. */
  items() {
    if (this.itemCache) return this.itemCache;
    const dir = path.join(this.installDir, 'Bundles', 'items');
    const out = [];
    for (const file of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      if (!file.endsWith('.json')) continue;
      try {
        const item = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        if (item.shortname && item.Name) out.push({ id: item.shortname, name: item.Name, mod: item.Category || null });
      } catch {
        // one unreadable item must not hide the rest
      }
    }
    if (out.length) this.itemCache = out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  // ---------- friends list (Rust has no whitelist of its own, so the app does it) ----------

  whitelistStatus(id) {
    const { friendsOnly, friends = [], host } = this.options(id);
    const listed = new Set(friends.map((f) => f.steamId));
    const known = this.knownPlayers(id);
    return {
      game: 'rust',
      enabled: friendsOnly !== false,
      players: friends.map((f) => ({ uuid: `rust:${f.steamId}`, steamId: f.steamId, name: (known[f.steamId] || {}).name || f.name || f.steamId, isHost: Boolean(host && host.steamId === f.steamId), avatar: this.avatars.get(f.steamId) })),
      refused: [...(this.refused.get(id) || new Map()).values()].filter((r) => !listed.has(r.steamId)).map(({ steamId, name }) => ({ steamId, name, avatar: this.avatars.get(steamId) })),
    };
  }

  async setWhitelistEnabled(id, enabled) {
    await this.setOptions(id, { friendsOnly: Boolean(enabled) });
    await this.pushCompanion(id);
    if (enabled && this.m.isRunning(id)) await this.syncOnline(id);
  }

  /** Add someone by Steam profile link or ID, or from the "tried to join" list. */
  async whitelistAdd(id, input) {
    const waiting = this.refused.get(id) || new Map();
    const account = waiting.get(String(input).trim()) || (await findAccount(input));
    const { steamId, name } = account;
    const { friends = [] } = this.options(id);
    await this.setOptions(id, { friends: [...friends.filter((f) => f.steamId !== steamId), { steamId, name }] });
    waiting.delete(steamId);
    await this.pushCompanion(id);
    return { steamId, name };
  }

  async whitelistRemove(id, input) {
    const steamId = String(input).replace(/^rust:/, '');
    const { friends = [] } = this.options(id);
    await this.setOptions(id, { friends: friends.filter((f) => f.steamId !== steamId) });
    await this.pushCompanion(id);
    if (this.m.isRunning(id)) await this.syncOnline(id);
  }

  denyJoiner(id, steamId) {
    const waiting = this.refused.get(id);
    if (waiting) waiting.delete(String(steamId));
  }

  // ---------- actions for everyone ----------

  async serverAction(id, action, args = {}) {
    if (!this.m.isRunning(id)) throw new Error('Start the server first');
    switch (action) {
      case 'message': {
        const text = cfg.plain(args.text, 200);
        if (!text) throw new Error('Type a message');
        return this.m.rcon(id, `say ${text}`);
      }
      case 'save': return this.m.rcon(id, 'server.save');
      case 'day': return this.m.rcon(id, 'env.time 9');
      case 'night': return this.m.rcon(id, 'env.time 21');
      case 'freeze-time': return this.m.rcon(id, `env.progresstime ${args.on ? 'false' : 'true'}`);
      case 'weather': {
        if (!SCENES.some(([scene]) => scene === args.scene)) return this.m.rcon(id, 'weather.reset');
        return this.m.rcon(id, `weather.load ${args.scene}`);
      }
      case 'christmas': return this.m.rcon(id, 'xmas.refill');
      default:
        if (!Object.hasOwn(SEND, action)) throw new Error('Unknown action');
        return this.send(id, SEND[action]);
    }
  }

  /**
   * Starts an event and looks whether it really came. The commands made for this
   * (heli.call, supply.call, spawn.ch47event, bradley.quickrespawn) only work for an admin in the
   * game and say nothing when they do not.
   */
  async send(id, { spawn, run, event, schedule, look, full, none }) {
    const count = async () => parseEntities(await this.m.rcon(id, `entity.find_entity ${look}`), 'event').length;
    const before = await count();
    if (event) {
      const start = () => this.m.rcon(id, `eventschedule.triggerevent ${event}`);
      // An event that is set to "Never" is unknown until it is switched on for a moment.
      if (/Unknown event/.test(String(await start()))) {
        await this.m.rcon(id, `events.set_event_enabled ${schedule} true`);
        try {
          await start();
        } finally {
          await this.m.rcon(id, `events.set_event_enabled ${schedule} false`);
        }
      }
    } else await this.m.rcon(id, run || `entity.spawn ${spawn} 0,0,0 0,0,1`);
    this.map.forget(id);
    for (let i = 0; i < 6; i++) {
      if (await count() > before) return true;
      await sleep(500);
    }
    throw new Error((before ? full : none) || 'Rust did not send it this time. Try again in a minute.');
  }

  async framerate(id) {
    try {
      return Math.round(Number(JSON.parse(await this.m.rcon(id, 'serverinfo')).Framerate)) || null;
    } catch {
      return null;
    }
  }

  /** What would make this server run better: { checks, fpsLimit }. */
  async advice(id) {
    const { worldSize, maxPlayers } = this.options(id);
    const now = this.m.isRunning(id) ? await this.m.rcon(id, 'serverinfo').then(JSON.parse).catch(() => ({})) : {};
    const limit = (await this.rules.view(id)).groups.flatMap((g) => g.options).find((o) => o.key === 'fps.limit');
    return {
      rust: true,
      checks: rustAdvice({
        totalMb: Math.round(os.totalmem() / 1048576),
        // On a computer that only serves, what counts is what its other programs leave over.
        freeMb: this.m.remote ? freeMemoryMb() : null,
        running: this.m.isRunning(id),
        serverMb: memoryForMap(worldSize),
        worldSize: Number(worldSize),
        players: Number(maxPlayers) || 10,
        fpsLimit: Number(limit ? limit.value : 240),
        fps: Number.isFinite(now.Framerate) && now.Uptime > 120 && !this.resting(id) ? Math.round(now.Framerate) : null,
        entities: Number.isFinite(now.EntityCount) ? now.EntityCount : null,
        uptimeSeconds: Number(now.Uptime) || 0,
        freeDiskGb: await this.freeDiskGb(),
        dailyRestart: this.m.listTasks(id).some((t) => t.enabled && ['restart', 'new-map'].includes(t.type) && (t.type === 'restart' || t.frequency === 'daily')),
      }),
    };
  }

  /** Limit how hard the server works. Not a rule of the game, so a preset stays "in use". */
  async calmDown(id) {
    const { preset } = this.options(id);
    await this.rules.save(id, { 'fps.limit': CALM_FPS });
    await this.setOptions(id, { preset: preset || null });
  }

  // ---------- settings ----------

  settings(id) {
    const config = this.m.readConfig(id);
    const file = cfg.readServerCfg(this.serverCfg(id));
    const mode = file['server.gamemode'] || 'vanilla';
    return {
      hostname: file['server.hostname'] || config.name,
      description: (file['server.description'] || '').replace(/\\n/g, '\n'),
      maxPlayers: config.rust.maxPlayers,
      pve: onOff(file['server.pve'], false),
      decay: file['decay.scale'] === undefined || Number(file['decay.scale']) > 0,
      radiation: onOff(file['server.radiation'], true),
      events: onOff(file['server.events'], true),
      gameMode: mode,
      port: Number(config.port),
      openPort: config.rust.openPort !== false,
      listed: Boolean(config.rust.listed),
      phone: config.rust.phone === true,
      phonePort: phonePort(config.port),
      headerImage: file['server.headerimage'] || '',
      url: file['server.url'] || '',
      worldSize: config.rust.worldSize,
      seed: config.rust.seed,
      customMap: config.rust.customMap || null,
      plugins: this.pluginsOn(id),
      hasWorld: this.saves(id).length > 0,
    };
  }

  /** Write the settings Rust reads from server.cfg. Returns what was changed (null: back to the default). */
  writeSettings(id, values) {
    const patch = {};
    if (typeof values.hostname === 'string' && cfg.plain(values.hostname)) patch['server.hostname'] = cfg.plain(values.hostname, 64);
    if (typeof values.description === 'string') patch['server.description'] = values.description.trim() ? values.description.trim().split(/\r?\n/).map((l) => cfg.plain(l, 1000)).join('\\n').slice(0, 1000).replace(/\\$/, '') : null;
    for (const [field, name, label] of [['headerImage', 'server.headerimage', 'banner picture'], ['url', 'server.url', 'website']]) {
      if (typeof values[field] !== 'string') continue;
      const link = cfg.plain(values[field], 400);
      if (link && !/^https?:\/\/[^\s]+$/i.test(link)) throw new Error(`The link for the ${label} has to start with https://`);
      patch[name] = link || null;
    }
    if (typeof values.pve === 'boolean') patch['server.pve'] = String(values.pve);
    if (typeof values.decay === 'boolean') {
      // Without decay, upkeep would still use up materials, so both go together.
      patch['decay.scale'] = values.decay ? null : '0';
      patch['decay.upkeep'] = values.decay ? null : 'false';
    }
    if (typeof values.radiation === 'boolean') patch['server.radiation'] = String(values.radiation);
    if (typeof values.events === 'boolean') patch['server.events'] = String(values.events);
    if (GAME_MODES.includes(values.gameMode)) patch['server.gamemode'] = values.gameMode === 'vanilla' ? null : values.gameMode;
    if (Object.keys(patch).length) cfg.writeServerCfg(this.serverCfg(id), patch);
    return patch;
  }

  /** Save settings. Most take effect at once on a running server; `needsRestart` says when one does not. */
  async saveSettings(id, values = {}) {
    if (this.running(id) && !this.m.isRunning(id)) throw new Error('Wait until the server has finished starting');
    const before = this.settings(id);
    const port = whole(values.port, 1024, 65000, before.port);
    if (port !== before.port) {
      const clash = this.m.list().find((s) => s.id !== id && s.game === 'rust' && Math.abs(Number(s.port) - port) < 3);
      if (clash) throw new Error(`"${clash.name}" already uses a port that close. Pick one at least 3 apart.`);
      await this.m.updateConfig(id, { port });
    }
    const patch = this.writeSettings(id, values);
    const maxPlayers = whole(values.maxPlayers, 1, 200, before.maxPlayers);
    await this.setOptions(id, {
      maxPlayers,
      ...(typeof values.openPort === 'boolean' ? { openPort: values.openPort } : {}),
      ...(typeof values.listed === 'boolean' ? { listed: values.listed } : {}),
      ...(typeof values.phone === 'boolean' ? { phone: values.phone } : {}),
    });
    if (patch['server.hostname']) await this.m.updateConfig(id, { name: patch['server.hostname'] });
    const after = this.settings(id);
    if (!this.m.isRunning(id)) return after;
    for (const [name, value] of Object.entries({ ...patch, 'server.maxplayers': String(maxPlayers) })) {
      if (name === 'server.gamemode') continue; // only read while starting
      await this.m.rcon(id, `${name} ${cfg.setting(value ?? DEFAULTS[name])}`);
    }
    return { ...after, needsRestart: ['port', 'gameMode', 'openPort', 'listed', 'phone'].some((key) => after[key] !== before[key]) };
  }

  /**
   * A backup holds the world, but the map size and seed live in the app's own
   * settings. Rust starts a new map when they differ, so take them from the save.
   */
  async afterRestore(id) {
    const [save] = this.allSaves(id);
    if (!save || this.saves(id).length) return;
    await this.setOptions(id, { worldSize: save.worldSize, seed: save.seed, customMap: null, saveVersion: save.version });
    await this.m.updateConfig(id, { memoryMb: memoryForMap(save.worldSize), lastStartMs: 0 });
  }

  /** Start over on a new map ("wipe"). Makes a backup first, so it can be undone. */
  async newWorld(id, { worldSize, seed, mapLink, resetBlueprints = false } = {}) {
    if (this.running(id)) throw new Error('Stop the server before starting a new map');
    const map = await this.chooseMap({ worldSize, seed, mapLink }, this.options(id));
    const size = map.worldSize;
    if (this.saves(id).length) await this.m.createBackup(id, 'Before starting a new map');
    for (const name of await fsp.readdir(this.worldDir(id)).catch(() => [])) {
      if (WORLD_FILES.test(name) || (resetBlueprints && BLUEPRINT_FILES.test(name))) await fsp.rm(path.join(this.worldDir(id), name), { force: true });
    }
    await this.setOptions(id, { ...map, saveVersion: null });
    await this.m.updateConfig(id, { memoryMb: memoryForMap(size), lastStartMs: 0 });
    await this.m.audit(id, 'Started a new Rust map', { worldSize: size, resetBlueprints: Boolean(resetBlueprints) });
    return this.settings(id);
  }

  /** Scheduled "start a new map": the same size with a new seed, and the server back up if it was on. */
  async scheduledNewWorld(id, { resetBlueprints = false } = {}) {
    const wasRunning = this.running(id);
    if (wasRunning) await this.m.stop(id);
    const { worldSize, customMap } = this.options(id);
    await this.newWorld(id, { worldSize, mapLink: customMap ? customMap.url : '', resetBlueprints });
    if (wasRunning) await this.m.start(id);
  }

  /** The app is closing: give the ports back to the router. */
  async stopAll() {
    for (const id of [...this.pages.keys()]) this.closePage(id);
    await Promise.all([...this.connections.values()].map((c) => c.stop().catch(() => {})));
    this.connections.clear();
  }
}

module.exports = { RustGame, pathsBuilt, APP_ID, MAP, GAME_MODES, memoryForMap, explainRejection };
