/* Rust screens: new server page, how friends join, players, settings.
   The map, plugins and rules have their own files (rust-map.js, rust-plugins.js, rust-rules.js).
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

/** A player's Steam picture with a crown for admins and a red dot for banned players. */
function rustHead(size, { op = false, banned = false, avatar = null, asleep = false } = {}) {
  const face = avatar ? el('img', { src: avatar, alt: '', class: asleep ? 'asleep' : null }) : el('span', { class: 'icon-fallback zb-head' }, '⚒');
  face.style.width = face.style.height = `${size}px`;
  const wrap = el('span', { class: 'head-wrap rust-face', title: op ? 'Admin' : banned ? 'Banned' : null }, face);
  if (op) wrap.append(crownSvg());
  if (banned) wrap.append(el('span', { class: 'ban' }));
  return wrap;
}

/** The picture for a player the list already knows. */
function rustFace(idOrName, size, flags) {
  const p = state.playerList.find((x) => x.uuid === idOrName);
  return rustHead(size, { ...flags, avatar: p && p.avatar });
}

/** A right-click menu: { text, run, danger, disabled }, { label } for a heading, null for a line. */
function rustMenu(event, items) {
  event.preventDefault();
  event.stopPropagation(); // a click that opens the menu must not also close it
  closeMenu();
  const menu = $('player-menu');
  fill(menu, items.map((i) => (!i ? el('hr') : i.label !== undefined ? el('div', { class: 'menu-label' }, i.label)
    : el('button', { role: 'menuitem', type: 'button', class: i.danger ? 'danger' : '', disabled: i.disabled, onclick: () => { closePlayerMenu(); setTimeout(i.run); } }, i.text)))); // later, so the same click cannot close a menu that opens next
  menu.classList.toggle('two', items.length > 16);
  menu.classList.remove('hidden');
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - rect.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - rect.height - 8))}px`;
}

/** Buttons side by side where one is chosen. "onPick" returns what is chosen afterwards. */
function segmented(choices, value, onPick, name) {
  const box = el('div', { class: 'segmented', role: 'group', 'aria-label': name });
  const draw = (now) => fill(box, choices.map(([id, text]) => el('button', { type: 'button', class: id === now ? 'on' : null, 'aria-pressed': String(id === now), onclick: async () => draw(await onPick(id)) }, text)));
  draw(value);
  return box;
}

const presetCard = (p, active, onclick) => el('button', { type: 'button', class: `preset${active ? ' selected' : ''}`, 'aria-pressed': String(Boolean(active)), onclick },
  el('span', { class: 'preset-name' }, p.name, active ? el('span', { class: 'badge good' }, 'In use') : p.tag ? el('span', { class: 'badge' }, p.tag) : null),
  el('span', { class: 'muted small' }, p.about));

// ---------- new server ----------

const RUSTNEW_FIELDS = ['rustnew-name', 'rustnew-max', 'rustnew-size', 'rustnew-seed', 'rustnew-link'];

async function openRustNew() {
  showView('rustnew');
  state.rustNew = { size: 2500, kind: 'size', preset: 'duo', presets: [], accounts: [] };
  for (const id of RUSTNEW_FIELDS) delete $(id).dataset.touched;
  for (const id of ['rustnew-name', 'rustnew-seed', 'rustnew-link']) $(id).value = '';
  $('rustnew-max').value = 10;
  $('rustnew-size').value = 2500;
  $('rustnew-plugins').checked = true;
  $('rustnew-port').checked = !REMOTE;
  renderRustNew();
  const [accounts, presets] = await Promise.all([attempt(() => api.rustHostAccounts()), attempt(() => api.rustPresets())]);
  if (!state.rustNew) return;
  state.rustNew.accounts = [...(accounts || []), ...(REMOTE && window.EZHOST_PLAYERS) || []];
  state.rustNew.presets = presets || [];
  fill($('rustnew-host'),
    state.rustNew.accounts.map((a) => el('option', { value: a.steamId }, `${a.name || a.steamId} (Steam on this PC)`)),
    el('option', { value: '' }, state.rustNew.accounts.length ? 'Nobody yet' : REMOTE ? 'Whoever joins first from your home network' : 'Whoever joins from this PC first'));
  renderRustNew();
}

function renderRustNew() {
  const r = state.rustNew;
  if (!r) return;
  fill($('rustnew-presets'), r.presets.map((p) => {
    const card = presetCard({ ...p, tag: p.tag }, false, () => { r.preset = p.id; renderRustNew(); });
    card.classList.toggle('selected', r.preset === p.id);
    card.setAttribute('aria-pressed', String(r.preset === p.id));
    return card;
  }));
  const card = (title, sub, tag, selected, onclick, glyph = '⛰') => zbCard({ title, sub, tags: [tag], glyph, label: 'Map', selected, onclick });
  const pick = (kind, size = r.size) => () => { r.kind = kind; r.size = size; if (kind === 'custom') $('rustnew-size').value = size; renderRustNew(); };
  fill($('rustnew-maps'),
    RUST_MAPS.map((m) => card(m.title, m.sub, `${m.size} · about ${formatMb(rustMemoryMb(m.size))} memory`, r.kind === 'size' && r.size === m.size, pick('size', m.size))),
    card('Your own size', 'Choose the exact number.', '1500 to 6000', r.kind === 'custom', pick('custom'), '#'),
    card('A map from a link', 'One you found on RustMaps, or a custom map somebody made.', 'RustMaps or .map file', r.kind === 'link', pick('link'), '🔗'));
  $('rustnew-size-row').classList.toggle('hidden', r.kind !== 'custom');
  $('rustnew-link-row').classList.toggle('hidden', r.kind !== 'link');
  $('rustnew-seed-row').classList.toggle('hidden', r.kind === 'link');
  checkRustForm();
}

const mapsPage = (text) => /rustmaps\.com\/map\/(\d+)_(\d+)/i.exec(text);

function rustNewSize() {
  const r = state.rustNew;
  if (r.kind === 'link') return Number((mapsPage($('rustnew-link').value) || [])[1]) || 4000;
  return r.kind === 'custom' ? Number($('rustnew-size').value) : r.size;
}

const goodSeed = (seed) => !seed || (/^\d{1,10}$/.test(seed) && Number(seed) <= 2147483647);

function checkRustForm() {
  const r = state.rustNew;
  if (!r) return false;
  const size = rustNewSize();
  const players = Number($('rustnew-max').value);
  const link = $('rustnew-link').value.trim();
  const need = rustMemoryMb(size || 0);
  $('rustnew-memory').textContent = r.kind === 'link' && !mapsPage(link) ? 'How much memory it needs depends on the map. Most use 7 to 10 GB.'
    : REMOTE ? `The server will use about ${formatMb(need)} of memory, and ${PLACE} has ${formatMb(window.EZHOST.availableMb || state.totalMemoryMb)} free right now.${need > (window.EZHOST.availableMb || state.totalMemoryMb) ? ' Pick a smaller map, or stop another server first.' : ' It grows as people build.'}`
    : need > state.totalMemoryMb * 0.6
      ? `This map needs about ${formatMb(need)} of memory, and this PC has ${formatMb(state.totalMemoryMb)} in total. The game needs a lot of memory too, so pick a smaller map if you also play on this PC.`
      : `The server will use about ${formatMb(need)} of this PC's ${formatMb(state.totalMemoryMb)} of memory. It grows as people build.`;
  return requireFields('rustnew-required', 'rustnew-create', [
    [$('rustnew-name').value.trim().length > 0, 'Give the server a name.', $('rustnew-name')],
    [Number.isInteger(players) && players >= 1 && players <= 200, 'Set max players to a number from 1 to 200.', $('rustnew-max')],
    [r.kind !== 'custom' || (Number.isInteger(size) && size >= 1500 && size <= 6000), 'Set the map size to a number from 1500 to 6000.', $('rustnew-size')],
    [r.kind !== 'link' || /^https?:\/\/\S+$/i.test(link), 'Paste the link to the map.', $('rustnew-link')],
    [r.kind === 'link' || goodSeed($('rustnew-seed').value.trim()), 'A map seed is a number from 0 to 2147483647. Leave it empty for a random map.', $('rustnew-seed')],
  ]);
}

