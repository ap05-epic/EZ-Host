// Plugins of a Rust server: finding them on uMod, installing, turning on and off,
// settings and who may use them. Carbon watches the plugins folder, so most changes
// work while the server runs.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { getJson, request } = require('../../engine/http');
const carbon = require('./carbon');
const { addStarter, STARTERS } = require('./starter');

const CATALOG = 'https://umod.org/plugins';
const NAME = /^[A-Za-z_][A-Za-z0-9_]{1,80}$/;
const MAX_SIZE = 4 * 1024 * 1024;
const LOAD_WAIT_MS = 45000;

/**
 * Picked for a small group of friends. Each one was installed on a real server to
 * check that it loads. `everyone`: rights players need before it does anything.
 */
const PICKS = [
  { name: 'Backpacks', first: true, title: 'Backpacks', why: 'An extra bag for everyone, so you walk home less often.', use: '/backpack', everyone: ['backpacks.use', 'backpacks.gui', 'backpacks.size.24', 'backpacks.fetch'], group: 'Comfort' },
  { name: 'NTeleportation', first: true, title: 'Homes and teleporting', why: 'Save your base as a home and jump back to it, or teleport to a friend.', use: '/home add base, /home base, /tpr name', everyone: ['nteleportation.home', 'nteleportation.deletehome', 'nteleportation.homehomes', 'nteleportation.tpr', 'nteleportation.tpt'], group: 'Comfort' },
  { name: 'Kits', title: 'Kits', why: 'Ready-made sets of items. EZ Host adds one to start again after dying and one to build with.', use: '/kit', everyone: [], group: 'Comfort' },
  { name: 'QuickSort', first: true, title: 'Quick sort', why: 'Buttons next to a box that sort your loot into it.', use: 'Open any box', everyone: ['quicksort.use', 'quicksort.lootall'], group: 'Comfort' },
  { name: 'AutoDoors', first: true, title: 'Doors that close themselves', why: 'No more open doors when you run out of the base.', use: '/ad', everyone: ['autodoors.use'], group: 'Building' },
  { name: 'AutoCode', first: true, title: 'Automatic code locks', why: 'Sets your code on every new lock, so you type it once.', use: '/code 1234', everyone: ['autocode.use', 'autocode.try'], group: 'Building' },
  { name: 'RemoverTool', first: true, title: 'Remover tool', why: 'Take back a wall or box you placed in the wrong spot.', use: '/remove', everyone: ['removertool.normal'], group: 'Building' },
  { name: 'BGrade', title: 'Automatic upgrades', why: 'New walls are upgraded to stone or metal as you place them.', use: '/bgrade 2', everyone: ['bgrade.all'], group: 'Building' },
  { name: 'BaseRepair', title: 'Repair the whole base', why: 'One hit with the hammer repairs the entire base.', use: '/br', everyone: ['baserepair.use'], group: 'Building' },
  { name: 'FurnaceSplitter', first: true, title: 'Furnace splitter', why: 'Spreads ore over a furnace the best way, by itself.', use: 'Open a furnace', everyone: ['furnacesplitter.use'], group: 'Comfort' },
  { name: 'PersonalHeli', title: 'Personal helicopter event', why: 'Call the attack helicopter when your group feels ready for it.', use: '/callheli', everyone: ['personalheli.use'], group: 'Things to do' },
  { name: 'RaidableBases', first: true, title: 'Raidable bases', why: 'Bases guarded by bots appear on the map, so two friends still have someone to raid. EZ Host adds six: small, medium and large.', use: 'Look for the circle on your map (G)', everyone: [], group: 'Things to do', heavy: true, needs: 'CopyPaste' },
  { name: 'Quests', first: true, title: 'Quests', why: 'Jobs with rewards, from chopping wood to shooting down the helicopter. EZ Host adds 19.', use: '/q', everyone: ['quests.use'], group: 'Things to do' },
  { name: 'ZLevelsRemastered', title: 'Levels', why: 'Get better at gathering and crafting the more you do it.', use: '/stats', everyone: ['zlevelsremastered.use'], group: 'Things to do' },
  { name: 'BetterLoot', title: 'Better loot', why: 'Decide exactly what is in every crate.', use: 'Settings', everyone: [], group: 'Things to do' },
  { name: 'SignArtist', title: 'Pictures on signs', why: 'Put any picture from the internet on a sign.', use: '/sil link', everyone: ['signartist.url', 'signartist.text'], group: 'Fun' },
  { name: 'DeathNotes', first: true, title: 'Death messages', why: 'Tells everyone who died, and how silly it was.', use: 'By itself', everyone: ['deathnotes.cansee'], group: 'Fun' },
  { name: 'Vanish', title: 'Vanish', why: 'Admins can turn invisible.', use: '/vanish', everyone: [], admins: ['vanish.allow'], group: 'For admins' },
  { name: 'CopyPaste', title: 'Copy and paste bases', why: 'Save a building and put it down again somewhere else.', use: '/copy name, /paste name', everyone: [], admins: ['copypaste.copy', 'copypaste.paste', 'copypaste.list', 'copypaste.undo'], group: 'For admins' },
];

