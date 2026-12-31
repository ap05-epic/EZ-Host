/* Rust screens: new server page, how friends join, players, settings.
   Loaded before app.js; everything here runs later and uses its helpers
   (el, fill, attempt, api, state, $). */

const RUST_MAPS = [
  { size: 1500, title: 'Tiny', sub: 'A small island. You meet each other all the time.' },
  { size: 2500, title: 'Small', sub: 'Good for 2 to 5 friends: everything is a short walk away.' },
  { size: 3000, title: 'Medium', sub: 'More room to explore and more landmarks to visit.' },
  { size: 4000, title: 'Large', sub: 'Close to a normal online server. Long walks and more memory.' },
];

const isRust = () => Boolean(current() && current().game === 'rust');

// Kept in step with memoryForMap() in games/rust/index.js.
const rustMemoryMb = (size) => Math.ceil((2170 + 214 * (size / 1000) ** 2 + 1500) / 512) * 512;

function rustHead(size, { op = false, banned = false } = {}) {
  const wrap = el('span', { class: 'head-wrap', title: op ? 'Admin' : banned ? 'Banned' : null }, el('span', { class: 'icon-fallback zb-head' }, '⚒'));
  wrap.firstChild.style.width = wrap.firstChild.style.height = `${size}px`;
  if (op) wrap.append(crownSvg());
  if (banned) wrap.append(el('span', { class: 'ban' }));
  return wrap;
}

// ---------- new server ----------

async function openRustNew() {
  showView('rustnew');
  state.rustNew = { size: 2500, custom: false, accounts: [] };
  for (const id of ['rustnew-name', 'rustnew-max', 'rustnew-size', 'rustnew-seed']) delete $(id).dataset.touched;
  $('rustnew-name').value = '';
  $('rustnew-seed').value = '';
  $('rustnew-max').value = 10;
  $('rustnew-size').value = 2500;
  renderRustNew();
  state.rustNew.accounts = (await attempt(() => api.rustHostAccounts())) || [];
  fill($('rustnew-host'),
    state.rustNew.accounts.map((a) => el('option', { value: a.steamId }, `${a.name || a.steamId} (Steam on this PC)`)),
    el('option', { value: '' }, state.rustNew.accounts.length ? 'Nobody yet' : 'Whoever joins from this PC first'));
}

function renderRustNew() {
  const r = state.rustNew;
  if (!r) return;
  const card = (title, sub, tag, selected, onclick) => zbCard({ title, sub, tags: [tag], glyph: '⛰', label: 'Map', selected, onclick });
  fill($('rustnew-maps'),
    RUST_MAPS.map((m) => card(m.title, m.sub, `${m.size} · about ${formatMb(rustMemoryMb(m.size))} memory`, !r.custom && r.size === m.size, () => { r.custom = false; r.size = m.size; renderRustNew(); })),
    card('Custom', 'Choose the exact size.', '1000 to 6000', r.custom, () => { r.custom = true; $('rustnew-size').value = r.size; renderRustNew(); }));
  $('rustnew-size-row').classList.toggle('hidden', !r.custom);
  checkRustForm();
}

function rustNewSize() {
  const r = state.rustNew;
  return r.custom ? Number($('rustnew-size').value) : r.size;
}

function checkRustForm() {
  const r = state.rustNew;
  if (!r) return false;
  const size = rustNewSize();
  const players = Number($('rustnew-max').value);
  const seed = $('rustnew-seed').value.trim();
  const need = rustMemoryMb(size || 0);
  $('rustnew-memory').textContent = need > state.totalMemoryMb * 0.6
    ? `This map needs about ${formatMb(need)} of memory, and this PC has ${formatMb(state.totalMemoryMb)} in total. The game needs a lot of memory too, so pick a smaller map if you also play on this PC.`
    : `The server will use about ${formatMb(need)} of this PC's ${formatMb(state.totalMemoryMb)} of memory. It grows as people build.`;
  return requireFields('rustnew-required', 'rustnew-create', [
    [$('rustnew-name').value.trim().length > 0, 'Give the server a name.', $('rustnew-name')],
    [Number.isInteger(size) && size >= 1000 && size <= 6000, 'Set the map size to a number from 1000 to 6000.', $('rustnew-size')],
    [Number.isInteger(players) && players >= 1 && players <= 200, 'Set max players to a number from 1 to 200.', $('rustnew-max')],
    [!seed || (/^\d{1,10}$/.test(seed) && Number(seed) <= 2147483647), 'A map seed is a number from 0 to 2147483647. Leave it empty for a random map.', $('rustnew-seed')],
  ]);
}