async function createRustServer(event) {
  event.preventDefault();
  for (const id of RUSTNEW_FIELDS) $(id).dataset.touched = '1';
  if (!checkRustForm()) return;
  const r = state.rustNew;
  const button = $('rustnew-create');
  button.disabled = true;
  if (r.kind === 'link') button.textContent = 'Checking the map…';
  const created = await attempt(() => api.createRust({
    name: $('rustnew-name').value.trim(),
    worldSize: rustNewSize(),
    seed: r.kind === 'link' ? '' : $('rustnew-seed').value.trim(),
    mapLink: r.kind === 'link' ? $('rustnew-link').value.trim() : '',
    preset: r.preset,
    plugins: $('rustnew-plugins').checked,
    friendsOnly: $('rustnew-friends').checked,
    openPort: $('rustnew-port').checked,
    hostSteamId: $('rustnew-host').value || null,
    settings: { maxPlayers: Number($('rustnew-max').value) },
  }));
  button.disabled = false;
  button.textContent = 'Create server';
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
    ...[...(REMOTE ? [] : [['You, on this PC', info.local]]), ...info.lan.map((l) => ['Same Wi-Fi / home network', l.address])]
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

/** Steps for opening the port by hand, filled in with the real numbers. */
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
      row('Protocol', info.invite && info.invite.enabled ? 'UDP and TCP' : 'UDP'),
      info.phone && info.phone.on ? row('For the phone app, a second entry', `${info.phone.port} TCP`) : null,
      c.lanIp ? row(REMOTE ? `${PLACE}'s address` : 'This PC\'s address', c.lanIp) : null));
}

/** The text to send to a friend: the link, and what to do when the link is no use. */
function rustInviteText(info) {
  const s = current();
  const c = info.connection || {};
  const link = info.invite && info.invite.url;
  return [
    `Join my Rust server "${s.name}"!`,
    link ? `Open this and press Join: ${link}` : null,
    c.address ? `${link ? 'If Rust is already open' : 'In Rust'}, press F1 and paste: client.connect ${c.address}` : null,
  ].filter(Boolean).join('\n');
}

