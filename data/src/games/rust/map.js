// The live map of a Rust server: a picture the server draws itself, the landmarks,
// and where everything is right now. With plugins on, the app's own plugin answers;
// without, the game's console commands give players, bases and events.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { vehicleName } = require('./vehicles');

const MARGIN = 500; // pixels of sea on every side of the picture, at any scale
const MAX_PIXELS = 3600;
const ENTITIES_EVERY_MS = 5000;

const POS = '\\(\\s*(-?[\\d.]+),\\s*(-?[\\d.]+),\\s*(-?[\\d.]+)\\s*\\)';
const EVENTS = { cargoship: 'cargo', patrolhelicopter: 'heli', ch47scientists: 'chinook', bradleyapc: 'bradley', supply_drop: 'airdrop', codelockedhackablecrate: 'crate' };

const lines = (text) => String(text).split(/\r?\n/);
const round = (n) => Math.round(Number(n) * 10) / 10;

/** Landmarks from "world.monuments": [{ name, type, x, z }]. */
function parseMonuments(text) {
  const re = new RegExp(`^(\\S+)\\s+(.*?)\\s+assets/.*\\.prefab\\s+${POS}`);
  // The plain list also has things the game does not name on its own map.
  return lines(text).map((l) => l.match(re)).filter((m) => m && m[2] && !/^(Substation|Underground Cave|Cave|Power Substation)$/i.test(m[2]))
    .map((m) => ({ type: m[1], name: m[2].trim(), safe: /outpost|bandit|fishing village|ranch/i.test(m[2]), x: round(m[3]), z: round(m[5]) }));
}

/** Players from "server.playerlistpos". */
function parsePlayers(text) {
  const re = new RegExp(`^(\\d{17})\\s+(.*?)\\s+${POS}\\s+${POS}\\s*$`);
  return lines(text).map((l) => l.match(re)).filter(Boolean).map((m) => ({ id: m[1], name: m[2], online: true, sleeping: false, x: round(m[3]), y: round(m[4]), z: round(m[5]), facing: null }));
}

/** Bases from "server.listtoolcupboards". */
function parseCupboards(text) {
  const re = new RegExp(`^(\\d+)\\s+${POS}\\s*(.*)$`);
  return lines(text).map((l) => l.match(re)).filter(Boolean).map((m) => ({ type: 'base', id: m[1], label: '', owner: '', x: round(m[2]), z: round(m[4]), more: { people: m[5].split(/,\s*/).map((n) => n.trim()).filter(Boolean) } }));
}

/** Positions from "entity.find_entity". */
function parseEntities(text, type) {
  const re = new RegExp(`^sv\\s+(\\d+)\\s.*?${POS}`);
  return lines(text).map((l) => l.match(re)).filter(Boolean).map((m) => ({ type, id: m[1], label: '', owner: '', x: round(m[2]), z: round(m[4]), more: null }));
}

/** The square a spot is in, named like the game does (A0 is the north-west corner). */
function gridName(x, z, size) {
  const across = Math.floor(size / 146.28572 + 0.001);
  const cell = size / across;
  const col = Math.floor((x + size / 2) / cell);
  const row = Math.floor((size / 2 - z) / cell);
  if (col < 0 || row < 0 || col >= across || row >= across) return '';
  let letters = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return `${letters}${row}`;
}

class RustMap {
  constructor(game) {
    this.game = game;
    this.m = game.m;
    this.drawing = new Map(); // id -> promise
    this.entities = new Map(); // id -> { at, list }
  }

  files(id) {
    const dir = path.join(this.m.serverDir(id), '.selfhost');
    return { picture: path.join(dir, 'rust-map.png'), about: path.join(dir, 'rust-map.json') };
  }

  /** The saved picture's details when it still shows the current map, else null. */
  saved(id) {
    const { picture, about } = this.files(id);
    try {
      const info = JSON.parse(fs.readFileSync(about, 'utf8'));
      return info.key === this.game.mapKey(id) && fs.existsSync(picture) ? info : null;
    } catch {
      return null;
    }
  }

  /** How far to zoom in so the island fills a square, without the empty sea around the picture. */
  seaZoom({ worldSize, scale }) {
    return 1 + (2 * MARGIN) / (worldSize * (scale || 1));
  }

