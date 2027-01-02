// The Controls tab of a Minecraft server: time, weather and people with one tap,
// and every rule of the world as a switch.
/* global api, el, $, fill, attempt, toast, state, current, hasPermission, confirmDialog, switchTab */
const Controls = (() => {
  const v = { id: null, data: null, timer: null, loading: false };
  const MODES = [['survival', 'Survival'], ['creative', 'Creative'], ['adventure', 'Adventure']];
  const LEVELS = [['peaceful', 'Peaceful'], ['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']];
  const SIGHT = ['6', '8', '10', '12', '16', '24'];
  const mayChange = () => hasPermission('settings');

  async function open(id) {
    if (v.id !== id) Object.assign(v, { id, data: null });
    clearInterval(v.timer);
    v.timer = setInterval(() => { if (!document.hidden && v.data && v.data.running) tick(); }, 10000);
    render();
    await reload();
  }

  function close() {
    clearInterval(v.timer);
    v.timer = null;
  }

  async function reload() {
    const { id } = v;
    const data = await attempt(() => api.controls(id));
    if (!data || v.id !== id || state.selectedId !== id) return;
    v.data = data;
    render();
  }

  /** Keep the clock right while the tab is open, without moving anything else on the screen. */
  async function tick() {
    const { id } = v;
    const data = await api.controls(id).catch(() => null);
    if (!data || v.id !== id || !v.timer) return;
    const who = v.data && String(v.data.players) !== String(data.players);
    v.data = data;
    if (who) renderNow();
    else if ($('controls-clock')) $('controls-clock').replaceWith(clock(data));
  }

  async function change(patch, done) {
    const { id } = v;
    const data = await attempt(() => (patch.preset ? api.controlsPreset(id, patch.preset) : api.setControls(id, patch)));
    if (v.id !== id) return;
    if (data) {
      v.data = data;
      toast(done || (data.running ? 'Changed' : 'Saved. It applies when the server starts'));
    }
    render();
  }

  async function act(action, args, done) {
    const ok = await attempt(async () => { await api.controlsAction(v.id, action, args); return true; });
    if (!ok) return false;
    toast(done);
    setTimeout(() => { if (v.timer) tick(); }, 400);
    return true;
  }

  const pick = (options, value, onpick, { disabled } = {}) => el('div', { class: 'segmented' }, options.map(([id, label]) => el('button', { type: 'button', class: String(value) === id ? 'on' : '', 'aria-pressed': String(value) === id, disabled, onclick: () => { if (String(value) !== id) onpick(id); } }, label)));
  const clock = (d) => el('span', { id: 'controls-clock', class: 'controls-clock' }, d.clock ? [el('strong', {}, d.clock.clock), ` ${d.clock.part}, day ${d.clock.day}`] : '');

  // ---------- right now ----------

  function renderNow() {
    const d = v.data;
    const box = $('controls-now');
    if (!d) return fill(box, el('h3', {}, 'Right now'), el('p', { class: 'muted' }, 'Looking…'));
    const off = !d.running || !hasPermission('tools');
    const chip = (label, action, done, args, title) => el('button', { class: 'chip', type: 'button', disabled: off, title, onclick: () => act(action, args, done) }, label);
    const group = (name, ...buttons) => el('div', { class: 'act-group' }, el('span', { class: 'rule-label' }, name), el('div', { class: 'chips' }, buttons));
    const people = d.players || [];
    fill(box,
      el('div', { class: 'map-head' }, el('h3', {}, 'Right now'), el('span', { class: 'spacer' }), clock(d)),
      d.running ? null : el('p', { class: 'muted small' }, 'These work while the server is running.'),
      el('div', { class: 'act-groups controls-groups' },
        group('Time', chip('Morning', 'morning', 'The sun is coming up'), chip('Noon', 'noon', 'It is noon'), chip('Evening', 'evening', 'The sun is going down'), chip('Night', 'night', 'It is night')),
        group('Weather', chip('Clear', 'clear', 'The sky is clear'), chip('Rain', 'rain', 'It is raining'), chip('Thunderstorm', 'thunder', 'A storm is here')),
        group('Everyone online', chip('Heal and feed', 'heal', 'Everyone is healthy and full'), chip('Starter kit', 'kit', 'Everyone got a starter kit', null, 'Iron sword and tools, shield, bed, bread and torches'),
          chip('See in the dark', 'light', 'Everyone sees in the dark for 10 minutes'), chip('Remove effects', 'cure', 'All effects are gone')),
        people.length > 1 ? group('Bring everyone to', ...people.map((name) => chip(name, 'gather', `Everyone is with ${name}`, { player: name }))) : null,
        people.length ? group('New players start where this person stands', ...people.map((name) => chip(name, 'spawn', `New players now start where ${name} stands`, { player: name }))) : null,
        group('World', chip('Save now', 'save', 'The world is saved'),
          el('button', { class: 'chip', type: 'button', disabled: off, onclick: async () => {
            if (await confirmDialog('Everything lying on the ground near players disappears, also items somebody just dropped or lost by dying.', { title: 'Remove items on the ground?', confirmText: 'Remove them' })) act('items', null, 'The ground is clean');
          } }, 'Clean up dropped items'),
          chip('Stop time for all creatures', 'freeze', 'Animals, monsters and machines stand still', null, 'Players can still walk around'), chip('Let it run again', 'unfreeze', 'Everything moves again'))),
      el('form', { class: 'search', onsubmit: async (e) => {
        e.preventDefault();
        const text = e.target.elements.text.value.trim();
        if (text && await act(e.submitter && e.submitter.value === 'title' ? 'title' : 'message', { text }, 'Sent')) e.target.reset();
      } }, el('input', { name: 'text', type: 'text', maxlength: 200, placeholder: 'Message to everyone', autocomplete: 'off', disabled: off }),
      el('button', { class: 'btn', type: 'submit', value: 'message', disabled: off }, 'Send in chat'), el('button', { class: 'btn', type: 'submit', value: 'title', disabled: off }, 'Show big')));
  }

  // ---------- how you play ----------

  function renderPlay() {
    const d = v.data;
    const box = $('controls-play');
    box.classList.toggle('hidden', !d);
    if (!d) return;
    const fixed = !mayChange();
    const row = (title, why, control) => el('div', { class: 'control-row' }, el('div', { class: 'grow' }, el('strong', {}, title), el('span', { class: 'muted small' }, why)), control);
    fill(box,
      el('h3', {}, 'How you play'),
      el('div', { class: 'preset-row' }, d.presets.map((p) => el('button', { class: 'control-preset', type: 'button', disabled: fixed, onclick: () => change({ preset: p.id }, `${p.title} is set${d.running ? '' : '. It applies when the server starts'}`) }, el('strong', {}, p.title), el('span', { class: 'muted small' }, p.why)))),
      row('Difficulty', 'How strong monsters are, and if you get hungry.', pick(LEVELS, d.settings.difficulty, (difficulty) => change({ settings: { difficulty } }), { disabled: fixed })),
      row('Game mode for new players', 'Creative: fly, and take any block.', pick(MODES, d.settings.gamemode, (gamemode) => change({ settings: { gamemode } }), { disabled: fixed })),
      d.running ? row('Switch everyone who is online to', 'One person at a time: on the Players tab.', el('div', { class: 'chips' }, [...MODES, ['spectator', 'Watching']].map(([mode, label]) => el('button', { class: 'chip', type: 'button', disabled: !hasPermission('tools'), onclick: () => act('mode', { mode }, `Everyone is in ${label}`) }, label)))) : null,
      d.running ? row('Edge of the world', 'A wall around the middle of the map. A smaller world is lighter for the server.', el('div', { class: 'chips' }, [['2000', '2,000 blocks'], ['5000', '5,000'], ['10000', '10,000'], ['', 'No edge']].map(([size, label]) => el('button', { class: 'chip', type: 'button', disabled: !hasPermission('tools'), onclick: () => act('border', { size }, size ? `The world is now ${label.replace(' blocks', '')} blocks wide` : 'The edge is gone') }, label)))) : null);
  }

  // ---------- rules ----------

  function ruleRow(r) {
    if (r.options) return el('div', { class: 'control-rule' }, el('span', { class: 'grow' }, el('strong', {}, r.title)), pick(r.options, r.value, (value) => change({ rules: { [r.key]: value } }), { disabled: !mayChange() }));
    return el('label', { class: 'control-rule switch' },
      el('span', { class: 'grow' }, el('strong', {}, r.title), el('span', { class: 'muted small' }, `${r.why}${r.restart ? ' Needs a restart.' : ''}`)),
      el('input', { type: 'checkbox', checked: r.value ? '' : null, disabled: !mayChange(), onchange: (e) => change({ rules: { [r.key]: e.target.checked } }) }), el('span', { class: 'switch-track' }));
  }

  function renderRules() {
    const d = v.data;
    const box = $('controls-rules');
    box.classList.toggle('hidden', !d);
    if (!d) return;
    const groups = [...new Set(d.rules.map((r) => r.group))];
    fill(box,
      el('h3', {}, 'Rules of the world'),
      el('p', { class: 'muted small' }, d.running ? 'They change at once, also while people play.' : 'The server is off. What you change here is set as soon as it has started.'),
      el('div', { class: 'control-rules' }, groups.map((name) => el('section', {}, el('h4', { class: 'plug-group' }, name), d.rules.filter((r) => r.group === name).map(ruleRow)))));
  }

  function renderLater() {
    const d = v.data;
    const box = $('controls-later');
    box.classList.toggle('hidden', !d);
    if (!d) return;
    const s = d.settings;
    const fixed = !mayChange();
    const later = (settings) => change({ settings }, d.running ? 'Saved. Restart the server to use it' : 'Saved');
    const sight = (key) => pick((SIGHT.includes(s[key]) ? SIGHT : [...SIGHT, s[key]].sort((a, b) => a - b)).map((n) => [n, n]), s[key], (value) => later({ [key]: value }), { disabled: fixed });
    const row = (title, why, control) => el('div', { class: 'control-row' }, el('div', { class: 'grow' }, el('strong', {}, title), el('span', { class: 'muted small' }, why)), control);
    const yesNo = (key) => pick([['true', 'Yes'], ['false', 'No']], s[key], (value) => later({ [key]: value }), { disabled: fixed });
    fill(box,
      el('h3', {}, 'After the next restart'),
      row('How far you see', 'In chunks of 16 blocks. More looks better and costs more memory. 10 is normal.', sight('view-distance')),
      row('How far animals and farms keep going', 'The heaviest setting of all. Lower it when the server is slow.', sight('simulation-distance')),
      row('Allow flying', 'Turn it on when a mod or plugin lets you fly, or the server throws you out.', yesNo('allow-flight')),
      row('Back to the normal game mode when joining', 'Off: everybody keeps the mode they had.', yesNo('force-gamemode')),
      el('p', { class: 'muted small' }, 'Name, memory, number of players and the icon are under ', el('button', { class: 'link-btn', type: 'button', onclick: () => switchTab('settings') }, 'Settings'), '. Who can join, and healing, moving or giving things to one person, is under ', el('button', { class: 'link-btn', type: 'button', onclick: () => switchTab('players') }, 'Players'), '.'));
  }

  function render() {
    renderNow();
    renderPlay();
    renderRules();
    renderLater();
  }

  return { open, close, reload };
})();