function renderRustOnline() {
  const s = current();
  if (!isRust()) return;
  const info = state.rustJoin[s.id];
  const box = $('online-box');
  renderRustInvite(info);
  if (!info || !info.connection) {
    fill(box, el('p', { class: 'muted' }, 'Start the server to see how your friends can join.'), renderRustFirewall(info));
    renderRustSteps(null, Boolean(info && info.invite && info.invite.enabled));
    return;
  }
  const c = info.connection;
  const invite = info.invite || {};
  const command = c.address ? `client.connect ${c.address}` : null;
  const again = el('button', { class: 'btn btn-ghost', type: 'button', onclick: (e) => recheckRust(e.target) }, 'Check again');
  const good = c.state === 'open';
  const unsure = c.state === 'manual' || c.state === 'conflict';
  const useLink = Boolean(invite.enabled && invite.live && invite.url && (good || unsure));
  fill(box,
    useLink ? el('div', { class: 'address-big' }, el('code', {}, invite.url), copyButton(invite.url, 'Copy link'), copyButton(rustInviteText(info), 'Copy message')) : null,
    command && (good || unsure) ? (useLink
      ? el('div', { class: 'address' }, el('span', { class: 'who' }, 'Or in Rust, press F1 and paste'), el('code', {}, command), copyButton(command))
      : el('div', { class: 'address-big' }, el('code', {}, command), copyButton(command))) : null,
    c.state === 'checking' ? el('p', { class: 'muted' }, c.message)
      : good ? el('div', { class: 'row wrap' }, el('span', { class: 'dot online' }), el('span', { class: 'grow' }, c.message), again)
        : el('div', { class: `notice${unsure ? '' : ' error'}` },
          el('strong', {}, unsure ? 'One more step before friends can join' : 'Friends cannot connect yet'),
          el('p', {}, c.message),
          el('div', { class: 'row wrap' }, again,
            c.state === 'shared' ? el('button', { class: 'btn btn-ghost', type: 'button', onclick: () => attempt(() => api.openExternal('https://www.zerotier.com/download/')) }, 'Open the ZeroTier website') : null)),
    good && useLink && !invite.reachable ? el('p', { class: 'muted small' }, `Your router did not open the invite page (TCP ${info.port}). If the link does not open for a friend, send them the line for the F1 console instead.`) : null,
    info.tailscale ? rustTailscale(info) : null,
    renderRustFirewall(info),
    unsure || !info.openPort ? rustPortSteps(info) : null,
    rustPhone(info));
  renderRustSteps(good || unsure ? command : null, useLink);
}

/** The Rust+ phone app: how to pair, or what is in the way. */
function rustPhone(info) {
  const { phone } = info;
  if (!phone || !phone.on || !info.running) return null;
  if (!phone.problem) return el('p', { class: 'muted small' }, phone.ready ? 'Phone app: in the game, press Esc, open Rust+ and choose "Pair with server".' : 'Phone app: Rust is still setting it up. This can take a few minutes after a start.');
  return el('div', { class: 'notice' },
    el('strong', {}, 'The Rust+ phone app cannot reach this server'),
    el('p', {}, `The game itself works fine. For the phone app, your router also has to send TCP port ${phone.port} to ${REMOTE ? PLACE : 'this PC'}.`),
    el('div', { class: 'row wrap' }, el('button', { class: 'btn btn-ghost', type: 'button', onclick: async (e) => {
      const id = state.selectedId;
      e.target.disabled = true;
      e.target.textContent = 'Trying…';
      const next = await attempt(() => api.retryRustPhone(id));
      if (next) info.phone = next;
      if (id === state.selectedId) renderRustOnline();
      if (next) toast(next.problem ? 'Still no way in for the phone app' : next.ready ? 'The phone app works. You can pair in the game now.' : 'Rust is still trying. Look again in a few minutes.');
    } }, 'Try again')));
}

/** The way in that needs no open port at all. */
function rustTailscale(info) {
  const command = `client.connect ${info.tailscale}`;
  return el('div', {},
    el('div', { class: 'address' }, el('span', { class: 'who' }, 'Over Tailscale, press F1 and paste'), el('code', {}, command), copyButton(command)),
    el('p', { class: 'muted small' }, `Works for you, and for friends you share ${REMOTE ? PLACE : 'this PC'} with in Tailscale. Your router stays closed.`),
    tailscaleLimit(info.gamePorts));
}

/** Sharing opens everything on that computer to a friend, so this is the rule that leaves only the games. */
function tailscaleLimit(ports) {
  const rules = `"grants": [
  {"src": ["autogroup:member", "autogroup:tagged"], "dst": ["*"], "ip": ["*"]},
  {"src": ["autogroup:shared"], "dst": ["*"], "ip": ${JSON.stringify(ports).replaceAll(',', ', ')}}
],`;
  return el('details', { class: 'lan' },
    el('summary', {}, `Before you share it: let friends reach the ${ports.length > 1 ? 'games' : 'game'} and nothing else`),
    el('p', { class: 'muted small' }, `Somebody you share ${REMOTE ? PLACE : 'this PC'} with can normally reach everything it offers in Tailscale. Open the Access controls page in Tailscale, and put this in place of the "grants" part that lets everybody reach everything ("src": ["*"]). Your own devices keep working as before. If you make another server later, look here again: its port is then in the list too.`),
    el('pre', { class: 'small' }, rules),
    copyButton(rules));
}