async function createRustServer(event) {
  event.preventDefault();
  for (const id of ['rustnew-name', 'rustnew-max', 'rustnew-size', 'rustnew-seed']) $(id).dataset.touched = '1';
  if (!checkRustForm()) return;
  const button = $('rustnew-create');
  button.disabled = true;
  const created = await attempt(() => api.createRust({
    name: $('rustnew-name').value.trim(),
    worldSize: rustNewSize(),
    seed: $('rustnew-seed').value.trim(),
    friendsOnly: $('rustnew-friends').checked,
    openPort: $('rustnew-port').checked,
    hostSteamId: $('rustnew-host').value || null,
    settings: {
      maxPlayers: Number($('rustnew-max').value),
      pve: !$('rustnew-pvp').checked,
      decay: $('rustnew-decay').checked,
      radiation: $('rustnew-radiation').checked,
      events: $('rustnew-events').checked,
      gameMode: $('rustnew-mode').value,
    },
  }));
  button.disabled = false;
  if (!created) return;
  state.rustNew = null;
  await refreshServers();
  openServer(created.id);
}

async function finishRustSetup() {
  const s = current();
  if (!isRust() || s.installed) return;
  const button = $('srv-start');
  button.disabled = true;
  button.textContent = 'Resuming setup…';
  if (await attempt(() => api.retryRustSetup(s.id))) {
    await refreshServers();
    toast('Setup resumed. Progress is shown in the Console tab.');
  } else renderStatus(current() || s);
}

// ---------- how friends join ----------

async function loadRustJoin(id) {
  const info = await attempt(() => api.rustJoinInfo(id));
  if (!info || id !== state.selectedId) return;
  state.rustJoin[id] = info;
  $('lan-addresses').replaceChildren(
    ...[['You, on this PC', info.local], ...info.lan.map((l) => ['Same Wi-Fi / home network', l.address])]
      .map(([who, address]) => el('div', { class: 'address' }, el('span', { class: 'who' }, who), el('code', {}, `client.connect ${address}`), copyButton(`client.connect ${address}`))));
  renderRustOnline();
}

async function recheckRust(button) {
  const id = state.selectedId;
  button.disabled = true;
  button.textContent = 'Checking…';
  const info = await attempt(() => api.recheckRust(id));
  if (info && id === state.selectedId) {
    state.rustJoin[id] = info;
    renderRustOnline();
  } else {
    button.disabled = false;
    button.textContent = 'Check again';
  }
}

async function allowRustFirewall(button) {
  button.disabled = true;
  button.textContent = 'Waiting for Windows…';
  const status = await attempt(() => api.allowRustFirewall());
  if (status === 'allowed') toast('Windows Firewall now lets friends in');
  else if (status) toast('Windows did not confirm the change. Try again, and press Yes when Windows asks.', true);
  loadRustJoin(state.selectedId);
}

/** Steps for opening the port by hand, filled in with this PC's own numbers. */
function rustPortSteps(info) {
  const c = info.connection || {};
  const row = (label, value) => el('div', { class: 'address' }, el('span', { class: 'who' }, label), el('code', {}, value), copyButton(value));
  return el('details', { class: 'lan', open: c.state === 'manual' || c.state === 'conflict' ? '' : null },
    el('summary', {}, 'Open the port by hand'),
    el('ol', { class: 'steps-list' },
      el('li', {}, 'Open your router\'s settings in a browser', c.gateway ? [' at ', el('code', {}, `http://${c.gateway}`)] : null, '. The password is often on a sticker on the router.'),
      el('li', {}, 'Find ', el('strong', {}, 'Port forwarding'), ' (sometimes under Advanced, NAT or Gaming).'),
      el('li', {}, 'Add an entry with these values, and save.'),
      el('li', {}, 'Ask a friend to join. EZ Host can only be sure the port is open once someone gets in.')),
    el('div', { class: 'addresses' },
      row('Port (inside and outside)', String(info.port)),
      row('Protocol', 'UDP'),
      c.lanIp ? row('This PC\'s address', c.lanIp) : null));
}