/** Name, author, version and commands of a plugin, read from its source. */
function readHeader(source) {
  const info = source.match(/\[\s*Info\s*\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*(?:"([^"]*)"|([\d.]+))/) || [];
  const description = (source.match(/\[\s*Description\s*\(\s*"((?:[^"\\]|\\.)*)"/) || [])[1] || '';
  const name = (source.match(/class\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?:RustPlugin|CovalencePlugin|CarbonPlugin|CarbonAddon)\b/) || [])[1] || null;
  const commands = new Set();
  for (const m of source.matchAll(/\[\s*(?:ChatCommand|Command)\s*\(([^)]*)\)/g)) {
    for (const c of m[1].matchAll(/"([A-Za-z][\w.-]*)"/g)) if (!c[1].includes('.')) commands.add(c[1]);
  }
  for (const m of source.matchAll(/(?:AddCovalenceCommand|AddChatCommand)\s*\(\s*"([A-Za-z][\w-]*)"/g)) commands.add(m[1]);
  const needs = [...source.matchAll(/^\s*\/\/\s*Requires:\s*([\w, ]+)/gim)].flatMap((m) => m[1].split(',')).map((n) => n.trim()).filter((n) => NAME.test(n));
  const unescape = (text) => text.replace(/\\(.)/g, '$1');
  return { name, title: unescape(info[1] || name || ''), author: unescape(info[2] || ''), version: info[3] || info[4] || '', description: unescape(description), commands: [...commands].slice(0, 8), needs };
}

const isPlugin = (source) => /namespace\s+(Oxide|Carbon)\.Plugins/.test(source) && Boolean(readHeader(source).name);

class RustPlugins {
  constructor(game) {
    this.game = game;
    this.m = game.m;
  }

  dir(id, sub = 'plugins') {
    return carbon.folder(this.m.serverDir(id), sub);
  }

  file(id, name, off = false) {
    if (!NAME.test(String(name)) || `${name}.cs` === carbon.COMPANION) throw new Error('Unknown plugin');
    return path.join(this.dir(id, off ? 'plugins-off' : 'plugins'), `${name}.cs`);
  }

  notesFile(id) {
    return path.join(this.m.serverDir(id), '.selfhost', 'rust-plugins.json');
  }

  /** Where each plugin came from: { Kits: { slug, version, installedAt } }. */
  notes(id) {
    try {
      return JSON.parse(fs.readFileSync(this.notesFile(id), 'utf8'));
    } catch {
      return {};
    }
  }

  note(id, name, value) {
    const notes = this.notes(id);
    if (value) notes[name] = { ...notes[name], ...value };
    else delete notes[name];
    fs.mkdirSync(path.dirname(this.notesFile(id)), { recursive: true });
    fs.writeFileSync(this.notesFile(id), JSON.stringify(notes, null, 2));
  }

  live(id) {
    return this.m.isRunning(id) && this.game.linked(id);
  }

  // ---------- what is installed ----------

  /** What Carbon says about each plugin: Map(name -> { loaded, error, ms }). */
  async state(id) {
    const out = new Map();
    if (!this.live(id)) return out;
    let data;
    try {
      data = JSON.parse(await this.m.rcon(id, 'c.plugins -j'));
    } catch {
      return out;
    }
    for (const group of data.Plugins || []) {
      for (const p of group.Plugins || []) {
        const [h, m, s] = String(p.TotalHookTime || '0:0:0').split(':').map(Number);
        out.set(p.Name, { loaded: true, busySeconds: h * 3600 + m * 60 + s || 0, upSeconds: Number(p.Uptime) || 0 });
      }
    }
    for (const f of data.Failed || []) {
      const name = path.basename(String(f.File || '').replace(/\\/g, '/'), '.cs');
      const [first] = f.Errors || [];
      // A plugin that was fine before keeps running when its new version does not load.
      out.set(name, { ...out.get(name), failed: true, error: first ? `${first.Message} (line ${first.Line})` : 'It could not be loaded' });
    }
    return out;
  }

  async list(id) {
    const state = await this.state(id);
    const notes = this.notes(id);
    const out = [];
    for (const [sub, enabled] of [['plugins', true], ['plugins-off', false]]) {
      for (const file of await fsp.readdir(this.dir(id, sub)).catch(() => [])) {
        const name = file.replace(/\.cs$/, '');
        if (!file.endsWith('.cs') || file === carbon.COMPANION || !NAME.test(name)) continue;
        const source = await fsp.readFile(path.join(this.dir(id, sub), file), 'utf8').catch(() => '');
        const header = readHeader(source);
        const live = state.get(name) || {};
        const pick = PICKS.find((p) => p.name === name);
        out.push({
          name,
          title: header.title || name,
          author: header.author,
          version: header.version,
          description: header.description,
          commands: header.commands,
          use: pick ? pick.use : null,
          enabled,
          loaded: Boolean(live.loaded),
          error: enabled && live.failed ? live.error : null,
          // Share of the server's time this plugin takes, in percent.
          load: live.upSeconds > 60 ? Math.round((live.busySeconds / live.upSeconds) * 1000) / 10 : null,
          hasSettings: fs.existsSync(this.settingsFile(id, name)),
          fromCatalog: Boolean(notes[name] && notes[name].slug),
          url: notes[name] && notes[name].slug ? `${CATALOG}/${notes[name].slug}` : null,
          icon: (notes[name] || {}).icon || null,
        });
      }
    }
    return { running: this.m.isRunning(id), linked: this.live(id), enabled: this.game.pluginsOn(id), plugins: out.sort((a, b) => a.title.localeCompare(b.title)) };
  }

  // ---------- the uMod catalogue ----------

  picks(id) {
    const have = new Set(this.installedNames(id));
    return PICKS.map(({ everyone, admins, ...p }) => ({ ...p, installed: have.has(p.name) }));
  }

  installedNames(id) {
    return ['plugins', 'plugins-off'].flatMap((sub) => {
      try {
        return fs.readdirSync(this.dir(id, sub)).filter((f) => f.endsWith('.cs')).map((f) => f.slice(0, -3));
      } catch {
        return [];
      }
    });
  }

  async search(id, { query = '', page = 1, sort = 'downloads' } = {}) {
    const params = new URLSearchParams({ query: String(query).slice(0, 80), page: String(Math.max(1, Number(page) || 1)), sort: ['downloads', 'latest_release_at', 'title'].includes(sort) ? sort : 'downloads', sortdir: sort === 'title' ? 'asc' : 'desc', 'categories[]': 'rust' });
    let data;
    try {
      data = await getJson(`${CATALOG}/search.json?${params}`);
    } catch {
      throw new Error('uMod did not answer. It allows only a few searches a minute, so wait a moment and try again.');
    }
    const have = new Set(this.installedNames(id));
    return {
      page: data.current_page,
      pages: data.last_page,
      total: data.total,
      plugins: (data.data || []).filter((p) => NAME.test(p.name)).map((p) => ({
        name: p.name,
        slug: p.slug,
        title: p.title,
        description: p.description,
        author: p.author,
        icon: /^https:\/\//.test(p.icon_url || '') ? p.icon_url : null,
        downloads: p.downloads_shortened,
        version: p.latest_release_version,
        updatedAt: p.latest_release_at_atom,
        // Rust changes every month; a plugin nobody touched for years rarely works.
        old: Date.now() - Date.parse(p.latest_release_at_atom) > 550 * 24 * 3600 * 1000,
        installed: have.has(p.name),
      })),
    };
  }

  /** The catalogue's entry for a plugin, found by its exact name. */
  async lookUp(name, slug = null) {
    if (slug && /^[a-z0-9-]+$/.test(slug)) return getJson(`${CATALOG}/${slug}.json`);
    const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    for (const query of new Set([name, spaced])) {
      const params = new URLSearchParams({ query, page: '1', sort: 'downloads', sortdir: 'desc', 'categories[]': 'rust' });
      const found = ((await getJson(`${CATALOG}/search.json?${params}`)).data || []).find((p) => p.name === name);
      if (found) return found;
    }
    return null;
  }

  async fetchSource(name, checksum) {
    const res = await request(`${CATALOG}/${name}.cs`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_SIZE) throw new Error('That plugin is too large');
    if (checksum && crypto.createHash('sha1').update(body).digest('hex') !== String(checksum).toLowerCase()) throw new Error('The download was damaged. Try again.');
    const source = body.toString('utf8');
    if (!isPlugin(source)) throw new Error('uMod did not send a Rust plugin');
    return source;
  }

  /** Install a plugin from uMod, with the ones it needs. Returns how it went. */
  async install(id, { name, slug } = {}, seen = new Set()) {
    if (!NAME.test(String(name))) throw new Error('Unknown plugin');
    if (!this.game.pluginsOn(id)) throw new Error('Turn plugins on for this server first');
    seen.add(name);
    const entry = await this.lookUp(name, slug).catch(() => null);
    const source = await this.fetchSource(name, entry && entry.latest_release_version_checksum);
    const pick = PICKS.find((p) => p.name === name) || {};
    const header = readHeader(source);
    for (const need of [...header.needs, ...(pick.needs ? [pick.needs] : [])]) {
      if (!seen.has(need) && !this.installedNames(id).includes(need)) await this.install(id, { name: need }, seen);
    }
    const result = await this.put(id, name, source, { slug: (entry && entry.slug) || slug || null, icon: entry && /^https:\/\//.test(entry.icon_url || '') ? entry.icon_url : null, version: header.version });
    if (result.loaded) {
      await this.allowDefaults(id, name);
      await this.fill(id, name);
    }
    else if (pick.everyone || pick.admins) this.note(id, name, { rightsPending: true });
    await this.m.audit(id, 'Installed a Rust plugin', { plugin: name });
    return { ...result, name, title: header.title, use: pick.use || null, also: [...seen].filter((n) => n !== name) };
  }

  /** Install a .cs file the host picked on this PC. */
  async installFile(id, file) {
    if (!this.game.pluginsOn(id)) throw new Error('Turn plugins on for this server first');
    const stat = await fsp.stat(file);
    if (!/\.cs$/i.test(file) || stat.size > MAX_SIZE) throw new Error('A Rust plugin is a file that ends in .cs');
    const source = await fsp.readFile(file, 'utf8');
    if (!isPlugin(source)) throw new Error('That file is not a Rust plugin');
    const { name, title } = readHeader(source);
    const result = await this.put(id, name, source, { slug: null, icon: null });
    await this.m.audit(id, 'Installed a Rust plugin from a file', { plugin: name });
    return { ...result, name, title };
  }

  async put(id, name, source, note) {
    const target = this.file(id, name);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.rm(this.file(id, name, true), { force: true });
    await fsp.writeFile(target, source);
    this.note(id, name, { ...note, installedAt: Date.now() });
    return this.waitForLoad(id, name);
  }

  /** Wait until Carbon has loaded (or refused) a plugin that was just put in place. */
  async waitForLoad(id, name) {
    if (!this.live(id)) return { loaded: false, waiting: true };
    const before = Date.now();
    let settle = 0;
    while (Date.now() - before < LOAD_WAIT_MS) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const state = (await this.state(id)).get(name);
      if (state && state.failed) return { loaded: false, error: state.error };
      // An older version can still be listed for a moment, so look twice.
      if (state && state.loaded && (state.upSeconds < (Date.now() - before) / 1000 + 2 || (settle += 1) > 4)) return { loaded: true };
      if (!this.live(id)) return { loaded: false, waiting: true };
    }
    return { loaded: false, error: 'The server did not load it in time. Look in the Console tab for the reason.' };
  }

  /** Give the rights a recommended plugin needs before it does anything. */
  async allowDefaults(id, name) {
    const pick = PICKS.find((p) => p.name === name);
    if (!pick) return;
    for (const right of pick.everyone || []) await this.game.ask(id, 'permit', { name: right, who: 'everyone' }).catch(() => {});
    for (const right of pick.admins || []) await this.game.ask(id, 'permit', { name: right, who: 'admins' }).catch(() => {});
    this.note(id, name, { rightsPending: false });
  }

  /** Plugins installed while the server was off get their rights once it runs. */
  async finishPending(id) {
    const waiting = Object.entries(this.notes(id)).filter(([, n]) => n.rightsPending).map(([name]) => name);
    const empty = this.installedNames(id).filter((name) => STARTERS[name] && !(this.notes(id)[name] || {}).filled);
    if (!waiting.length && !empty.length) return;
    const state = await this.state(id);
    for (const name of waiting) if ((state.get(name) || {}).loaded) await this.allowDefaults(id, name);
    for (const name of empty) if ((state.get(name) || {}).loaded) await this.fill(id, name);
  }

  /** Give a plugin that comes empty something to start with, once. */
  async fill(id, name) {
    if (!STARTERS[name] || (this.notes(id)[name] || {}).filled) return;
    try {
      const added = await addStarter(name, { data: this.dir(id, 'data'), configs: this.dir(id, 'configs'), worldSize: this.m.readConfig(id).worldSize });
      if (added === null) return;
      this.note(id, name, { filled: true });
      if (!added) return;
      await this.m.rcon(id, `c.reload ${name}`);
      await this.waitForLoad(id, name);
      this.m.emit('console', id, { text: `${(PICKS.find((p) => p.name === name) || {}).title || name}: added a first set to start with.`, stream: 'system' });
    } catch (err) {
      this.m.emit('console', id, { text: `${name} could not be filled: ${err.message}`, stream: 'system' });
    }
  }

  async setEnabled(id, name, enabled) {
    const from = this.file(id, name, enabled);
    const to = this.file(id, name, !enabled);
    if (!fs.existsSync(from)) throw new Error('That plugin is not there any more');
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.rename(from, to);
    await this.m.audit(id, enabled ? 'Turned a Rust plugin on' : 'Turned a Rust plugin off', { plugin: name });
    if (enabled) return this.waitForLoad(id, name);
    if (this.live(id)) await this.m.rcon(id, `c.unload ${name}`).catch(() => {});
    return { loaded: false };
  }

  async remove(id, name, { settings = false } = {}) {
    for (const off of [false, true]) await fsp.rm(this.file(id, name, off), { force: true });
    if (settings) await fsp.rm(this.settingsFile(id, name), { force: true });
    this.note(id, name, null);
    if (this.live(id)) await this.m.rcon(id, `c.unload ${name}`).catch(() => {});
    await this.m.audit(id, 'Removed a Rust plugin', { plugin: name });
  }

  /** Newer versions on uMod: [{ name, from, to }]. */
  async updates(id) {
    const { plugins } = await this.list(id);
    const notes = this.notes(id);
    const out = [];
    for (const p of plugins.filter((x) => x.fromCatalog)) {
      const entry = await this.lookUp(p.name, notes[p.name].slug).catch(() => null);
      if (entry && entry.latest_release_version && entry.latest_release_version !== p.version) out.push({ name: p.name, title: p.title, from: p.version, to: entry.latest_release_version });
    }
    return out;
  }

  /** Bring one plugin to its newest version. If the new one does not load, the old one comes back. */
  async update(id, name) {
    const target = this.file(id, name);
    if (!fs.existsSync(target)) throw new Error('Turn the plugin on before updating it');
    const old = await fsp.readFile(target, 'utf8');
    const result = await this.install(id, { name, slug: (this.notes(id)[name] || {}).slug });
    if (result.error) {
      await fsp.writeFile(target, old);
      throw new Error(`The new version does not work on this server yet, so the old one stays. ${result.error}`);
    }
    return result;
  }

  // ---------- settings ----------

  settingsFile(id, name) {
    if (!NAME.test(String(name))) throw new Error('Unknown plugin');
    return path.join(this.dir(id, 'configs'), `${name}.json`);
  }

  async settings(id, name) {
    this.file(id, name);
    const file = this.settingsFile(id, name);
    if (!fs.existsSync(file)) throw new Error('This plugin has no settings yet. They appear once the server has loaded it.');
    const text = (await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
    let value = null;
    try {
      value = JSON.parse(text);
    } catch {
      // shown as text so the host can repair it
    }
    return { name, text, value };
  }

  /** Save as text (checked first) or as a changed value, and let the plugin read it. */
  async saveSettings(id, name, { text, value } = {}) {
    this.file(id, name);
    const out = typeof text === 'string' ? text : JSON.stringify(value, null, 2);
    try {
      JSON.parse(out);
    } catch (err) {
      throw new Error(`That is not valid: ${err.message}`);
    }
    const file = this.settingsFile(id, name);
    await fsp.writeFile(`${file}.tmp`, out);
    await fsp.rename(`${file}.tmp`, file);
    await this.m.audit(id, 'Changed plugin settings', { plugin: name });
    if (!this.live(id) || !fs.existsSync(this.file(id, name))) return { reloaded: false };
    await this.m.rcon(id, `c.reload ${name}`).catch(() => {});
    const result = await this.waitForLoad(id, name);
    if (result.error) throw new Error(`Saved, but the plugin did not start with these settings: ${result.error}`);
    return { reloaded: true };
  }

  // ---------- who may use what ----------

  async rights(id, name) {
    this.file(id, name);
    if (!this.live(id)) return { live: false, rights: [] };
    const all = await this.game.ask(id, 'permissions');
    const prefix = `${name.toLowerCase()}.`;
    return { live: true, rights: all.filter((r) => r.name.toLowerCase().startsWith(prefix)).map((r) => ({ ...r, label: r.name.slice(prefix.length) })) };
  }

  setRight(id, name, who) {
    if (!['everyone', 'admins', 'nobody'].includes(who)) throw new Error('Choose who may use it');
    return this.game.ask(id, 'permit', { name: String(name), who });
  }
}

module.exports = { RustPlugins, PICKS, readHeader, isPlugin, NAME };