/** The Invite link card on the Friends' setup tab. */
function renderRustInvite(info) {
  const invite = info && info.invite;
  if (!invite) return;
  const can = hasPermission('settings');
  $('invite-enabled').checked = invite.enabled;
  $('invite-enabled').disabled = !can;
  $('invite-label').textContent = invite.enabled ? 'On' : 'Off';
  const change = async (options, done) => {
    const next = await attempt(() => api.setRustInvite(state.selectedId, options));
    if (next) { info.invite = next; if (done) toast(done); }
    renderRustOnline();
  };
  $('invite-enabled').onchange = (e) => change({ enabled: e.target.checked });
  fill($('rust-invite'),
    el('p', {}, 'Your friends open one link, see your server and the map, and press ', el('strong', {}, 'Join'), '. Steam starts Rust and connects them. The first press also puts them on your friends list, so you do not have to look up anyone\'s Steam ID.'),
    !invite.enabled ? el('p', { class: 'muted small' }, `The link is off. Friends join with the console line and you approve them on the Players tab.${REMOTE ? ` Turning it on shows a small page on ${PLACE} to whoever has the link, and your router then has to forward TCP port ${info.port} as well.` : ''}`)
      : invite.live ? el('div', { class: 'row wrap' },
        el('button', { class: 'btn', type: 'button', onclick: () => attempt(() => api.openExternal(REMOTE ? invite.home : invite.here)) }, 'See what friends see'),
        invite.home ? copyButton(invite.home, 'Copy link for the same Wi-Fi') : null,
        can ? el('button', { class: 'btn btn-ghost', type: 'button', onclick: async () => {
          if (await confirmDialog('The old link stops working. Friends who already joined stay on your list.', { title: 'Make a new link?', confirmText: 'Make new link', danger: false })) change({ renew: true }, 'New link ready');
        } }, 'Make a new link') : null)
        : el('p', { class: 'muted small' }, 'The link works while the server is running.'),
    invite.enabled ? el('p', { class: 'muted small' }, 'Only share it with people you trust: whoever has the link can join. Each press lets one new person in.') : null);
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

function renderRustSteps(command, useLink = false) {
  const s = current();
  const wl = state.rustFriendsOnly !== false;
  const home = s && state.rustJoin[s.id] && state.rustJoin[s.id].lan[0];
  const byHand = el('ol', { class: 'zb-join-steps' },
    el('li', {}, 'Open Rust and wait for the main menu.'),
    el('li', {}, 'Press ', el('strong', {}, 'F1'), ' to open the console.'),
    el('li', {}, 'Paste ', command ? el('code', {}, command) : 'the line from Share with friends', ' and press Enter.'));
  fill($('rust-join'),
    useLink ? [
      el('ol', { class: 'zb-join-steps' },
        el('li', {}, 'Send them the link from ', el('strong', {}, 'Share with friends'), '.'),
        el('li', {}, 'They press ', el('strong', {}, 'Join'), ' on the page. Rust starts and connects by itself.')),
      el('h4', { class: 'plug-group' }, 'If Rust is already open'), byHand] : byHand,
    wl && !useLink ? el('p', { class: 'muted small' }, 'Friends only is on. Add them on the Players tab first, or let them try once and press Approve when they show up there.') : null,
    el('p', { class: 'muted small' }, REMOTE ? 'At home you join with ' : 'You are on this PC, so you join with ', el('code', {}, `client.connect ${REMOTE && home ? home.address : `localhost:${s ? s.port : ''}`}`), '.'),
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
    ? 'Only the people below get in. Anyone else is turned away and shows up under "Trying to join". Friends who use your invite link are added by themselves.'
    : 'Anyone who has the address can join. Rust has no server password, so turn this on to choose who gets in.';
  const remove = (p) => async () => {
    if (await attempt(async () => (await api.whitelistRemove(s.id, p.steamId), true))) loadWhitelist();
  };
  fill($('wl-list'),
    wl.players.length ? null : el('li', { class: 'muted' }, REMOTE ? 'Nobody yet. The first person who joins from your home network is added automatically.' : 'Nobody yet. You are added automatically the first time you join from this PC.'),
    wl.players.map((p) => el('li', {}, rustHead(24, { avatar: p.avatar }), p.name, p.isHost ? el('span', { class: 'tag' }, 'You') : null,
      el('button', { type: 'button', title: `Remove ${p.name}`, onclick: remove(p) }, '×'))));
  $('wl-refused').classList.toggle('hidden', !wl.enabled || !wl.refused.length);
  fill($('wl-refused'),
    el('strong', {}, 'Trying to join'),
    el('div', { class: 'join-requests' }, wl.refused.map((p) => el('div', { class: 'join-request' },
      rustHead(32, { avatar: p.avatar }),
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
const itemPicture = (icon) => `https://files.facepunch.com/rust/item/${icon}_512.png`;

async function showRustPlayer(uuid, { quiet = false } = {}) {
  const box = $('player-detail');
  // The refresh every few seconds must not wipe out something being typed or dragged.
  if (quiet && uuid === state.playerUuid && (box.contains(document.activeElement) && document.activeElement.matches('input, select') || !$('player-menu').classList.contains('hidden'))) return;
  const fresh = state.playerUuid !== uuid || !box.dataset.player;
  state.playerUuid = uuid;
  document.querySelectorAll('#player-list li').forEach((li, i) => li.classList.toggle('active', state.playerList[i] && state.playerList[i].uuid === uuid));
  if (fresh && !quiet) fill(box, el('p', { class: 'muted' }, 'Loading…'));
  const id = state.selectedId;
  const p = await (quiet ? api.rustPlayer(id, uuid).catch(() => null) : attempt(() => api.rustPlayer(id, uuid)));
  if (!p || id !== state.selectedId || uuid !== state.playerUuid) return;
  box.dataset.player = uuid;
  drawRustPlayer(box, p);
}

function drawRustPlayer(box, p) {
  const s = current();
  const running = s && s.status === 'running';
  const online = p.online && running;
  const live = p.live;
  const can = Boolean(live || online);
  const run = async (action, args = {}, after = null) => { await playerDo(p, action, args); if (after) after(); };
  const button = (text, action, args, extra = {}) => el('button', { class: `btn${extra.ghost ? ' btn-ghost' : ''}`, type: 'button', disabled: extra.disabled, onclick: async () => {
    if (extra.confirm && !(await confirmDialog(extra.confirm, { title: text, confirmText: text }))) return;
    await run(action, args);
    if (extra.reload) loadPlayers();
  } }, text);
  const where = live && live.grid;
  const mood = online ? `Online now${p.connectedSeconds ? ` for ${Math.max(1, Math.round(p.connectedSeconds / 60))} min` : ''}${p.ping ? ` · ${p.ping} ms` : ''}`
    : live ? 'Asleep in the world' : p.lastPlayed ? `Offline · last seen ${new Date(p.lastPlayed).toLocaleString()}` : 'Has not joined yet';
  const itemInput = el('input', { type: 'text', class: 'item', placeholder: 'Type an item, e.g. wood or hatchet' });
  const countInput = el('input', { type: 'number', class: 'count', min: 1, max: 100000, value: 1, 'aria-label': 'How many' });
  const learnInput = el('input', { type: 'text', class: 'item', placeholder: 'Type an item' });
  rustItems();
  fill(box,
    el('div', { class: 'player-head', oncontextmenu: (e) => openRustPlayerMenu(e, p) },
      rustHead(64, { ...p, asleep: live && !online }),
      el('div', { class: 'grow' },
        el('h2', {}, p.name),
        el('div', { class: 'meta' }, mood),
        el('div', { class: 'meta' }, `${ROLE_NAMES[p.role] || 'Player'}${p.banned ? ' · banned' : ''} · Steam ID ${p.steamId}`)),
      where !== undefined && where !== null ? el('button', { class: 'btn', type: 'button', onclick: () => RustMapView.showPlayer(p.steamId) }, `Show on map${where ? ` (${where})` : ''}`) : null,
      el('button', { class: 'btn btn-ghost', type: 'button', onclick: (e) => openRustPlayerMenu(e, p) }, 'More…')),
    live ? vitals(p, live, run) : null,
    live ? inventory(live, run) : null,
    !live ? el('p', { class: 'muted small' }, !running ? 'Start the server to see health and inventory.'
      : p.note || (p.pluginsOn ? 'Health and inventory show up once they have a character on the map.' : 'Turn on plugins to see and change health and inventory.')) : null,
    el('div', { class: 'zb-player-grid' },
      el('div', { class: 'card' }, el('h4', {}, 'Give an item'),
        el('div', { class: 'row' }, itemPicker(itemInput, rustItems), countInput, el('button', { class: 'btn', type: 'button', disabled: !can, onclick: () => run('give', { item: itemInput.value, count: Number(countInput.value) }) }, 'Give')),
        el('div', { class: 'chips' }, [['Wood', 'wood', 1000], ['Stone', 'stones', 1000], ['Metal', 'metal.fragments', 500], ['Scrap', 'scrap', 250], ['Beans', 'can.beans', 10], ['Syringes', 'syringe.medical', 5]]
          .map(([name, item, count]) => el('button', { type: 'button', class: 'chip', disabled: !can, onclick: () => run('give', { item, count }) }, el('img', { src: itemPicture(item), alt: '', class: 'chip-item' }), `${count} ${name.toLowerCase()}`)))),
      live ? el('div', { class: 'card' }, el('h4', {}, 'Blueprints'),
        el('p', { class: 'muted small' }, `Knows ${live.blueprints} of ${live.allBlueprints} that can be learned.`),
        el('div', { class: 'row' }, itemPicker(learnInput, rustItems), button('Teach', 'learn', {}, {})),
        el('div', { class: 'row' }, button('Teach everything', 'learn', { item: '*' }, { ghost: true, confirm: `Teach ${p.name} every blueprint in the game? This cannot be undone without a new map that resets blueprints.` }))) : null,
      el('div', { class: 'card' }, el('h4', {}, 'Rights'),
        el('div', { class: 'row' },
          p.role === 'owner' ? null : button('Make admin', 'op', {}, { reload: true }),
          p.role === 'moderator' ? null : button('Make moderator', 'moderator', {}, { reload: true }),
          p.role ? button('Remove rights', 'deop', {}, { reload: true }) : null),
        el('div', { class: 'muted small' }, 'They need to leave and join again for this to work in the game.'))));
  const teach = learnInput.closest('.row');
  if (teach) teach.querySelector('button.btn').onclick = () => run('learn', { item: learnInput.value });
}

function vitals(p, live, run) {
  const bar = (name, kind, value, max) => {
    const out = el('strong', {}, String(Math.round(value)));
    const input = el('input', { type: 'range', class: `vital ${kind}`, min: 0, max: Math.round(max), value: Math.round(value), 'aria-label': name });
    const paint = () => input.style.setProperty('--fill', `${(input.value / input.max) * 100}%`);
    input.addEventListener('input', () => { out.textContent = input.value; paint(); });
    input.addEventListener('change', () => { input.blur(); run('vitals', { [kind]: Math.max(kind === 'health' ? 1 : 0, Number(input.value)) }); });
    paint();
    return el('label', { class: 'vital-row' }, el('span', {}, name), input, el('span', { class: 'vital-number' }, out, el('span', { class: 'muted small' }, ` / ${Math.round(max)}`)));
  };
  const states = [live.dead ? 'Dead' : null, live.wounded ? 'Knocked down' : null, live.bleeding > 0 ? 'Bleeding' : null, live.radiation > 0 ? `Radiation ${Math.round(live.radiation)}` : null, live.temperature < 5 ? 'Freezing' : live.temperature > 45 ? 'Overheating' : null].filter(Boolean);
  return el('div', { class: 'vitals' },
    bar('Health', 'health', live.health, live.maxHealth),
    bar('Food', 'food', live.food, live.maxFood),
    bar('Water', 'water', live.water, live.maxWater),
    el('div', { class: 'row wrap' },
      el('button', { class: 'btn', type: 'button', onclick: () => run('heal') }, 'Heal and feed'),
      el('button', { class: `chip${live.safe ? ' on' : ''}`, type: 'button', 'aria-pressed': String(Boolean(live.safe)), title: 'No damage, hunger, cold or radiation until you turn it off or the server restarts', onclick: () => run('protect', { on: !live.safe }) }, 'Can\'t be hurt'),
      el('button', { class: `chip${live.hidden ? ' on' : ''}`, type: 'button', 'aria-pressed': String(Boolean(live.hidden)), disabled: !live.online, title: 'Other players, animals and enemies cannot see them', onclick: () => run('hide', { on: !live.hidden }) }, 'Invisible'),
      states.map((t) => el('span', { class: 'badge warn' }, t))));
}

function inventory(live, run) {
  const slot = (item, name) => {
    if (!item) return el('div', { class: 'rslot', title: name || null });
    const cell = el('button', { type: 'button', class: `rslot filled${item.blueprint ? ' blueprint' : ''}`, title: `${item.name}${item.amount > 1 ? ` × ${item.amount}` : ''}${item.condition !== null ? ` · ${item.condition} % condition` : ''}` },
      el('img', { src: itemPicture(item.icon), alt: item.name, loading: 'lazy', onerror: (e) => e.target.replaceWith(el('span', { class: 'rslot-name' }, item.name)) }),
      item.amount > 1 ? el('span', { class: 'rslot-count' }, `×${item.amount.toLocaleString('en-US')}`) : null);
    if (item.condition !== null) {
      const wear = el('span', { class: `rslot-wear${item.condition < 25 ? ' low' : ''}` });
      wear.style.height = `${item.condition}%`;
      cell.append(wear);
    }
    const menu = (e) => rustMenu(e, [
      { label: item.name },
      item.condition === null && !item.blueprint ? { text: 'Change the amount…', run: () => changeAmount(item, run) } : null,
      item.condition !== null ? { text: 'Repair fully', disabled: item.condition >= 100, run: () => run('item-repair', { uid: item.uid }) } : null,
      { text: 'Remove', danger: true, run: () => run('item-remove', { uid: item.uid }) },
    ].filter(Boolean));
    cell.onclick = menu;
    cell.oncontextmenu = menu;
    return cell;
  };
  const grid = (bag, name, columns) => {
    const cells = Array.from({ length: Math.max(bag.size, ...bag.items.map((i) => i.slot + 1), 0) }, (_, i) => slot(bag.items.find((x) => x.slot === i)));
    return el('div', { class: 'inv-section' }, el('h4', {}, name), el('div', { class: `rust-inv c${columns}` }, cells));
  };
  const empty = ![live.main, live.belt, live.wear].some((b) => b.items.length);
  return el('div', {},
    el('div', { class: 'rust-invs' }, grid(live.main, 'Inventory', 6), el('div', {}, grid(live.wear, 'Wearing', 4), grid(live.belt, 'Hotbar', 6))),
    el('div', { class: 'row' }, el('span', { class: 'muted small grow' }, 'Press an item to change, repair or remove it.'),
      el('button', { class: 'btn btn-ghost', type: 'button', disabled: empty, onclick: async () => {
        if (await confirmDialog('Everything they carry and wear is gone for good.', { title: 'Empty the inventory?', confirmText: 'Empty it' })) run('clear');
      } }, 'Empty inventory')));
}

async function changeAmount(item, run) {
  const answer = await fileNameDialog(`How many ${item.name}?`, String(item.amount));
  if (answer === null) return;
  const amount = Number(answer);
  if (!Number.isInteger(amount) || amount < 1 || amount > 1000000) return toast('Type a whole number from 1 to 1000000.', true);
  run('item-amount', { uid: item.uid, amount });
}

const HOW_MANY = [['One', 1], ['Three', 3], ['Six', 6], ['Twelve', 12]];

/** Pick a vehicle, or animals and enemies and how many, and place them at `where` ({ x, z } or { player }). */
async function rustPlaceMenu(event, id, alive, where, done) {
  const all = await attempt(() => api.rustVehicles(id));
  if (!all) return;
  const place = async (thing, count) => {
    const made = await attempt(() => api.rustMapAction(id, 'spawn', { vehicle: thing.id, count, ...where }));
    if (made) { toast(`${thing.name}${(made.count || 1) > 1 ? ` × ${made.count}` : ''} placed ${where.player ? 'near them' : 'on the map'}`); if (done) done(); }
  };
  const items = [];
  for (const group of new Set(all.filter((v) => v.alive === alive).map((v) => v.group))) {
    items.push({ label: group });
    for (const v of all.filter((q) => q.group === group)) {
      items.push({ text: v.name, run: () => (alive
        ? rustMenu(event, [{ label: `${v.name}: how many?` }, ...HOW_MANY.map(([text, count]) => ({ text, run: () => place(v, count) }))])
        : place(v)) });
    }
  }
  rustMenu(event, items);
}

function openRustPlayerMenu(event, player, extra = []) {
  const s = current();
  const running = s && s.status === 'running';
  const online = running && player.online;
  const linked = Boolean((state.rustJoin[s.id] || {}).linked) || Boolean(player.live) || Boolean(player.inWorld);
  // With plugins on, people who are asleep in the world can be moved too.
  const movable = online || (running && linked);
  const busy = s && ['starting', 'stopping'].includes(s.status);
  const others = state.playerList.filter((x) => (x.online || (linked && x.lastPlayed)) && x.uuid !== player.uuid).slice(0, 6);
  const ask = (text, message, action, danger = true) => async () => {
    if (await confirmDialog(message, { title: text, confirmText: text, danger })) { await playerDo(player, action, {}); loadPlayers(); }
  };
  const act = (action, args = {}) => async () => { await playerDo(player, action, args); loadPlayers(); };
  rustMenu(event, [
    { label: `${player.name} · ${online ? 'online' : player.inWorld || player.live ? 'asleep' : 'offline'}` },
    ...extra,
    extra.length ? null : { text: 'Show on the map', disabled: !running, run: () => RustMapView.showPlayer(player.steamId) },
    player.role === 'owner' ? { text: 'Remove admin', disabled: busy, run: act('deop') }
      : { text: 'Make admin', disabled: busy, run: ask('Make admin', `Make ${player.name} an admin? Admins can use every command, including giving items and flying.`, 'op', false) },
    player.whitelisted ? { text: 'Remove from friends list', danger: true, run: async () => { await attempt(() => api.whitelistRemove(s.id, player.steamId)); loadPlayers(); } }
      : { text: 'Add to friends list', run: () => addRustFriend(player.steamId) },
    { text: 'Open Steam profile', run: () => attempt(() => api.openExternal(`https://steamcommunity.com/profiles/${player.steamId}`)) },
    { label: 'Teleport' },
    ...others.map((o) => ({ text: `Send to ${o.name}`, disabled: !movable, run: act('tp-to', { target: o.steamId }) })),
    ...others.map((o) => ({ text: `Bring ${o.name} here`, disabled: !movable, run: act('tp-from', { target: o.steamId }) })),
    others.length ? null : { text: 'Nobody else to send them to', disabled: true, run: () => {} },
    { label: 'Send to them' },
    { text: 'A vehicle…', disabled: !movable || !linked, run: () => rustPlaceMenu(event, s.id, false, { player: player.steamId }) },
    { text: 'Animals or enemies…', disabled: !movable || !linked, run: () => rustPlaceMenu(event, s.id, true, { player: player.steamId }) },
    { label: 'Moderation' },
    { text: 'Kill', disabled: !online, danger: true, run: ask('Kill', `Kill ${player.name}? They drop what they carry and respawn.`, 'kill') },
    { text: 'Kick', disabled: !online, danger: true, run: ask('Kick', `Kick ${player.name}? They can join again.`, 'kick') },
    player.banned ? { text: 'Unban', disabled: busy, run: act('pardon') }
      : { text: 'Ban', disabled: busy, danger: true, run: ask('Ban', `Ban ${player.name}? They can no longer join until you unban them.`, 'ban') },
  ].filter((x) => x !== undefined && x !== null));
}

// ---------- make it run smoothly ----------

const ADVICE_ACTIONS = {
  map: ['Choose another map', () => { switchTab('world'); $('rust-world-kind').scrollIntoView({ behavior: 'smooth', block: 'center' }); }],
  fps: ['Limit it to 60', async (id) => { if (await attempt(async () => { await api.perfApplySettings(id); return true; })) toast('Done. It already counts.'); }],
  restart: ['Restart every day at 05:00', async (id) => {
    const tasks = await attempt(() => api.listTasks(id));
    if (tasks && await attempt(() => api.saveTasks(id, [...tasks, { name: 'Daily restart', type: 'restart', frequency: 'daily', time: '05:00', dayOfWeek: 0, warningMinutes: 10, command: '', chainTaskId: null, enabled: true }]))) toast('Scheduled. You can change it under Backups & tasks.');
  }],
};

async function loadRustAdvice() {
  const id = state.selectedId;
  const body = $('perf-body');
  fill(body, el('p', { class: 'muted small' }, 'Checking…'));
  const advice = await attempt(() => api.perfAdvice(id));
  if (!advice || !advice.checks || id !== state.selectedId) return;
  const order = { bad: 0, better: 1, good: 2 };
  fill(body, el('ul', { class: 'advice' }, [...advice.checks].sort((a, b) => order[a.state] - order[b.state]).map((c) => {
    const [text, run] = ADVICE_ACTIONS[c.action] || [];
    return el('li', { class: c.state },
      el('span', { class: 'advice-mark', role: 'img', 'aria-label': { bad: 'Problem', better: 'Could be better', good: 'Fine' }[c.state] }),
      el('div', { class: 'grow' }, el('strong', {}, c.title), el('span', { class: 'muted small' }, c.text)),
      text ? el('button', { class: 'btn', type: 'button', onclick: async () => { await run(id); if (c.action !== 'map') loadRustAdvice(); } }, text) : null);
  })));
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
  $('rust-banner').value = v.headerImage;
  $('rust-url').value = v.url;
  $('rust-openport').checked = v.openPort;
  $('rust-listed').checked = v.listed;
  $('rust-phone').checked = v.phone;
  $('rust-phone-help').textContent = `Team chat, alarms, cameras and the map on your phone. It needs one more port that is open to the internet: TCP ${v.phonePort}.`;
  $('rust-autorestart').checked = s.autoRestart !== false;
  $('rust-saved').textContent = '';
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
      headerImage: $('rust-banner').value.trim(),
      url: $('rust-url').value.trim(),
      openPort: $('rust-openport').checked,
      listed: $('rust-listed').checked,
      phone: $('rust-phone').checked,
    });
    await api.update(s.id, { autoRestart: $('rust-autorestart').checked });
    return result;
  });
  if (!saved) return;
  await refreshServers();
  await loadRustSettings();
  $('rust-saved').textContent = s.status !== 'running' ? 'Saved.' : saved.needsRestart ? 'Saved. Restart the server for the connection and game mode changes.' : 'Saved, and already active on the server.';
}

// ---------- a new map ----------

async function loadRustWorld() {
  const s = current();
  const v = await attempt(() => api.rustSettings(s.id));
  if (!v || !isRust() || s.id !== state.selectedId) return;
  state.rustWorldKind = v.customMap ? 'link' : 'made';
  $('rust-world-size').value = v.worldSize;
  $('rust-world-seed').value = '';
  $('rust-world-link').value = v.customMap ? v.customMap.url : '';
  $('rust-world-now').textContent = v.customMap ? `Now: "${v.customMap.name}" from a link.` : `Now: size ${v.worldSize}, seed ${v.seed}${v.hasWorld || ['running', 'starting'].includes(s.status) ? '' : ', built on the next start'}.`;
  renderRustWorldKind();
  renderRustActions();
}

function renderRustWorldKind() {
  const kind = state.rustWorldKind;
  const s = current();
  fill($('rust-world-kind'), [['made', 'Made for me'], ['link', 'From a link']].map(([id, text]) => el('button', { type: 'button', class: `chip${kind === id ? ' on' : ''}`, 'aria-pressed': String(kind === id), onclick: () => { state.rustWorldKind = id; renderRustWorldKind(); } }, text)));
  $('rust-world-made').classList.toggle('hidden', kind === 'link');
  $('rust-world-linked').classList.toggle('hidden', kind !== 'link');
  const locked = ['starting', 'running', 'stopping', 'installing'].includes(s.status);
  $('rust-world-new').disabled = locked;
  $('rust-world-note').textContent = locked ? 'Stop the server first.' : '';
}

async function startNewRustWorld() {
  const s = current();
  const linked = state.rustWorldKind === 'link';
  const size = Number($('rust-world-size').value);
  const seed = $('rust-world-seed').value.trim();
  const mapLink = $('rust-world-link').value.trim();
  if (linked && !/^https?:\/\/\S+$/i.test(mapLink)) return toast('Paste the link to the map.', true);
  if (!linked && (!Number.isInteger(size) || size < 1500 || size > 6000)) return toast('Set the map size to a number from 1500 to 6000.', true);
  if (!linked && !goodSeed(seed)) return toast('A map seed is a number from 0 to 2147483647.', true);
  const wipe = $('rust-world-blueprints').checked;
  if (!(await confirmDialog(`Start "${s.name}" over on a new map? Every base, item and player position is removed${wipe ? ', and everyone forgets their blueprints' : '; learned blueprints stay'}. A backup is saved first, so you can go back from the Backups tab.`, { title: 'Start a new map?', confirmText: 'Start new map' }))) return;
  const button = $('rust-world-new');
  button.disabled = true;
  $('rust-world-note').textContent = linked ? 'Checking the map, then saving a backup…' : 'Saving a backup first…';
  const done = await attempt(() => api.newRustWorld(s.id, { ...(linked ? { mapLink } : { worldSize: size, seed }), resetBlueprints: wipe }));
  if (done) toast('Ready. The new map is built on the next start.');
  await refreshServers();
  loadRustWorld();
  if (done) RustMapView.open(s.id);
}

/** Opens the task form with a weekly new map filled in. */
function planRustWorld() {
  switchTab('backups');
  $('task-name').value = 'New map';
  $('task-type').value = 'new-map';
  $('task-frequency').value = 'weekly';
  $('task-day').value = '4';
  $('task-time').value = '18:00';
  $('task-warning').value = '15';
  updateTaskFields();
  $('task-form').scrollIntoView({ block: 'center' });
  $('task-name').focus();
}

// ---------- actions for everyone ----------

function renderRustActions() {
  const s = current();
  if (!isRust()) return;
  const running = s.status === 'running';
  const act = (label, action, done, args) => el('button', { class: 'chip', type: 'button', disabled: !running, onclick: async () => {
    const r = await attempt(async () => { await api.rustServerAction(s.id, action, args); return true; });
    if (r) { toast(done); RustMapView.refresh(); }
  } }, label);
  const group = (name, ...buttons) => el('div', { class: 'act-group' }, el('span', { class: 'rule-label' }, name), el('div', { class: 'chips' }, buttons));
  fill($('rust-action-buttons'),
    group('Time', act('Morning', 'day', 'It is 9:00 in the game'), act('Night', 'night', 'It is 21:00 in the game'),
      act('Stop the clock', 'freeze-time', 'Time stands still', { on: true }), act('Let time run', 'freeze-time', 'Time runs again', { on: false })),
    group('Weather', act('Clear', 'weather', 'Clear sky', { scene: 'Clear' }), act('Clouds', 'weather', 'Clouds are coming', { scene: 'Overcast' }), act('Fog', 'weather', 'Fog is coming', { scene: 'Fog' }),
      act('Rain', 'weather', 'Rain is coming', { scene: 'RainHeavy' }), act('Storm', 'weather', 'A storm is coming', { scene: 'Storm' }), act('Dust', 'weather', 'Dust is coming', { scene: 'Dust' }), act('By itself', 'weather', 'The weather changes by itself again', {})),
    group('Send now', act('Airdrop', 'airdrop', 'A plane is on its way'), act('Attack helicopter', 'heli', 'The helicopter is on its way'), act('Cargo ship', 'cargo', 'The cargo ship is on its way'),
      act('Chinook', 'chinook', 'The Chinook is on its way'), act('Bradley', 'bradley', 'Bradley is on the roads'), act('Patrol boats', 'boats', 'Patrol boats are at sea'), act('Travelling vendor', 'vendor', 'The vendor is on the road'), act('Christmas presents', 'christmas', 'Presents are out')),
    group('World', act('Save now', 'save', 'World saved')));
  $('rust-msg').disabled = !running;
}

/** The server started, stopped or finished loading plugins: bring the open tab up to date. */
function refreshRustTab() {
  const open = (name) => !$(`tab-${name}`).classList.contains('hidden');
  const id = state.selectedId;
  if (open('world')) { RustMapView.open(id); renderRustWorldKind(); renderRustActions(); }
  if (open('mods')) RustPluginsView.open(id);
  if (open('rules')) RustRulesView.reload();
  if (open('players')) loadPlayers();
}

function wireRust() {
  $('rustnew-form').onsubmit = createRustServer;
  $('rustnew-form').addEventListener('input', (e) => { if (e.target.id) e.target.dataset.touched = '1'; checkRustForm(); });
  $('rust-settings-form').onsubmit = saveRustSettings;
  $('rust-world-new').onclick = startNewRustWorld;
  $('rust-world-plan').onclick = planRustWorld;
  $('rust-msg-form').onsubmit = async (e) => {
    e.preventDefault();
    const text = $('rust-msg').value.trim();
    if (!text) return;
    if ((await attempt(async () => { await api.rustServerAction(state.selectedId, 'message', { text }); return true; })) === true) {
      $('rust-msg').value = '';
      toast('Message sent');
    }
  };
  RustMapView.wire();
  RustPluginsView.wire();
  RustRulesView.wire();
  api.onRust((id) => { if (id === state.selectedId) loadRustJoin(id); });
}
