/* The Rules tab of a Rust server: presets, speed, events and every setting.
   Loaded before app.js; uses its helpers and rust.js. */

const RustRulesView = (() => {
  const v = { id: null, view: null, search: '', showAll: false, changes: { rules: {}, rates: {}, events: {} } };
  const OFTEN = [['never', 'Never'], ['rare', 'Rare'], ['normal', 'Normal'], ['often', 'Often'], ['very-often', 'All the time']];
  const NORMAL_NIGHT = 'Normal: about 50 minutes of day and 10 of night.';

  const count = () => Object.values(v.changes).reduce((n, c) => n + Object.keys(c).length, 0);
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase() || (a !== '' && b !== '' && Number(a) === Number(b));

  async function open(id) {
    if (v.id !== id) Object.assign(v, { view: null, search: '', showAll: false, changes: { rules: {}, rates: {}, events: {} } });
    v.id = id;
    $('rules-search').value = v.search;
    if (!v.view) fill($('rules-presets'), el('p', { class: 'muted' }, 'Reading the rules…'));
    await reload();
  }

  async function reload() {
    const id = v.id;
    const view = await attempt(() => api.rustRules(id));
    if (!view || id !== v.id) return;
    v.view = view;
    render();
  }

  function close() { v.id = null; }

  // ---------- keeping track of changes ----------

  function change(kind, key, value, original) {
    if (value === undefined || same(value, original)) delete v.changes[kind][key];
    else v.changes[kind][key] = value;
    renderBar();
  }

  function renderBar() {
    const n = count();
    $('rules-bar').classList.toggle('hidden', !n);
    $('rules-count').textContent = `${n} change${n === 1 ? '' : 's'} not saved yet`;
  }

  async function save() {
    const button = $('rules-save');
    const { rules, rates, events } = v.changes;
    button.disabled = true;
    const done = await attempt(async () => {
      let restart = false;
      if (Object.keys(rates).length) await api.saveRustRates(v.id, rates);
      if (Object.keys(events).length) await api.saveRustEvents(v.id, events);
      if (Object.keys(rules).length) restart = Boolean((await api.saveRustRules(v.id, rules) || {}).restart);
      return { restart };
    });
    button.disabled = false;
    if (!done) return;
    v.changes = { rules: {}, rates: {}, events: {} };
    const running = current() && current().status === 'running';
    toast(!running ? 'Saved. The rules apply on the next start.' : done.restart ? 'Saved. One of these needs a restart to take effect.' : 'Saved, and already active');
    reload();
  }

  async function applyPreset(preset) {
    if (count() && !(await confirmDialog('You have changes that are not saved. Applying a preset drops them.', { title: 'Drop your changes?', confirmText: 'Use the preset' }))) return;
    if (!(await attempt(async () => { await api.applyRustPreset(v.id, preset.id); return true; }))) return;
    v.changes = { rules: {}, rates: {}, events: {} };
    toast(`"${preset.name}" is ${current() && current().status === 'running' ? 'active now' : 'ready for the next start'}`);
    reload();
  }

  // ---------- drawing ----------

  function render() {
    const { view } = v;
    if (!view) return;
    fill($('rules-presets'), view.presets.map((p) => presetCard(p, p.active, () => applyPreset(p))));
    fill($('rules-rates'), view.rates.map(rateRow));
    $('rules-rates-note').classList.toggle('hidden', view.pluginsOn);
    fill($('rules-day'), dayFields());
    fill($('rules-events'), view.events.map((e) => el('div', { class: 'rate' },
      el('div', { class: 'grow' }, el('span', { class: 'rule-label' }, e.name)),
      segmented(OFTEN, v.changes.events[e.id] || e.often, (value) => { change('events', e.id, value, e.often); return value; }, `How often: ${e.name}`))));
    renderGroups();
    renderBar();
  }

  function rateRow(r) {
    const value = v.changes.rates[r.key] ?? r.value;
    const input = el('input', { type: 'number', class: 'count', min: 0.1, max: r.max, step: 'any', value, disabled: !v.view.pluginsOn, 'aria-label': r.name });
    const quick = el('div', { class: 'quick' });
    const drawQuick = () => fill(quick, [1, 2, 3, 5, 10].filter((n) => n <= r.max).map((n) => el('button', {
      type: 'button', class: `chip${Number(input.value) === n ? ' on' : ''}`, disabled: !v.view.pluginsOn,
      onclick: () => { input.value = n; change('rates', r.key, n, r.value); drawQuick(); },
    }, `${n}×`)));
    input.addEventListener('input', () => { if (Number(input.value) > 0) change('rates', r.key, Number(input.value), r.value); drawQuick(); });
    drawQuick();
    return el('div', { class: 'rate' },
      el('div', { class: 'grow' }, el('span', { class: 'rule-label' }, r.name), r.help ? el('span', { class: 'rule-help' }, r.help) : null),
      quick, input);
  }

  function dayFields() {
    const { day, pluginsOn } = v.view;
    const field = (key, name) => {
      const now = v.changes.rates[key] ?? day[key];
      const input = el('input', { type: 'number', min: 0, max: 1440, step: 1, value: now || '', placeholder: 'Normal', disabled: !pluginsOn });
      input.addEventListener('input', () => change('rates', key, Number(input.value) || 0, day[key]));
      return el('label', { class: 'plug-field' }, el('span', {}, name), input);
    };
    return [el('div', { class: 'plug-fields' }, field('dayMinutes', 'A day lasts (minutes)'), field('nightMinutes', 'A night lasts (minutes)')), el('p', { class: 'muted small' }, NORMAL_NIGHT)];
  }

  function control(o) {
    const now = v.changes.rules[o.key] !== undefined ? (v.changes.rules[o.key] === null ? o.def : v.changes.rules[o.key]) : o.value;
    const isSwitch = o.type === 'switch' || (!o.type && /^(true|false)$/i.test(String(o.def ?? o.value)));
    const label = el('span', { class: 'rule-label' }, o.name || o.key);
    const mark = el('span', { class: 'changed' });
    const back = el('button', { type: 'button', class: 'link-btn' }, 'Back to normal');
    let input;
    const update = (value) => {
      const normal = o.def !== null && o.def !== undefined && same(value, o.def);
      change('rules', o.key, normal && !same(o.value, o.def) ? null : value, o.value);
      paint(value);
    };
    const paint = (value) => {
      const off = o.def !== null && o.def !== undefined && !same(value, o.def);
      mark.textContent = off ? `normal: ${isSwitch ? (/^true$/i.test(String(o.def)) ? 'on' : 'off') : o.type === 'choice' ? (o.choices.find(([x]) => same(x, o.def)) || [, o.def])[1] : o.def === '' ? 'empty' : o.def}` : '';
      back.classList.toggle('hidden', !off);
    };
    back.onclick = () => {
      if (isSwitch) input.checked = /^true$/i.test(String(o.def));
      else input.value = o.def;
      update(isSwitch ? input.checked : o.def);
    };
    if (isSwitch) {
      input = el('input', { type: 'checkbox', checked: /^(true|1)$/i.test(String(now)) ? '' : null, onchange: (e) => update(e.target.checked) });
    } else if (o.type === 'choice') {
      input = el('select', { onchange: (e) => update(e.target.value) }, o.choices.map(([value, text]) => el('option', { value, selected: same(value, now) ? '' : null }, text)));
    } else {
      const number = o.type === 'number' || (!o.type && o.def !== '' && Number.isFinite(Number(o.def ?? o.value)));
      input = el('input', { type: number ? 'number' : 'text', min: o.min, max: o.max, step: number ? 'any' : null, value: now });
      input.addEventListener('input', () => { if (!number || (input.value !== '' && Number.isFinite(Number(input.value)))) update(input.value); });
    }
    paint(now);
    const help = el('span', { class: 'rule-help' }, [o.help, o.restart ? 'Needs a restart.' : null].filter(Boolean).join(' '), ' ', back);
    return isSwitch
      ? el('div', { class: 'rule' }, el('label', { class: 'checkbox' }, input, label, mark), help)
      : el('div', { class: 'rule' }, el('label', { class: 'rule-stack' }, el('span', {}, label, mark), el('span', { class: 'with-unit' }, input, o.unit ? el('span', { class: 'unit' }, o.unit) : null)), help);
  }

  function renderGroups() {
    const { view } = v;
    const q = v.search.trim().toLowerCase();
    const box = $('rules-groups');
    if (q) {
      const friendly = view.groups.flatMap((g) => g.options).filter((o) => `${o.name} ${o.help} ${o.key}`.toLowerCase().includes(q));
      const named = new Set(view.groups.flatMap((g) => g.options.map((o) => o.key)));
      const rest = [...view.all, ...view.extra].filter((o) => !named.has(o.key) && `${o.key} ${o.help}`.toLowerCase().includes(q));
      return fill(box,
        friendly.length ? el('div', { class: 'rules-grid' }, friendly.map(control)) : null,
        rest.length ? el('h4', { class: 'plug-group' }, 'Rust\'s own names') : null,
        rest.length ? el('div', { class: 'rules-grid' }, rest.slice(0, 60).map(control)) : null,
        rest.length > 60 ? el('p', { class: 'muted small' }, `${rest.length - 60} more. Type more letters to narrow it down.`) : null,
        !friendly.length && !rest.length ? el('p', { class: 'muted' }, view.all.length ? 'No setting with that word.' : 'Nothing found. The full list of Rust settings appears after the server has run once.') : null);
    }
    const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.dataset.group));
    fill(box,
      view.groups.map((g) => {
        const n = g.options.filter((o) => o.changed).length;
        const d = el('details', { class: 'rules-group', 'data-group': g.id, open: open.has(g.id) ? '' : null }, el('summary', {}, g.name, n ? el('span', { class: 'changed-count' }, `${n} changed`) : null));
        d.append(el('div', { class: 'rules-grid' }, g.options.map(control)));
        return d;
      }),
      everything(open.has('all')));
  }

  function everything(isOpen) {
    const { all, extra } = v.view;
    if (!all.length && !extra.length) return el('p', { class: 'muted small' }, 'All of Rust\'s other settings (more than 1,500) show up here after the server has run once.');
    const named = new Set(v.view.groups.flatMap((g) => g.options.map((o) => o.key)));
    const changed = [...all, ...extra].filter((o) => !named.has(o.key) && o.changed);
    const body = el('div', {});
    const draw = () => fill(body,
      el('p', { class: 'muted small' }, `Rust has ${all.length} settings. These are the ones without a plain name here. Use the search box above to find one; the ones you changed are listed below.`),
      changed.length ? el('div', { class: 'rules-grid' }, changed.map(control)) : null);
    const d = el('details', { class: 'rules-group', 'data-group': 'all', open: isOpen ? '' : null }, el('summary', {}, 'Every other Rust setting', changed.length ? el('span', { class: 'changed-count' }, `${changed.length} changed`) : null), body);
    draw();
    return d;
  }

  function wire() {
    $('rules-save').onclick = save;
    $('rules-undo').onclick = () => { v.changes = { rules: {}, rates: {}, events: {} }; render(); };
    let wait;
    $('rules-search').addEventListener('input', (e) => { v.search = e.target.value; clearTimeout(wait); wait = setTimeout(renderGroups, 150); });
    $('rules-turn-on').onclick = () => switchTab('mods');
  }

  return { open, close, wire, reload };
})();
