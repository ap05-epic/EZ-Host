/* The Plugins tab of a Rust server: what is installed, what is worth adding,
   and each plugin's settings and rights. Loaded before app.js; uses its helpers. */

const RustPluginsView = (() => {
  const v = { id: null, list: null, picks: null, found: null, query: '', open: null, busy: new Map(), updates: null, timer: null, ticket: 0 };

  const canEdit = () => hasPermission('settings');
  const picture = (p) => (p.icon
    ? el('img', { class: 'plug-icon', src: p.icon, alt: '', onerror: (e) => e.target.replaceWith(letter(p)) })
    : letter(p));
  const letter = (p) => el('span', { class: 'plug-icon letter' }, (p.title || p.name).slice(0, 1).toUpperCase());

  // ---------- loading ----------

  async function open(id) {
    if (v.id !== id) Object.assign(v, { list: null, picks: null, found: null, query: '', open: null, updates: null });
    v.id = id;
    $('plug-search').value = v.query;
    render();
    await reload();
    clearTimeout(v.timer);
    tick();
  }

  // The list is read again while plugins load or the server starts.
  function tick() {
    v.timer = setTimeout(async () => {
      if (!v.id) return;
      const busy = v.list && (v.list.status.loading || (v.list.running && v.list.plugins.some((p) => p.enabled && !p.loaded && !p.error)));
      if (busy && !document.hidden && !v.busy.size && !v.open) await reload();
      tick();
    }, 4000);
  }

  function close() {
    clearTimeout(v.timer);
    v.id = null;
  }

  async function reload() {
    const id = v.id;
    const [list, picks] = await Promise.all([attempt(() => api.rustPlugins(id)), api.rustPluginPicks(id).catch(() => null)]);
    if (id !== v.id || !list) return;
    v.list = list;
    v.picks = picks || v.picks;
    render();
  }

  /** Search uMod. Without a word it lists everything, the most used first. */
  async function search(page = 1) {
    const ticket = (v.ticket += 1);
    v.query = $('plug-search').value.trim();
    fill($('plug-results'), el('p', { class: 'muted' }, 'Searching uMod…'));
    const found = await attempt(() => api.searchRustPlugins(v.id, { query: v.query, page }));
    if (ticket !== v.ticket) return;
    v.found = found || { plugins: [], pages: 0, page: 1, total: 0, failed: true };
    renderAdd();
  }

  // ---------- the switch at the top ----------

  function render() {
    if (!v.id) return;
    const list = v.list;
    const status = list && list.status;
    const on = Boolean(status && status.enabled);
    $('plug-enabled').checked = on;
    $('plug-enabled').disabled = !status || !canEdit();
    $('plug-switch-label').textContent = on ? 'Plugins on' : 'Plugins off';
    fill($('plug-status'), statusLine(status));
    $('plug-installed-card').classList.toggle('hidden', !on && !(list && list.plugins.length));
    $('plug-add-card').classList.toggle('hidden', !on || !canEdit());
    renderInstalled();
    renderAdd();
  }

  function statusLine(status) {
    if (!status) return el('p', { class: 'muted small' }, 'Looking…');
    if (!status.enabled) {
      return el('div', { class: 'plug-off' },
        el('p', {}, 'Plugins change how the server plays: backpacks, homes, kits, quests and thousands more. Your friends install nothing. They also unlock the parts of this app Rust cannot do by itself: inventories, teleporting on the map, gather rates and turning strangers away before they get in.'),
        el('p', { class: 'muted small' }, 'Servers with plugins are listed as "modded". That only matters if you put your server in the public list.'));
    }
    if (status.needsRestart) return notice('Restart the server to finish turning plugins on.', '');
    if (status.problem) return notice(status.problem, ' error');
    if (status.loading) return el('p', { class: 'muted small' }, 'The server is loading plugins…');
    if (status.linked) return el('p', { class: 'muted small' }, el('span', { class: 'ok' }, 'Working. '), `Carbon ${String(status.loader || '').replace(/\.0$/, '')} runs the plugins and updates itself with the server.`);
    return el('p', { class: 'muted small' }, 'Ready. Plugins load when the server starts. Installing, changing and removing them works while it runs, so nobody has to leave.');
  }

  const notice = (text, kind) => el('div', { class: `notice${kind}` }, el('p', {}, text));

  async function toggle(on) {
    const running = current() && current().status === 'running';
    if (!on && !(await confirmDialog('Inventories, teleporting on the map, faster gathering and the plugins you installed stop working until you turn this back on. Nothing is deleted.', { title: 'Turn plugins off?', confirmText: 'Turn off' }))) return render();
    const done = await attempt(async () => { await api.setRustPlugins(v.id, on); return true; });
    if (done && running) toast('Restart the server for this to take effect');
    await refreshServers();
    reload();
  }

  // ---------- installed ----------

  function renderInstalled() {
    if (!v.list) return;
    const { plugins } = v.list;
    $('plug-count').textContent = plugins.length ? String(plugins.length) : '';
    $('plug-updates').classList.toggle('hidden', !plugins.some((p) => p.fromCatalog) || !canEdit());
    fill($('plug-list'),
      plugins.length ? null : el('li', { class: 'plug-empty' }, 'Nothing yet. The button below installs a good first set.'),
      plugins.map(pluginRow));
  }

  function pluginRow(p) {
    const update = v.updates && v.updates.find((u) => u.name === p.name);
    const busy = v.busy.get(p.name);
    const word = busy || (p.error ? 'Not working' : !p.enabled ? 'Off' : p.loaded ? 'Running' : v.list.running ? 'Loading…' : 'Starts with the server');
    const isOpen = v.open === p.name;
    const row = el('li', { class: `plug-row${p.enabled ? '' : ' off'}${isOpen ? ' open' : ''}` },
      el('div', { class: 'plug-line' },
        picture(p),
        el('div', { class: 'grow' },
          el('div', { class: 'plug-title' }, p.title, el('span', { class: 'muted small' }, `${p.version || ''}${p.author ? ` by ${p.author}` : ''}`)),
          el('div', { class: 'muted small clip' }, p.error || p.description || '')),
        el('span', { class: `badge${p.error ? ' bad' : p.loaded ? ' good' : ''}` }, word),
        update ? el('button', { class: 'btn', type: 'button', disabled: Boolean(busy), onclick: () => runUpdate(p) }, `Update to ${update.to}`) : null,
        canEdit() ? el('button', { class: 'btn btn-ghost', type: 'button', 'aria-expanded': String(isOpen), onclick: () => { v.open = isOpen ? null : p.name; renderInstalled(); } }, isOpen ? 'Close' : 'Manage') : null,
        canEdit() ? el('label', { class: 'switch', title: p.enabled ? 'Turn off' : 'Turn on' }, el('input', { type: 'checkbox', checked: p.enabled ? '' : null, disabled: Boolean(busy), 'aria-label': `${p.title} on or off`, onchange: (e) => setEnabled(p, e.target.checked) }), el('span', { class: 'switch-track' })) : null));
    if (isOpen) row.append(details(p));
    return row;
  }

  async function working(name, word, fn) {
    v.busy.set(name, word);
    renderInstalled();
    renderAdd();
    const result = await attempt(fn);
    v.busy.delete(name);
    await reload();
    return result;
  }

  async function setEnabled(p, on) {
    const result = await working(p.name, on ? 'Starting…' : 'Stopping…', () => api.enableRustPlugin(v.id, p.name, on));
    if (result && result.error) toast(`${p.title} does not work: ${result.error}`, true);
  }

  async function runUpdate(p) {
    if (await working(p.name, 'Updating…', () => api.updateRustPlugin(v.id, p.name))) {
      v.updates = (v.updates || []).filter((u) => u.name !== p.name);
      toast(`${p.title} is up to date`);
      renderInstalled();
    }
  }

  async function checkUpdates(button) {
    button.disabled = true;
    button.textContent = 'Checking…';
    v.updates = (await attempt(() => api.rustPluginUpdates(v.id))) || v.updates;
    button.disabled = false;
    button.textContent = 'Check for updates';
    if (v.updates) toast(v.updates.length ? `${v.updates.length} update${v.updates.length === 1 ? '' : 's'} found` : 'Everything is up to date');
    renderInstalled();
  }

  async function remove(p) {
    if (!(await confirmDialog(`Remove ${p.title}? What it saved about your players stays, so you can install it again later.`, { title: 'Remove this plugin?', confirmText: 'Remove' }))) return;
    v.open = null;
    await working(p.name, 'Removing…', async () => { await api.removeRustPlugin(v.id, p.name); return true; });
  }

  // ---------- one plugin, opened ----------

  function details(p) {
    const rights = el('div', { class: 'plug-rights' }, el('p', { class: 'muted small' }, v.list.linked ? 'Reading who may use it…' : 'Start the server to choose who may use it.'));
    const settings = el('div', { class: 'plug-settings' }, el('p', { class: 'muted small' }, p.hasSettings ? 'Reading its settings…' : 'This plugin has no settings, or it has not run yet.'));
    if (v.list.linked && p.loaded) loadRights(p, rights);
    else if (v.list.linked) fill(rights, el('p', { class: 'muted small' }, 'Turn the plugin on to choose who may use it.'));
    if (p.hasSettings) loadSettings(p, settings);
    const commands = [...new Set(p.commands || [])].slice(0, 10);
    return el('div', { class: 'plug-more' },
      p.error ? notice(`${p.error}. Plugins often need an update after Rust's monthly update; the author usually fixes it within days.`, ' error') : null,
      el('div', { class: 'plug-cols' },
        el('section', {}, el('h4', {}, 'How to use it'),
          p.use ? el('p', {}, p.use) : null,
          commands.length ? el('p', { class: 'muted small' }, 'Type in the game chat: ', commands.flatMap((c) => [el('code', {}, `/${c}`), ' '])) : p.use ? null : el('p', { class: 'muted small' }, 'It has no chat commands.')),
        el('section', {}, el('h4', {}, 'Who may use it'), rights)),
      el('section', {}, el('h4', {}, 'Settings'), settings),
      el('div', { class: 'row wrap' },
        p.url ? el('button', { class: 'btn', type: 'button', onclick: () => attempt(() => api.openExternal(p.url)) }, 'Read more on uMod') : null,
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn btn-danger', type: 'button', onclick: () => remove(p) }, 'Remove plugin')));
  }

  async function loadRights(p, box) {
    const data = await attempt(() => api.rustPluginRights(v.id, p.name));
    if (!data) return fill(box, el('p', { class: 'muted small' }, 'Not available right now.'));
    if (!data.rights.length) return fill(box, el('p', { class: 'muted small' }, 'Nothing to choose: it works for everyone.'));
    const choose = (right) => segmented([['everyone', 'Everyone'], ['admins', 'Admins'], ['nobody', 'Nobody']], right.who, async (who) => {
      if (await attempt(() => api.setRustPluginRight(v.id, right.name, who))) right.who = who;
      return right.who;
    }, `Who may use ${right.label}`);
    const row = (r) => el('div', { class: 'plug-right' }, el('span', { class: 'grow' }, r.label.replace(/[._]/g, ' ')), choose(r));
    // Some plugins have dozens. The ones in use come first, the rest stay folded away.
    const sorted = [...data.rights].sort((a, b) => (a.who === 'nobody') - (b.who === 'nobody'));
    const first = Math.max(5, sorted.filter((r) => r.who !== 'nobody').length);
    const rest = sorted.slice(first);
    fill(box, sorted.slice(0, first).map(row), rest.length ? el('details', { class: 'plug-rest' }, el('summary', {}, `${rest.length} more`), rest.map(row)) : null);
  }

  async function loadSettings(p, box) {
    const data = await attempt(() => api.rustPluginSettings(v.id, p.name));
    if (!data) return fill(box, el('p', { class: 'muted small' }, 'Not available right now.'));
    const value = data.value && typeof data.value === 'object' ? structuredClone(data.value) : null;
    const save = async (button, what) => {
      button.disabled = true;
      button.textContent = 'Saving…';
      const done = await attempt(() => api.saveRustPluginSettings(v.id, p.name, what()));
      button.disabled = false;
      button.textContent = 'Save settings';
      if (done) toast(done.reloaded ? 'Saved, and already active' : 'Saved. It is used on the next start.');
    };
    const text = el('textarea', { rows: 16, spellcheck: 'false', class: 'code' });
    text.value = data.text;
    const asText = () => fill(box, text, el('div', { class: 'row' },
      el('button', { class: 'btn btn-primary', type: 'button', onclick: (e) => save(e.target, () => ({ text: text.value })) }, 'Save settings'),
      value ? el('button', { class: 'btn btn-ghost', type: 'button', onclick: asForm } , 'Back to the form') : null));
    const asForm = () => fill(box,
      el('div', { class: 'plug-form' }, fields(value)),
      el('div', { class: 'row' },
        el('button', { class: 'btn btn-primary', type: 'button', onclick: (e) => save(e.target, () => ({ value })) }, 'Save settings'),
        el('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { text.value = JSON.stringify(value, null, 2); asText(); } }, 'Edit as text')));
    if (value) asForm();
    else asText();
  }

  /** A form for any settings file: switches, numbers, text, and groups that fold. */
  function fields(value, depth = 0) {
    const entries = Array.isArray(value) ? value.map((x, i) => [i, x]) : Object.entries(value);
    const simple = [];
    const groups = [];
    for (const [key, item] of entries) {
      const name = Array.isArray(value) ? `${Number(key) + 1}.` : String(key);
      if (item !== null && typeof item === 'object') {
        const count = Array.isArray(item) ? item.length : Object.keys(item).length;
        const body = el('div', { class: 'plug-group-body' });
        const group = el('details', { class: 'rules-group' }, el('summary', {}, name, el('span', { class: 'muted small' }, count ? ` ${count}` : ' empty')), body);
        // Filled when opened: some files hold thousands of values.
        group.addEventListener('toggle', () => { if (group.open && !body.childElementCount) fill(body, Array.isArray(item) && item.every((x) => typeof x !== 'object') ? listField(item) : fields(item, depth + 1)); });
        groups.push(group);
      } else if (typeof item === 'boolean') {
        simple.push(el('label', { class: 'checkbox' }, el('input', { type: 'checkbox', checked: item ? '' : null, onchange: (e) => { value[key] = e.target.checked; } }), name));
      } else {
        const number = typeof item === 'number';
        const input = el('input', { type: number ? 'number' : 'text', step: number ? 'any' : null, value: item === null ? '' : String(item) });
        input.addEventListener('input', () => {
          if (number && (input.value === '' || !Number.isFinite(Number(input.value)))) return;
          value[key] = number ? Number(input.value) : item === null && !input.value ? null : input.value;
        });
        simple.push(el('label', { class: 'plug-field' }, el('span', {}, name), input));
      }
    }
    return [simple.length ? el('div', { class: 'plug-fields' }, simple) : null, ...groups];
  }

  /** A plain list: one value on each line. */
  function listField(items) {
    const kind = items.length && items.every((x) => typeof x === 'number') ? Number : String;
    const box = el('textarea', { rows: Math.min(12, Math.max(3, items.length + 1)), spellcheck: 'false' });
    box.value = items.join('\n');
    box.addEventListener('input', () => items.splice(0, items.length, ...box.value.split('\n').map((l) => l.trim()).filter(Boolean).map(kind).filter((x) => x === x)));
    return [el('p', { class: 'muted small' }, 'One on each line.'), box];
  }

  // ---------- adding ----------

  async function install(p) {
    if (p.heavy && !(await confirmDialog(`${p.title} is a big one. The server takes longer to start and uses more memory. Install it?`, { title: 'Install a big plugin?', confirmText: 'Install', danger: false }))) return;
    const result = await working(p.name, 'Installing…', () => api.installRustPlugin(v.id, { name: p.name, slug: p.slug }));
    if (v.found) v.found.plugins.filter((x) => x.name === p.name).forEach((x) => { x.installed = Boolean(result); });
    renderAdd();
    if (!result) return;
    if (result.error) return toast(`${result.title || p.title} was added, but does not work on this server: ${result.error}`, true);
    toast(`${result.title || p.title} is installed${result.waiting ? ' and starts with the server' : result.use ? `. Try: ${result.use}` : ''}`);
  }

  async function installFile() {
    const result = await attempt(() => api.installRustPluginFile(v.id));
    if (!result) return;
    await reload();
    if (result.error) toast(`${result.title} was added, but does not work: ${result.error}`, true);
    else toast(`${result.title} is installed`);
  }

  function addCard(p, { sub, tags = [] }) {
    const busy = v.busy.get(p.name);
    return el('div', { class: 'plug-card' },
      picture(p),
      el('div', { class: 'grow' },
        el('div', { class: 'plug-title' }, p.title),
        el('p', { class: 'muted small' }, sub),
        el('div', { class: 'tags' }, tags.filter(Boolean).map((t) => el('span', { class: 'tag' }, t)))),
      p.installed ? el('span', { class: 'badge good' }, 'Installed')
        : el('button', { class: 'btn', type: 'button', disabled: Boolean(busy), onclick: () => install(p) }, busy || 'Install'));
  }

  /** One button for the plugins that suit a first time together. */
  function firstSet(picks) {
    const left = picks.filter((p) => p.first && !p.installed);
    if (!left.length) return null;
    const busy = v.busy.get('first set');
    return el('div', { class: 'plug-first' },
      el('div', { class: 'grow' },
        el('div', { class: 'plug-title' }, 'First time here? Start with these'),
        el('p', { class: 'muted small' }, `${left.map((p) => p.title).join(', ')}. Tested together: the boring parts go faster, and there are bases to raid and jobs to do. Your friends install nothing.`)),
      el('button', { class: 'btn btn-primary', type: 'button', disabled: Boolean(busy), onclick: () => installFirst(left) }, busy || `Install ${left.length === 1 ? 'it' : `all ${left.length}`}`));
  }

  async function installFirst(list) {
    const id = v.id;
    const wrong = [];
    try {
      for (const [i, p] of list.entries()) {
        v.busy.set('first set', `${i + 1} of ${list.length}: ${p.title}…`);
        renderAdd();
        const result = await api.installRustPlugin(id, { name: p.name }).catch((err) => ({ error: err.message }));
        if (result.error) wrong.push(`${p.title} (${String(result.error).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')})`);
        if (v.id !== id) return;
      }
    } finally {
      v.busy.delete('first set');
    }
    await reload();
    if (wrong.length) toast(`Installed, but not these: ${wrong.join('; ')}`, true);
    else toast(current() && current().status === 'running' ? 'All installed and running' : 'All installed. They start with the server.');
  }

  function renderAdd() {
    if (!v.list || !v.list.status.enabled) return;
    const box = $('plug-results');
    $('plug-picks').classList.toggle('hidden', !v.found);
    if (!v.found) {
      const picks = v.picks || [];
      fill(box, firstSet(picks), [...new Set(picks.map((p) => p.group))].map((group) => [
        el('h4', { class: 'plug-group' }, group),
        el('div', { class: 'plug-cards' }, picks.filter((p) => p.group === group).map((p) => addCard(p, { sub: p.why, tags: [p.use, p.heavy ? 'Big' : null] }))),
      ]).flat());
      return;
    }
    const f = v.found;
    fill(box,
      el('p', { class: 'muted small plug-found' }, f.failed ? 'No answer from uMod.' : f.total ? `${f.total} plugins on uMod` : 'No plugin with that name on uMod.'),
      el('div', { class: 'plug-cards' }, f.plugins.map((p) => addCard(p, { sub: p.description, tags: [`${p.downloads} downloads`, p.author, p.old ? 'Not updated for a long time' : null] }))),
      f.pages > 1 ? el('div', { class: 'row' },
        el('button', { class: 'btn', type: 'button', disabled: f.page <= 1, onclick: () => search(f.page - 1) }, 'Previous'),
        el('span', { class: 'muted small' }, `Page ${f.page} of ${f.pages}`),
        el('button', { class: 'btn', type: 'button', disabled: f.page >= f.pages, onclick: () => search(f.page + 1) }, 'Next')) : null);
  }

  function wire() {
    $('plug-enabled').onchange = (e) => toggle(e.target.checked);
    $('plug-updates').onclick = (e) => checkUpdates(e.target);
    $('plug-file').onclick = installFile;
    $('plug-search-form').onsubmit = (e) => { e.preventDefault(); search(); };
    // uMod allows only a few searches a minute, so typing alone does not search.
    $('plug-search').addEventListener('input', (e) => { if (!e.target.value.trim() && v.query) { v.found = null; v.query = ''; renderAdd(); } });
    $('plug-picks').onclick = () => { $('plug-search').value = ''; v.ticket += 1; v.found = null; renderAdd(); };
  }

  return { open, close, wire };
})();
