// Files Rust keeps in <world>/cfg: server.cfg (settings), users.cfg (admins)
// and bans.cfg. Rust reads them as console commands, one per line.
const fs = require('fs');
const path = require('path');

const STEAM_ID = /^7656119\d{10}$/;

/** Text for a quoted value. Quotes and backslashes would end or change it, so they are left out. */
const plain = (value, max = 200) => String(value ?? '').replace(/["\\\r\n\0]/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max);
const quote = (value, max) => `"${plain(value, max)}"`;
/** Like quote, for values already cleaned by plain(). Keeps the \\n that stands for a line break. */
const setting = (value) => `"${String(value).replace(/["\r\n\0]/g, ' ')}"`;

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/** Split a console line into words, keeping quoted text together. */
function words(line) {
  return [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

/** server.cfg as { 'server.hostname': 'My server', ... } (names in lower case). */
function readServerCfg(file) {
  const out = {};
  for (const raw of readText(file).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const [name, ...rest] = words(line);
    out[name.toLowerCase()] = rest.join(' ');
  }
  return out;
}

/**
 * Change settings in server.cfg and leave every other line alone, so lines the
 * host added by hand stay. A null value removes the setting.
 */
function writeServerCfg(file, patch, { create = true } = {}) {
  if (!create && !fs.existsSync(file)) return;
  const left = new Map(Object.entries(patch).map(([k, v]) => [k.toLowerCase(), [k, v]]));
  const lines = readText(file).split(/\r?\n/);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) lines.push('# Rust server settings. EZ Host changes the lines it knows; you can add your own.');
  const out = [];
  for (const line of lines) {
    const name = (words(line.trim())[0] || '').toLowerCase();
    if (!left.has(name)) {
      out.push(line);
      continue;
    }
    const [key, value] = left.get(name);
    left.delete(name);
    if (value !== null && value !== undefined) out.push(`${key} ${setting(value)}`);
  }
  for (const [key, value] of left.values()) if (value !== null && value !== undefined) out.push(`${key} ${setting(value)}`);
  writeText(file, `${out.join('\n')}\n`);
}

/** Admins and banned players: [{ steamId, name, group: 'owner' | 'moderator' | 'banned' }]. */
function readUsers(cfgDir) {
  const groups = { ownerid: 'owner', moderatorid: 'moderator', banid: 'banned' };
  const out = [];
  for (const file of ['users.cfg', 'bans.cfg']) {
    for (const line of readText(path.join(cfgDir, file)).split(/\r?\n/)) {
      const [command, steamId, name] = words(line.trim());
      if (groups[command] && STEAM_ID.test(steamId || '')) out.push({ steamId, name: name || '', group: groups[command] });
    }
  }
  return out;
}

/** Put a player in one group (or none, with group null) while the server is stopped. */
function setUser(cfgDir, { steamId, name = '', group = null, reason = 'EZ Host' }) {
  if (!STEAM_ID.test(steamId || '')) throw new Error('That is not a Steam ID');
  const commands = { owner: 'ownerid', moderator: 'moderatorid', banned: 'banid' };
  for (const [file, groups] of [['users.cfg', ['owner', 'moderator']], ['bans.cfg', ['banned']]]) {
    const target = path.join(cfgDir, file);
    const before = readText(target);
    const lines = before.split(/\r?\n/).filter((line) => line.trim() && words(line.trim())[1] !== steamId);
    if (groups.includes(group)) lines.push(`${commands[group]} ${steamId} ${quote(name || 'unnamed', 60)} ${quote(reason, 120)}${group === 'banned' ? ' -1' : ''}`);
    const after = lines.length ? `${lines.join('\r\n')}\r\n` : '';
    if (after !== before) writeText(target, after);
  }
}

module.exports = { STEAM_ID, plain, quote, setting, words, readServerCfg, writeServerCfg, readUsers, setUser };