function renderRustOnline() {
  const s = current();
  if (!isRust()) return;
  const info = state.rustJoin[s.id];
  const box = $('online-box');
  const mine = el('p', { class: 'muted small' }, 'You are on this PC, so you join with ', el('code', {}, `client.connect localhost:${s.port}`), '.');
  if (!info || !info.connection) {
    fill(box, el('p', { class: 'muted' }, 'Start the server to get the line your friends type to join.'), renderRustFirewall(info));
    renderRustSteps(null);
    return;
  }
  const c = info.connection;
  const command = c.address ? `client.connect ${c.address}` : null;
  const again = el('button', { class: 'btn', type: 'button', onclick: (e) => recheckRust(e.target) }, 'Check again');
  const good = c.state === 'open';
  const unsure = c.state === 'manual' || c.state === 'conflict';
  fill(box,
    command && (good || unsure) ? el('div', { class: 'address-big' }, el('code', {}, command), copyButton(command)) : null,
    c.state === 'checking' ? el('p', { class: 'muted' }, c.message)
      : good ? el('div', { class: 'row wrap' }, el('span', { class: 'dot online' }), el('span', { class: 'grow' }, c.message), again)
        : el('div', { class: `notice${unsure ? '' : ' error'}` },
          el('strong', {}, unsure ? 'One more step before friends can join' : 'Friends cannot reach this PC yet'),
          el('p', {}, c.message),
          el('div', { class: 'row wrap' }, again,
            c.state === 'shared' ? el('button', { class: 'btn btn-ghost', type: 'button', onclick: () => attempt(() => api.openExternal('https://www.zerotier.com/download/')) }, 'Open the ZeroTier website') : null)),
    renderRustFirewall(info),
    unsure || !info.openPort ? rustPortSteps(info) : null,
    mine);
  renderRustSteps(good || unsure ? command : null);
}

function renderRustFirewall(info) {
  if (!info || !['missing', 'blocked'].includes(info.firewall) || !hasPermission('settings')) return null;
  return el('div', { class: 'notice' },
    el('strong', {}, 'Let friends through Windows Firewall'),
    el('p', {}, info.firewall === 'blocked'
      ? 'Windows Firewall is blocking the Rust server. Press the button, then Yes when Windows asks.'
      : 'Windows has no rule for the Rust server yet. Press the button, then Yes when Windows asks. You only do this once.'),
    el('button', { class: 'btn btn-primary', type: 'button', onclick: (e) => allowRustFirewall(e.target) }, 'Allow the Rust server'));
}

function renderRustSteps(command) {
  const wl = state.rustFriendsOnly !== false;
  fill($('rust-join'),
    el('ol', { class: 'zb-join-steps' },
      el('li', {}, 'Open Rust and wait for the main menu.'),
      el('li', {}, 'Press ', el('strong', {}, 'F1'), ' to open the console.'),
      el('li', {}, 'Paste ', command ? el('code', {}, command) : 'the line from Share with friends', ' and press Enter.')),
    wl ? el('p', { class: 'muted small' }, 'Friends only is on. Add them on the Players tab first, or let them try once and press Approve when they show up there.') : null,
    el('p', { class: 'muted small' }, 'Everyone needs their own copy of Rust on Steam. If someone sees "Steam Auth Failed", they should turn off any VPN and restart Steam.'));
}

// ---------- players ----------

