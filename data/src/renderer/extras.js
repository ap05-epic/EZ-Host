// Minecraft suggestions: modpacks for a new server, plugins for a new Paper
// server, and plugins or server-only mods to add to a server you already have.
/* global addCollection, collectionCards, api, el, $, fill, attempt, toast, state, current, icon, hasPermission, confirmDialog, chooseModrinthPack, choosePaper, formatCount, formatMb, loadMods, refreshServers, PLACE_START */
const Extras = (() => {
  const v = { id: null, data: null, found: null, ticket: 0, busy: new Map(), chosen: null, plugins: null };
  const mayAdd = () => hasPermission(v.data && v.data.kind === 'plugins' ? 'tools' : 'settings');
  const running = () => Boolean(current() && current().status === 'running');
  const groupsOf = (list, key) => [...new Set(list.map((p) => p[key]))].map((name) => [name, list.filter((p) => p[key] === name)]);
  const clean = (err) => String((err && err.message) || err).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

  // ---------- a new server ----------

  /** Suggested modpacks, above the popular ones, while nothing is searched for. */
  async function showPacks(query) {
    const box = $('pack-picks');
    box.classList.toggle('hidden', Boolean(query));
    if (query || box.childElementCount) return;
    const packs = await api.modpackPicks().catch(() => null);
    if (!packs || box.childElementCount) return;
    fill(box,
      el('p', { class: 'muted small' }, 'Good ones to play with a friend. We started each of them on a real server.'),
      el('div', { class: 'pack-grid' }, packs.map((p) => el('button', { class: 'pack-card tall', type: 'button', onclick: () => chooseModrinthPack(p) },
          icon(p.iconUrl),
          el('div', {},
            el('div', { class: 'launcher' }, p.mood),
            el('div', { class: 'title' }, p.title),
            el('div', { class: 'desc' }, `${p.why}${p.note ? ` ${p.note}` : ''}`),
            el('div', { class: 'tags' },
              el('span', { class: 'tag' }, p.friends ? 'Friends install it too' : 'Friends need nothing'),
              el('span', { class: 'tag' }, `${formatMb(p.memoryMb)} memory`)))))));
  }

  /** Plugins to start a new server with. */
  async function showPlugins() {
    const box = $('paper-picks');
    if (v.plugins) return;
    fill(box, el('p', { class: 'muted' }, 'Looking…'));
    v.plugins = await attempt(() => api.minecraftPluginPicks());
    if (!v.plugins) return fill(box);
    v.chosen = new Set(v.plugins.filter((p) => p.first).map((p) => p.slug));
    fill(box, groupsOf(v.plugins, 'group').map(([group, list]) => [
      el('h4', { class: 'plug-group' }, group),
      el('div', { class: 'plug-cards' }, list.map((p) => {
        const box2 = el('input', { type: 'checkbox', checked: v.chosen.has(p.slug) ? '' : null, onchange: (e) => { v.chosen[e.target.checked ? 'add' : 'delete'](p.slug); countPlugins(); } });
        return el('label', { class: 'plug-card pick' }, picture(p),
          el('span', { class: 'grow' }, el('span', { class: 'plug-title' }, p.title), el('span', { class: 'muted small' }, p.why), el('span', { class: 'tags' }, el('span', { class: 'tag' }, p.use))), box2);
      })),
    ]).flat());
    countPlugins();
  }

  const countPlugins = () => { $('paper-continue').textContent = v.chosen.size ? `Continue with ${v.chosen.size} ${v.chosen.size === 1 ? 'plugin' : 'plugins'}` : 'Continue without plugins'; };
  const chosenPlugins = () => [...(v.chosen || [])];
  const picture = (p) => (p.iconUrl ? el('img', { class: 'plug-icon', src: p.iconUrl, alt: '', onerror: (e) => e.target.replaceWith(letter(p)) }) : letter(p));
  const letter = (p) => el('span', { class: 'plug-icon letter' }, p.title.slice(0, 1).toUpperCase());

  // ---------- a server you have ----------

  async function open(id) {
    if (v.id !== id) {
      Object.assign(v, { id, data: null, found: null });
      $('extras-search').value = '';
    }
    $('extras-card').classList.add('hidden');
    await reload();
  }

  async function reload() {
    const id = v.id;
    const data = await api.extras(id).catch(() => null);
    if (id !== v.id || id !== state.selectedId) return;
    v.data = data;
    render();
  }

  function render() {
    const { data } = v;
    const plugins = data && data.kind === 'plugins';
    const workshop = data && data.kind === 'workshop';
    $('extras-card').classList.toggle('hidden', !data || (data.kind !== 'none' && !data.picks.length && !plugins) || !mayAdd());
    if (!data) return;
    $('extras-title').textContent = plugins ? 'Add plugins' : workshop ? 'Good mods to start with' : data.kind === 'mods' ? 'Add mods only the server needs' : 'Want more than plain Minecraft?';
    $('extras-search-form').classList.toggle('hidden', !plugins);
    $('extras-back').classList.toggle('hidden', !v.found);
    if (data.kind === 'none') return renderPlain();
    if (v.found) return renderFound();
    const left = data.picks.filter((p) => p.first && !p.installed);
    const busy = v.busy.get('first set');
    fill($('extras-body'),
      el('p', { class: 'muted small' }, plugins ? 'Your friends join with the normal game and install nothing.' : workshop ? 'From the Steam Workshop. Everyone who joins gets them by itself, nobody installs anything.' : 'Your friends install nothing extra for these. "New places" only changes land nobody has walked on yet.'),
      left.length ? el('div', { class: 'plug-first' },
        el('div', { class: 'grow' }, el('div', { class: 'plug-title' }, 'First time here? Start with these'),
          el('p', { class: 'muted small' }, `${left.map((p) => p.title).join(', ')}. Tested together on a real server.${workshop && running() ? ' Stop the server first.' : ''}`)),
        el('button', { class: 'btn btn-primary', type: 'button', disabled: Boolean(busy) || (workshop && running()), onclick: () => (workshop ? addWorkshop(left) : addAll(left)) }, busy || `Install ${left.length === 1 ? 'it' : `all ${left.length}`}`)) : null,
      groupsOf(data.picks, 'group').map(([group, list]) => [el('h4', { class: 'plug-group' }, group), el('div', { class: 'plug-cards' }, list.map((p) => card(p, [p.use])))]).flat());
    if (workshop) showCollections(data.collections);
  }

  /** Steam collections worth having, one click away. */
  function showCollections(list) {
    $('zb-good').classList.toggle('hidden', !list.length);
    fill($('zb-good-list'), collectionCards(list, null, addCollection));
  }

  /** Steam downloads are quicker in one go than one by one. */
  async function addWorkshop(list) {
    const id = v.id;
    v.busy.set('first set', 'Downloading from Steam…');
    render();
    const done = await attempt(() => api.installZomboidPicks(id, list.map((p) => p.workshopId)));
    v.busy.delete('first set');
    if (done) toast(`${done.added} mods are on. They load when the server starts`);
    if (v.id !== id) return;
    await reload();
    loadMods();
  }

  function renderPlain() {
    fill($('extras-body'), v.data.paperPossible
      ? [el('p', {}, 'Homes, graves, skills and much more, while your friends still join with the normal game. For that this server has to run Paper: the same Minecraft, only faster and with plugins. Your world stays, and a backup is made first.'),
        el('button', { class: 'btn btn-primary', type: 'button', disabled: running() || v.busy.has('paper'), onclick: toPaper }, v.busy.get('paper') || (running() ? 'Stop the server first' : 'Use plugins on this server'))]
      : el('p', { class: 'muted' }, `Plugins need Paper, and Paper has no finished version for Minecraft ${v.data.minecraft} yet. For plugins today, make a new server under "Minecraft with plugins".`));
  }

  async function toPaper() {
    if (!(await confirmDialog('The server will run Paper from now on. Your world stays as it is, and a backup is made first.', { title: 'Use plugins on this server?', confirmText: 'Use plugins', danger: false }))) return;
    v.busy.set('paper', 'Preparing…');
    render();
    const done = await attempt(() => api.changeSoftware(v.id, 'paper', v.data.minecraft));
    v.busy.delete('paper');
    if (done) toast('Ready for plugins');
    await refreshServers();
    await reload();
    loadMods();
  }

  const add = (p, first = true) => (v.data.kind === 'workshop' ? api.installZomboidPicks(v.id, [p.workshopId]) : v.data.kind === 'plugins' ? api.installPlugin(v.id, p.slug || p.id, { backup: first }) : api.addServerMod(v.id, p.slug));

  function card(p, tags) {
    const busy = v.busy.get(p.slug);
    return el('div', { class: 'plug-card' }, picture(p),
      el('div', { class: 'grow' }, el('div', { class: 'plug-title' }, p.title), el('p', { class: 'muted small' }, p.why || p.description), el('div', { class: 'tags' }, tags.filter(Boolean).map((t) => el('span', { class: 'tag' }, t)))),
      p.installed ? el('span', { class: 'badge good' }, 'Installed') : el('button', { class: 'btn', type: 'button', disabled: Boolean(busy) || (v.data.kind === 'workshop' && running()), onclick: () => addOne(p) }, busy || 'Install'));
  }

  async function addOne(p) {
    v.busy.set(p.slug, 'Installing…');
    render();
    const done = await attempt(() => add(p));
    v.busy.delete(p.slug);
    if (done) {
      p.installed = true;
      toast(`${p.title} is installed${running() ? '. Restart the server to use it' : ''}`);
    }
    await reload();
    loadMods();
  }

  async function addAll(list) {
    const id = v.id;
    const wrong = [];
    for (const [i, p] of list.entries()) {
      v.busy.set('first set', `${i + 1} of ${list.length}: ${p.title}…`);
      render();
      await add(p, i === 0).catch((err) => wrong.push(`${p.title} (${clean(err)})`));
      if (v.id !== id) break;
    }
    v.busy.delete('first set');
    if (v.id !== id) return;
    await reload();
    loadMods();
    if (wrong.length) toast(`Installed, but not these: ${wrong.join('; ')}`, true);
    else toast(running() ? 'All installed. Restart the server to use them' : 'All installed. They start with the server');
  }

  async function search() {
    const ticket = ++v.ticket;
    const query = $('extras-search').value.trim();
    fill($('extras-body'), el('p', { class: 'muted' }, 'Searching Modrinth…'));
    const found = await attempt(() => api.searchPlugins(query, { gameVersion: v.data.minecraft }));
    if (ticket !== v.ticket) return;
    v.found = found || { hits: [], total: 0 };
    render();
  }

  function renderFound() {
    fill($('extras-body'),
      el('p', { class: 'muted small' }, v.found.total ? `${v.found.total} plugins for Minecraft ${v.data.minecraft}` : `No plugin with that name for Minecraft ${v.data.minecraft}.`),
      el('div', { class: 'plug-cards' }, v.found.hits.map((p) => card(p, [`${formatCount(p.downloads)} downloads`, p.author]))));
  }

  function wire() {
    $('extras-search-form').onsubmit = (e) => { e.preventDefault(); search(); };
    $('extras-back').onclick = () => { v.ticket += 1; v.found = null; $('extras-search').value = ''; render(); };
    $('paper-continue').onclick = () => choosePaper(chosenPlugins());
  }

  return { showPacks, showPlugins, open, wire };
})();
