// "Friends' setup" for a Minecraft server: one file that brings the mods, the
// extras you pick and the server itself, and how to join without it.
/* global api, el, $, fill, attempt, toast, state, current, hasPermission, copyButton, formatCount, icon, REMOTE, PLACE */
const Friends = (() => {
  const v = { id: null, data: null, made: null, busy: false, found: null, kind: 'pack', query: '', ticket: 0 };
  const KINDS = { pack: 'Resource packs', mod: 'Mods', shader: 'Shaders' };
  const WAYS = { tailscale: 'Tailscale', public: 'Public address', home: 'Only at home', custom: 'Another address' };
  const APP = 'https://modrinth.com/app';
  const mayChange = () => hasPermission('settings');
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  async function open(id) {
    if (v.id !== id) Object.assign(v, { id, data: null, made: null, found: null, query: '' });
    render();
    await reload();
  }

  async function reload() {
    const { id } = v;
    const data = await attempt(() => api.friendPack(id));
    if (!data || v.id !== id || state.selectedId !== id) return;
    v.data = data;
    render();
  }

  async function save(patch, { all = true } = {}) {
    const { id } = v;
    const data = await attempt(() => api.saveFriendPack(id, patch));
    if (v.id !== id) return;
    if (data) v.data = data;
    v.made = null;
    if (all || !data) render();
    else renderFile();
  }

  // ---------- the file ----------

  /** What a friend has to do, as plain sentences. Used on the screen and in the message to send. */
  function steps(d) {
    const name = current().name;
    const once = [];
    if (d.addressKind === 'tailscale') once.push('Install Tailscale (tailscale.com/download), sign in, and open the invite link.');
    once.push(`Install the free Modrinth App (${APP}) and sign in with your Minecraft account.`);
    once.push('Double-click the file. The app warns that it does not know it, because it was made just for you: choose "Install anyway", not the green button.');
    once.push(`When it is done, click "${name}", then "Quickplay". Click the three dots next to the server, then "Create shortcut".`);
    return { once, play: 'Double-click the new icon on your desktop. Minecraft starts and goes straight into the server.' };
  }

  function message(d) {
    const s = steps(d);
    return [`Come play Minecraft with me on "${current().name}"! The file is for you.`, '', 'Once:', ...s.once.map((x, i) => `${i + 1}. ${x}`), '', `Every time:${d.addressKind === 'tailscale' ? ' check that Tailscale is on.' : ''} ${s.play}`,
      ...(d.address ? ['', `If it ever asks for an address: ${d.address}`] : [])].join('\n');
  }

  async function saveFile() {
    const { id } = v;
    v.busy = true;
    renderFile();
    const made = await attempt(() => api.exportFriendPack(id));
    if (v.id !== id) return;
    v.busy = false;
    if (made) v.made = made;
    renderFile();
  }

  function renderFile() {
    const d = v.data;
    const box = $('friends-file');
    if (!d) return fill(box, el('h3', {}, 'One file for your friends'), el('p', { class: 'muted' }, 'Looking…'));
    if (!d.installed) return fill(box, el('h3', {}, 'One file for your friends'), el('p', { class: 'muted' }, 'Ready once the server has finished installing.'));
    const extras = d.extras.filter((x) => x.on).length + d.added.length;
    const s = steps(d);
    const { made } = v;
    fill(box,
      el('h3', {}, 'One file for your friends'),
      el('p', { class: 'muted' }, 'Mods, resource packs and this server are already inside. They open it once, then press play.'),
      el('div', { class: 'tags' },
        el('span', { class: 'tag' }, `Minecraft ${d.minecraft}`),
        d.modpack ? el('span', { class: 'tag' }, 'The whole modpack') : d.serverLoader !== 'vanilla' && d.serverLoader !== 'paper' ? el('span', { class: 'tag' }, 'Mods your server needs') : null,
        extras ? el('span', { class: 'tag' }, count(extras, 'extra')) : null,
        d.address ? el('span', { class: 'tag' }, `Joins ${d.address}`) : el('span', { class: 'tag warn' }, 'No address yet')),
      el('div', { class: 'row wrap friends-do' },
        el('button', { class: 'btn btn-primary', type: 'button', disabled: v.busy, onclick: saveFile }, v.busy ? 'Making the file…' : 'Save the file'),
        copyButton(message(d), 'Copy the message for them')),
      made ? el('p', { class: 'small' }, `Saved ${made.file}: ${[count(made.mods, 'mod'), made.packs ? count(made.packs, 'resource pack') : null, made.shaders ? count(made.shaders, 'shader') : null].filter(Boolean).join(', ')}.`,
        made.skipped.length ? ` Not available for this version: ${made.skipped.join(', ')}.` : '', made.sizeMb > 9 ? ` It is ${made.sizeMb} MB, too big for most chats: share it with Google Drive or OneDrive.` : ' Send it in a chat.', ' To play yourself, double-click it too.') : null,
      d.addressKind === 'home' ? el('p', { class: 'small warn-text' }, 'This address only works in your own home. Set up "Share with friends" above first, then save the file again.') : null,
      el('div', { class: 'friends-steps' },
        el('div', {}, el('h4', {}, 'They do once'), el('ol', { class: 'steps-list' }, s.once.map((x) => el('li', {}, x)))),
        el('div', {}, el('h4', {}, 'Every time'), el('p', {}, s.play), el('p', { class: 'muted small' }, 'No icon? The green Play button next to the server, under "Quickplay", does the same.'))),
      el('details', { class: 'lan' }, el('summary', {}, 'Which address is in the file'),
        el('div', { class: 'segmented' }, [...d.addresses.map((a) => a.kind), 'custom'].map((kind) => el('button', { type: 'button', class: d.addressKind === kind ? 'on' : '', disabled: !mayChange(), onclick: () => (kind === 'custom' && !d.custom ? box.querySelector('.friends-custom input').focus() : save({ address: kind }, { all: false })) }, WAYS[kind]))),
        el('form', { class: 'search friends-custom', onsubmit: (e) => { e.preventDefault(); const custom = e.target.elements.address.value; save({ custom, address: custom.trim() ? 'custom' : 'tailscale' }, { all: false }); } },
          el('input', { name: 'address', type: 'text', value: d.custom, maxlength: 120, placeholder: 'Another address, e.g. the one Tailscale shows your friend', autocomplete: 'off', spellcheck: 'false', disabled: !mayChange() }),
          el('button', { class: 'btn', type: 'submit', disabled: !mayChange() }, 'Use this')),
        el('p', { class: 'muted small' }, 'Saved the file already? Changing this needs a new file, or they edit the server\'s address in the game.')));
  }

  // ---------- extras ----------

  const group = (d, name) => d.extras.filter((x) => x.group === name);

  function toggle(x, on) {
    x.on = on;
    save({ extras: v.data.extras.filter((e) => e.on).map((e) => e.id) }, { all: false });
  }

  function extraRow(x) {
    return el('label', { class: 'plug-card pick' },
      el('span', { class: 'grow' }, el('span', { class: 'plug-title' }, x.title), el('span', { class: 'muted small' }, x.why)),
      el('input', { type: 'checkbox', checked: x.on ? '' : null, disabled: !mayChange(), onchange: (e) => toggle(x, e.target.checked) }));
  }

  function renderExtras() {
    const d = v.data;
    const box = $('friends-extras');
    box.classList.toggle('hidden', !d || !d.installed);
    if (!d || !d.installed) return;
    const has = (slug) => d.added.some((x) => x.slug === slug);
    fill(box,
      el('h3', {}, 'Extras in the file'),
      el('p', { class: 'muted small' }, d.modpack ? 'The modpack has its own set already, so these are all off. They only change a player\'s own game.' : 'These only change a player\'s own game, so they work on your server as it is. Everyone who opens the file gets them.'),
      ['Comfort', 'Looks'].map((name) => (group(d, name).length ? [el('h4', { class: 'plug-group' }, name), el('div', { class: 'plug-cards' }, group(d, name).map(extraRow))] : [])).flat(),
      el('h4', { class: 'plug-group' }, 'Add your own'),
      d.added.length ? el('div', { class: 'chips' }, d.added.map((x) => el('button', { class: 'chip on', type: 'button', title: 'Take it out', disabled: !mayChange(), onclick: () => save({ added: d.added.filter((a) => a !== x) }) }, x.title, ' ✕'))) : null,
      mayChange() ? el('form', { class: 'search friends-search', onsubmit: (e) => { e.preventDefault(); v.query = e.target.elements.q.value.trim(); search(); } },
        el('div', { class: 'segmented' }, Object.entries(KINDS).map(([kind, label]) => el('button', { type: 'button', class: v.kind === kind ? 'on' : '', onclick: (e) => { v.query = e.target.closest('form').elements.q.value.trim(); v.kind = kind; search(); } }, label))),
        el('input', { name: 'q', type: 'search', value: v.query, placeholder: 'Search Modrinth, or leave empty for the most popular', autocomplete: 'off' }),
        el('button', { class: 'btn', type: 'submit' }, 'Search')) : null,
      v.found === 'busy' ? el('p', { class: 'muted small' }, 'Searching…') : null,
      Array.isArray(v.found) ? (v.found.length ? el('div', { class: 'plug-cards' }, v.found.map((x) => el('div', { class: 'plug-card' }, x.iconUrl ? el('img', { class: 'plug-icon', src: x.iconUrl, alt: '' }) : el('span', { class: 'plug-icon letter' }, x.title.slice(0, 1).toUpperCase()),
        el('div', { class: 'grow' }, el('div', { class: 'plug-title' }, x.title), el('p', { class: 'muted small' }, x.description), el('div', { class: 'tags' }, el('span', { class: 'tag' }, `${formatCount(x.downloads)} downloads`))),
        has(x.slug) ? el('span', { class: 'badge good' }, 'In the file') : el('button', { class: 'btn', type: 'button', onclick: () => save({ added: [...d.added, x] }) }, 'Add')))) : el('p', { class: 'muted small' }, `Nothing found for Minecraft ${d.minecraft}.`)) : null);
  }

  async function search() {
    const ticket = ++v.ticket;
    const { id, kind, query } = v;
    v.found = 'busy';
    renderExtras();
    const found = await attempt(() => api.searchFriendExtras(id, kind, query));
    if (ticket !== v.ticket || v.id !== id) return;
    v.found = found || null;
    renderExtras();
  }

  // ---------- without the file ----------

  function renderPlain() {
    const d = v.data;
    const box = $('friends-plain');
    // With a modpack the normal game cannot join, so this would only confuse.
    const plain = d && d.installed && !d.modpack;
    box.classList.toggle('hidden', !plain);
    if (!plain) return;
    const none = el('option', { value: '', selected: d.offer ? null : '' }, 'None');
    const offers = d.offer && !d.offers.some((o) => o.slug === d.offer) ? [...d.offers, { slug: d.offer, title: d.offer }] : d.offers;
    fill(box,
      el('h3', {}, 'Joining without the file'),
      el('p', {}, 'The normal Minecraft launcher works too', d.serverLoader === 'vanilla' || d.serverLoader === 'paper' ? '' : ', unless you added mods that players need', ': version ', el('strong', {}, d.minecraft), ', then Multiplayer, Add Server', d.address ? [', and this address:'] : '.'),
      d.address ? el('div', { class: 'address' }, el('code', {}, d.address), copyButton(d.address)) : null,
      el('label', { class: 'friends-offer' }, el('span', {}, el('strong', {}, 'Resource pack for everyone'), el('br'), el('span', { class: 'muted small' }, d.offerLocked ? 'This server sends one already.' : 'Minecraft offers it when they join. Nothing to install.')),
        el('select', { disabled: !mayChange() || d.offerLocked, onchange: async (e) => {
          const slug = e.target.value;
          await save({ offer: slug || null });
          toast(`${slug ? 'Everyone gets it' : 'No pack is sent'}${current().status === 'running' ? ' after the next restart' : ''}`);
        } }, none, offers.map((o) => el('option', { value: o.slug, selected: o.slug === d.offer ? '' : null }, o.title)))));
  }

  function render() {
    renderFile();
    renderExtras();
    renderPlain();
  }

  /** The address changed (shared, new public address): show it. */
  function refresh(id) {
    if (v.id === id && v.data && !$('tab-friends').classList.contains('hidden')) reload();
  }

  return { open, refresh };
})();