function renderRustWhitelist(wl) {
  const s = current();
  state.rustFriendsOnly = wl.enabled;
  $('wl-enabled').checked = wl.enabled;
  $('wl-switch-label').textContent = wl.enabled ? 'Friends only' : 'Open to anyone';
  $('wl-name').placeholder = 'Steam profile link or Steam ID';
  $('wl-help').textContent = wl.enabled
    ? 'Only the people below can stay. Anyone else is kicked a moment after joining and shows up under "Trying to join". This works while EZ Host is open.'
    : 'Anyone who has the address can join. Rust has no server password, so turn this on to choose who gets in.';
  const remove = (p) => async () => {
    if (await attempt(async () => (await api.whitelistRemove(s.id, p.steamId), true))) loadWhitelist();
  };
  fill($('wl-list'),
    wl.players.length ? null : el('li', { class: 'muted' }, 'Nobody yet. You are added automatically the first time you join from this PC.'),
    wl.players.map((p) => el('li', {}, rustHead(24), p.name, p.isHost ? el('span', { class: 'tag' }, 'You') : null,
      el('button', { type: 'button', title: `Remove ${p.name}`, onclick: remove(p) }, '×'))));
  $('wl-refused').classList.toggle('hidden', !wl.enabled || !wl.refused.length);
  fill($('wl-refused'),
    el('strong', {}, 'Trying to join'),
    el('div', { class: 'join-requests' }, wl.refused.map((p) => el('div', { class: 'join-request' },
      rustHead(32),
      el('span', { class: 'who' }, p.name, el('span', { class: 'muted small' }, ` · Steam ID ${p.steamId}`)),
      el('button', { class: 'btn', type: 'button', onclick: () => attempt(() => api.openExternal(`https://steamcommunity.com/profiles/${p.steamId}`)) }, 'See profile'),
      el('button', { class: 'btn btn-primary', type: 'button', onclick: () => addRustFriend(p.steamId) }, 'Approve'),
      el('button', { class: 'btn', type: 'button', onclick: async () => { await attempt(() => api.whitelistDeny(s.id, p.steamId)); loadWhitelist(); } }, 'Deny')))));
}

async function addRustFriend(input) {
  const added = await attempt(() => api.whitelistAdd(state.selectedId, input));
  if (!added) return false;
  toast(`${added.name} can now join`);
  loadPlayers();
  return true;
}

function rustItems() {
  if (!state.rustItemList) {
    state.rustItemList = api.rustItems().then((items) => {
      if (!items.length) state.rustItemList = null;
      return items;
    }, () => { state.rustItemList = null; return []; });
  }
  return state.rustItemList;
}

const ROLE_NAMES = { owner: 'Admin', moderator: 'Moderator' };

function showRustPlayer(uuid, { quiet = false } = {}) {
  // The refresh every few seconds must not wipe out an item being typed.
  if (quiet && uuid === state.playerUuid && $('player-detail').contains(document.activeElement)) return;
  state.playerUuid = uuid;
  document.querySelectorAll('#player-list li').forEach((li, i) => li.classList.toggle('active', state.playerList[i] && state.playerList[i].uuid === uuid));
  const p = state.playerList.find((x) => x.uuid === uuid);
  if (!p) return;
  const s = current();
  const running = s && s.status === 'running';
  const online = p.online && running;
  const itemInput = el('input', { type: 'text', class: 'item', placeholder: 'Type an item, e.g. wood or hatchet' });
  const countInput = el('input', { type: 'number', class: 'count', min: 1, max: 100000, value: 1 });
  rustItems();
  const give = el('button', { class: 'btn', type: 'button', disabled: !online, onclick: () => playerDo(p, 'give', { item: itemInput.value, count: Number(countInput.value) }) }, 'Give');
  const menu = (action, text) => el('button', { class: 'btn', type: 'button', onclick: async () => { await playerDo(p, action, {}); loadPlayers(); } }, text);
  fill($('player-detail'),
    el('div', { class: 'player-head', oncontextmenu: (e) => openPlayerMenu(e, p) },
      rustHead(56, p),
      el('div', {},
        el('h2', {}, p.name),
        el('div', { class: 'meta' }, online ? `Online now${p.connectedSeconds ? ` for ${Math.max(1, Math.round(p.connectedSeconds / 60))} min` : ''}${p.ping ? ` · ${p.ping} ms` : ''}`
          : p.lastPlayed ? `Offline · last seen ${new Date(p.lastPlayed).toLocaleString()}` : 'Has not joined yet'),
        el('div', { class: 'meta' }, `${ROLE_NAMES[p.role] || 'Player'}${p.banned ? ' · banned' : ''}${online && p.health != null ? ` · ${p.health} health` : ''} · Steam ID ${p.steamId}`))),
    el('div', { class: 'zb-player-grid' },
      el('div', { class: 'card' }, el('h4', {}, 'Give an item'), el('div', { class: 'row' }, itemPicker(itemInput, rustItems), countInput, give)),
      el('div', { class: 'card' }, el('h4', {}, 'Rights'),
        el('div', { class: 'row' },
          p.role === 'owner' ? null : menu('op', 'Make admin'),
          p.role === 'moderator' ? null : menu('moderator', 'Make moderator'),
          p.role ? menu('deop', 'Remove rights') : null),
        el('div', { class: 'muted small' }, 'They need to leave and join again for this to work in the game.'))),
    online ? null : el('p', { class: 'muted small' }, 'Giving items needs the player online.'),
    el('p', { class: 'muted small' }, 'Right-click the player to teleport, kick or ban.'));
}

