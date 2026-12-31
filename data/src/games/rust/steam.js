// Steam accounts: who plays on this PC, and turning a profile link into a Steam ID.
const fs = require('fs');
const path = require('path');
const { getText } = require('../../engine/http');
const { STEAM_ID } = require('./config');

const STEAM_FOLDERS = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'];

/** Accounts signed in to Steam on this PC, most recent first: [{ steamId, name }]. */
function localAccounts(folders = STEAM_FOLDERS) {
  const out = [];
  for (const folder of folders) {
    let text;
    try {
      text = fs.readFileSync(path.join(folder, 'config', 'loginusers.vdf'), 'utf8');
    } catch {
      continue;
    }
    for (const m of text.matchAll(/"(7656119\d{10})"\s*\{([^}]*)\}/g)) {
      const field = (name) => (m[2].match(new RegExp(`"${name}"\\s+"([^"]*)"`, 'i')) || [])[1] || '';
      if (!out.some((a) => a.steamId === m[1])) out.push({ steamId: m[1], name: field('PersonaName') || field('AccountName'), recent: field('MostRecent') === '1', at: Number(field('Timestamp')) || 0 });
    }
  }
  return out.sort((a, b) => b.recent - a.recent || b.at - a.at).map(({ steamId, name }) => ({ steamId, name }));
}

/** { steamId, name } from a Steam ID, a profile link or a custom profile name. */
async function findAccount(input) {
  const text = String(input || '').trim();
  const id = (text.match(/^(?:https?:\/\/)?(?:www\.)?(?:steamcommunity\.com\/profiles\/)?(7656119\d{10})\/?(?:\?.*)?$/i) || [])[1];
  const custom = (text.match(/^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/id\/([A-Za-z0-9_-]{2,32})\/?(?:\?.*)?$/i) || text.match(/^([A-Za-z0-9_-]{2,32})$/) || [])[1];
  if (!id && !custom) throw new Error('Paste their Steam profile link or their 17-digit Steam ID');
  let xml = '';
  try {
    xml = await getText(`https://steamcommunity.com/${id ? `profiles/${id}` : `id/${custom}`}/?xml=1`);
  } catch (err) {
    if (!id) throw new Error('Steam did not answer. Try their 17-digit Steam ID instead.');
  }
  const steamId = id || (xml.match(/<steamID64>(\d{17})<\/steamID64>/) || [])[1];
  if (!STEAM_ID.test(steamId || '')) throw new Error(`No Steam profile was found for "${text}". Copy the link from their profile page.`);
  const name = (xml.match(/<steamID><!\[CDATA\[([\s\S]*?)\]\]><\/steamID>/) || [])[1];
  return { steamId, name: (name || steamId).trim() };
}

module.exports = { localAccounts, findAccount };