  /** Everything the map screen needs once. The picture is only sent when asked for. */
  async info(id, { picture = true } = {}) {
    const running = this.m.isRunning(id);
    let saved = this.saved(id);
    let problem = null;
    if (!saved && running) {
      try {
        saved = await this.draw(id);
      } catch (err) {
        problem = err.message;
      }
    }
    return {
      running,
      linked: running && this.game.linked(id),
      pluginsOn: this.game.pluginsOn(id),
      worldSize: saved ? saved.worldSize : Number(this.game.options(id).worldSize),
      edge: MARGIN / ((saved && saved.scale) || 1), // metres of sea on every side
      monuments: saved ? saved.monuments : [],
      key: saved ? `${saved.key}:${saved.drawnAt}` : null,
      picture: saved && picture ? `data:image/png;base64,${(await fsp.readFile(this.files(id).picture)).toString('base64')}` : null,
      problem,
    };
  }

  /** Let the server draw its map. Takes a few seconds, once per map. */
  draw(id) {
    if (this.drawing.has(id)) return this.drawing.get(id);
    const work = this.drawNow(id).finally(() => this.drawing.delete(id));
    this.drawing.set(id, work);
    return work;
  }

  async drawNow(id) {
    const key = this.game.mapKey(id);
    const size = await this.worldSize(id);
    const scale = Math.max(0.25, Math.min(1, Math.floor(((MAX_PIXELS - 2 * MARGIN) / size) * 100) / 100));
    const reply = await this.m.rcon(id, `world.rendermap ${scale}`, false, { timeoutMs: 120000 });
    const file = (reply.match(/Saved map render to:\s*(.+\.png)/i) || [])[1];
    if (!file) throw new Error(`The server could not draw its map: ${reply.slice(0, 200) || 'no answer'}`);
    const drawn = path.resolve(this.game.installDir, file.trim());
    const monuments = this.game.linked(id)
      ? await this.game.ask(id, 'monuments')
      : parseMonuments(await this.m.rcon(id, 'world.monuments'));
    const { picture, about } = this.files(id);
    await fsp.mkdir(path.dirname(picture), { recursive: true });
    await fsp.copyFile(drawn, picture);
    await fsp.rm(drawn, { force: true });
    const info = { key, worldSize: size, scale, monuments, drawnAt: Date.now() };
    await fsp.writeFile(about, JSON.stringify(info));
    this.m.emit('rust', id);
    return info;
  }

  /** The real size: a custom map brings its own. */
  async worldSize(id) {
    if (this.game.linked(id)) {
      const state = await this.game.ask(id, 'state').catch(() => null);
      if (state && state.world > 0) return state.world;
    }
    const reply = await this.m.rcon(id, 'server.worldsize').catch(() => '');
    return Number((reply.match(/"(\d+)"/) || [])[1]) || Number(this.game.options(id).worldSize);
  }

  /** Where everything is right now. */
  async live(id) {
    if (!this.m.isRunning(id)) return { running: false, players: [], entities: [] };
    const linked = this.game.linked(id);
    const world = linked ? await this.game.ask(id, 'players') : await this.plainPlayers(id);
    const cached = this.entities.get(id);
    let entities = cached && cached.list;
    if (!cached || Date.now() - cached.at > ENTITIES_EVERY_MS * (linked ? 1 : 3)) {
      entities = linked ? await this.game.ask(id, 'entities') : await this.plainEntities(id);
      for (const e of entities) if (e.type === 'vehicle') e.label = vehicleName(e.label);
      this.entities.set(id, { at: Date.now(), list: entities });
    }
    return { running: true, linked, time: world.time, day: world.day, players: await this.game.dress(id, world.players), entities };
  }

  async plainPlayers(id) {
    const players = parsePlayers(await this.m.rcon(id, 'server.playerlistpos'));
    const time = Number((String(await this.m.rcon(id, 'env.time')).match(/"([\d.]+)"/) || [])[1]);
    return { players, time: Number.isFinite(time) ? time : null, day: time > 7 && time < 20 };
  }

  async plainEntities(id) {
    const out = parseCupboards(await this.m.rcon(id, 'server.listtoolcupboards'));
    for (const [prefab, type] of Object.entries(EVENTS)) out.push(...parseEntities(await this.m.rcon(id, `entity.find_entity ${prefab}`), type));
    return out;
  }

  forget(id) {
    this.entities.delete(id);
  }
}

module.exports = { RustMap, parseMonuments, parsePlayers, parseCupboards, parseEntities, gridName, MARGIN };