function openRustPlayerMenu(event, player) {
  event.preventDefault();
  closeMenu();
  const s = current();
  const online = s && s.status === 'running' && player.online;
  const busy = s && ['starting', 'stopping'].includes(s.status);
  const others = state.playerList.filter((x) => x.online && x.uuid !== player.uuid).slice(0, 6);
  const items = [el('div', { class: 'menu-label' }, `${player.name} · ${online ? 'online' : 'offline'}`)];
  const label = (text) => items.push(el('div', { class: 'menu-label' }, text));
  const item = (text, action, args = {}, { disabled = false, danger = false, confirm = null, run = null } = {}) => {
    items.push(el('button', { role: 'menuitem', type: 'button', class: danger ? 'danger' : '', disabled, onclick: async () => {
      closePlayerMenu();
      if (confirm && !(await confirmDialog(confirm, { title: text, confirmText: text, danger }))) return;
      if (run) return run();
      await playerDo(player, action, args);
      loadPlayers();
    } }, text));
  };
  if (player.role === 'owner') item('Remove admin', 'deop', {}, { disabled: busy });
  else item('Make admin', 'op', {}, { disabled: busy, confirm: `Make ${player.name} an admin? Admins can use every command, including giving items and flying.` });
  if (player.whitelisted) item('Remove from friends list', null, {}, { danger: true, run: async () => { await attempt(() => api.whitelistRemove(s.id, player.steamId)); loadPlayers(); } });
  else item('Add to friends list', null, {}, { run: () => addRustFriend(player.steamId) });
  item('Open Steam profile', null, {}, { run: () => attempt(() => api.openExternal(`https://steamcommunity.com/profiles/${player.steamId}`)) });
  label('Teleport');
  for (const other of others) item(`Send to ${other.name}`, 'tp-to', { target: other.steamId }, { disabled: !online });
  for (const other of others) item(`Bring ${other.name} here`, 'tp-from', { target: other.steamId }, { disabled: !online });
  if (!others.length) label('Nobody else online');
  label('Moderation');
  item('Kill', 'kill', {}, { disabled: !online, danger: true, confirm: `Kill ${player.name}? They lose what they carry and respawn.` });
  item('Kick', 'kick', {}, { disabled: !online, danger: true, confirm: `Kick ${player.name}? They can join again.` });
  if (player.banned) item('Unban', 'pardon', {}, { disabled: busy });
  else item('Ban', 'ban', {}, { disabled: busy, danger: true, confirm: `Ban ${player.name}? They can no longer join until you unban them.` });
  const menu = $('player-menu');
  fill(menu, items);
  menu.classList.remove('hidden');
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - rect.width - 8)}px`;
  menu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - rect.height - 8))}px`;
}

// ---------- settings ----------

async function loadRustSettings() {
  const s = current();
  const v = await attempt(() => api.rustSettings(s.id));
  if (!v || !isRust() || s.id !== state.selectedId) return;
  state.rustSettings = v;
  $('rust-name').value = v.hostname;
  $('rust-desc').value = v.description;
  $('rust-max').value = v.maxPlayers;
  $('rust-port').value = v.port;
  $('rust-mode').value = v.gameMode;
  $('rust-pvp').checked = !v.pve;
  $('rust-decay').checked = v.decay;
  $('rust-radiation').checked = v.radiation;
  $('rust-events').checked = v.events;
  $('rust-openport').checked = v.openPort;
  $('rust-listed').checked = v.listed;
  $('rust-autorestart').checked = s.autoRestart !== false;
  $('rust-saved').textContent = '';
  $('rust-world-size').value = v.worldSize;
  $('rust-world-seed').value = '';
  $('rust-world-now').textContent = `Now: size ${v.worldSize}, seed ${v.seed}${v.hasWorld ? '' : ' (built on the next start)'}.`;
  $('rust-world-new').disabled = ['starting', 'running', 'stopping', 'installing'].includes(s.status);
  $('rust-world-note').textContent = $('rust-world-new').disabled ? 'Stop the server first.' : '';
}

async function saveRustSettings(event) {
  event.preventDefault();
  const s = current();
  const saved = await attempt(async () => {
    const result = await api.saveRustSettings(s.id, {
      hostname: $('rust-name').value,
      description: $('rust-desc').value,
      maxPlayers: $('rust-max').value,
      port: $('rust-port').value,
      gameMode: $('rust-mode').value,
      pve: !$('rust-pvp').checked,
      decay: $('rust-decay').checked,
      radiation: $('rust-radiation').checked,
      events: $('rust-events').checked,
      openPort: $('rust-openport').checked,
      listed: $('rust-listed').checked,
    });
    await api.update(s.id, { autoRestart: $('rust-autorestart').checked });
    return result;
  });
  if (!saved) return;
  await refreshServers();
  await loadRustSettings();
  $('rust-saved').textContent = s.status !== 'running' ? 'Saved.' : saved.needsRestart ? 'Saved. Restart the server for the port and game mode changes.' : 'Saved, and already active on the server.';
}

async function startNewRustWorld() {
  const s = current();
  const size = Number($('rust-world-size').value);
  const seed = $('rust-world-seed').value.trim();
  if (!Number.isInteger(size) || size < 1000 || size > 6000) return toast('Set the map size to a number from 1000 to 6000.', true);
  if (seed && !(/^\d{1,10}$/.test(seed) && Number(seed) <= 2147483647)) return toast('A map seed is a number from 0 to 2147483647.', true);
  const wipe = $('rust-world-blueprints').checked;
  if (!(await confirmDialog(`Start "${s.name}" over on a new map? Every base, item and player position is removed${wipe ? ', and everyone forgets their blueprints' : '; learned blueprints stay'}. A backup is saved first, so you can go back from the Backups tab.`, { title: 'Start a new map?', confirmText: 'Start new map' }))) return;
  const button = $('rust-world-new');
  button.disabled = true;
  $('rust-world-note').textContent = 'Saving a backup first…';
  const done = await attempt(() => api.newRustWorld(s.id, { worldSize: size, seed, resetBlueprints: wipe }));
  if (done) toast('Ready. The new map is built on the next start.');
  await refreshServers();
  loadRustSettings();
}

// ---------- actions for everyone ----------

function renderRustActions() {
  const s = current();
  if (!isRust()) return;
  const running = s.status === 'running';
  const act = (label, action, done) => el('button', { class: 'btn', type: 'button', disabled: !running, onclick: async () => {
    const r = await attempt(() => api.rustServerAction(s.id, action));
    if (r !== undefined) toast(done);
  } }, label);
  fill($('rust-action-buttons'),
    act('Save the world now', 'save', 'World saved'),
    act('Make it morning', 'day', 'It is 9:00 in the game'),
    act('Make it night', 'night', 'It is 21:00 in the game'));
  $('rust-msg').disabled = !running;
}

function wireRust() {
  $('rustnew-form').onsubmit = createRustServer;
  $('rustnew-form').addEventListener('input', (e) => { if (e.target.id) e.target.dataset.touched = '1'; checkRustForm(); });
  $('rust-settings-form').onsubmit = saveRustSettings;
  $('rust-world-new').onclick = startNewRustWorld;
  $('rust-msg-form').onsubmit = async (e) => {
    e.preventDefault();
    const text = $('rust-msg').value.trim();
    if (!text) return;
    if ((await attempt(() => api.rustServerAction(state.selectedId, 'message', { text }))) !== undefined) {
      $('rust-msg').value = '';
      toast('Message sent');
    }
  };
  api.onRust((id) => { if (id === state.selectedId) loadRustJoin(id); });
}
