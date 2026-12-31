/* The live map of a Rust server: the island as the server draws it, with
   players, bases, vehicles and events on top. Loaded before app.js; uses its
   helpers (el, fill, attempt, api, state, $) and rust.js. */

const RustMapView = (() => {
  // What can be on the map. "layer" is the switch that shows it.
  const KINDS = {
    base: { layer: 'bases', name: 'Base', icon: 'M4 11.5 12 4l8 7.5V20h-5.5v-5h-5v5H4z' },
    bag: { layer: 'bags', name: 'Sleeping bag', icon: 'M3 6v12h2.4v-2.6h13.2V18H21v-5.2A3.4 3.4 0 0 0 17.6 9.4H10v3.4H5.4V6z' },
    shop: { layer: 'shops', name: 'Shop', icon: 'M4 4h8.5L21 12.5 12.5 21 4 12.5zM8 6.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z' },
    vehicle: { layer: 'vehicles', name: 'Vehicle', icon: 'M4.5 11 7 5.5h10L19.5 11 21 12v6h-3v-2H6v2H3v-6zM7 11h10l-1.4-3.2H8.4z' },
    cargo: { layer: 'events', name: 'Cargo ship', icon: 'M2.5 14h19L18.5 20h-13zM6 12.5V8h5V4h3.5v4H18v4.5z' },
    heli: { layer: 'events', name: 'Attack helicopter', icon: 'M2 5h17v2h-7.4v2H15a5 5 0 0 1 5 5v2.5H9.5L7 12H3V8h2l1 1.5h3.4V7H2zM8 18h11v1.8H8z' },
    chinook: { layer: 'events', name: 'Chinook', icon: 'M1.5 5h9v1.8h-9zM13.5 5h9v1.8h-9zM5 8h2.2v2.5h9.6V8H19v3l2.5 2v4h-17L3 13l2-1.5z' },
    bradley: { layer: 'events', name: 'Bradley tank', icon: 'M7 12V8.5h7V10h7.5v1.8H16V13h4.5L22 16l-2.5 4h-15L2 16l1.5-3z' },
    airdrop: { layer: 'events', name: 'Airdrop', icon: 'M12 2.5a9 7.5 0 0 0-9 7.5l6.5 5.5h5L21 10a9 7.5 0 0 0-9-7.5zM8.5 16.5h7v5h-7z' },
    crate: { layer: 'events', name: 'Locked crate', icon: 'M3.5 8 12 4l8.5 4v9L12 21l-8.5-4zM12 11.5 6 8.8v1.7l6 2.7 6-2.7V8.8z' },
    body: { layer: 'bodies', name: 'Body', icon: 'M12 3a7.5 7.5 0 0 0-7.5 7.5c0 2.8 1.3 4.6 3.3 5.7V20h8.4v-3.8c2-1.1 3.3-2.9 3.3-5.7A7.5 7.5 0 0 0 12 3zM9 9a1.8 1.8 0 1 1 0 3.6A1.8 1.8 0 0 1 9 9zM15 9a1.8 1.8 0 1 1 0 3.6A1.8 1.8 0 0 1 15 9z' },
    backpack: { layer: 'bodies', name: 'Dropped backpack', icon: 'M8 7.5a4 4 0 0 1 8 0h.8A2.2 2.2 0 0 1 19 9.7V20.5H5V9.7a2.2 2.2 0 0 1 2.2-2.2zM10 7.5h4a2 2 0 0 0-4 0zM8 13h8v1.8H8z' },
  };
  const LAYERS = [
    ['grid', 'Grid'], ['landmarks', 'Landmarks'], ['names', 'Names'], ['sleepers', 'Sleepers'], ['bases', 'Bases'], ['bags', 'Bags'],
    ['shops', 'Shops'], ['vehicles', 'Vehicles'], ['events', 'Events'], ['bodies', 'Bodies'],
  ];
  const paths = Object.fromEntries(Object.entries(KINDS).map(([type, k]) => [type, new Path2D(k.icon)]));
  const saved = () => { try { return JSON.parse(localStorage.getItem('rust-map-layers')) || {}; } catch { return {}; } };

  const m = {
    id: null,
    info: null,
    picture: null, // the island, toned down once for the dark screens
    sea: null,
    live: { players: [], entities: [] },
    moving: new Map(), // player id -> { fromX, fromZ, at }: players glide between updates
    avatars: new Map(),
    cx: 0,
    cz: 0,
    scale: 0.2, // screen pixels per metre
    fitted: false,
    hover: null,
    selected: null,
    follow: null,
    drag: null,
    timer: null,
    layers: { grid: true, landmarks: true, names: true, sleepers: true, bases: true, bags: false, shops: true, vehicles: true, events: true, bodies: true, ...saved() },
  };

  const canvas = () => $('rmap-canvas');
  const box = () => ({ w: canvas().clientWidth, h: canvas().clientHeight });
  const toScreen = (x, z) => { const { w, h } = box(); return [(x - m.cx) * m.scale + w / 2, (m.cz - z) * m.scale + h / 2]; };
  const toWorld = (sx, sy) => { const { w, h } = box(); return [(sx - w / 2) / m.scale + m.cx, m.cz - (sy - h / 2) / m.scale]; };
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'off';

  // ---------- where things are ----------

  function grid() {
    const size = m.info ? m.info.worldSize : 0;
    const across = Math.max(1, Math.floor(size / 146.28572 + 0.001));
    return { size, across, cell: size / across };
  }

  /** The square a spot is in, named like on the game's own map. */
  function square(x, z) {
    const { size, across, cell } = grid();
    const col = Math.floor((x + size / 2) / cell);
    const row = Math.floor((size / 2 - z) / cell);
    if (!size || col < 0 || row < 0 || col >= across || row >= across) return '';
    return letters(col) + row;
  }

  /** Where something is, in words: the square, and the landmark when it is right there. */
  function place(x, z) {
    const near = ((m.info && m.info.monuments) || []).map((t) => ({ name: t.name, d: Math.hypot(t.x - x, t.z - z) })).filter((t) => t.d < 90).sort((a, b) => a.d - b.d)[0];
    return [near && near.name, square(x, z)].filter(Boolean).join(' · ') || 'At sea';
  }

  function letters(col) {
    let out = '';
    for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    return out;
  }

  function spotOf(player) {
    const from = m.moving.get(player.id);
    if (!from || still()) return [player.x, player.z];
    const t = Math.min(1, (performance.now() - from.at) / 1200);
    const ease = 1 - (1 - t) ** 3;
    if (t < 1) draw();
    return [from.x + (player.x - from.x) * ease, from.z + (player.z - from.z) * ease];
  }

  // Where a player's picture goes. People who stand together are put side by side,
  // so nobody hides behind somebody else.
  function groupOf(player) {
    if (!player.online) return [player];
    const [px, py] = toScreen(...spotOf(player));
    return m.live.players.filter((o) => {
      if (!o.online) return false;
      const [x, y] = toScreen(...spotOf(o));
      return Math.hypot(x - px, y - py) < 26;
    }).sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  function pinOf(player, group = groupOf(player)) {
    const [x, y] = toScreen(...spotOf(player));
    return [x + (group.indexOf(player) - (group.length - 1) / 2) * 34, y];
  }

  // ---------- drawing ----------

  let frame = null;
  function draw() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = null; if (m.id) paint(); });
  }

  function paint() {
    const c = canvas();
    const { w, h } = box();
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = m.sea || token('--rmap-sea');
    g.fillRect(0, 0, w, h);
    if (!m.info) return;
    if (m.follow) {
      const p = m.live.players.find((x) => x.id === m.follow);
      if (p) [m.cx, m.cz] = spotOf(p);
    }
    const half = m.info.worldSize / 2 + m.info.edge;
    if (m.picture) {
      const [x, y] = toScreen(-half, half);
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(m.picture, x, y, half * 2 * m.scale, half * 2 * m.scale);
    }
    if (m.layers.grid) paintGrid(g, w, h);
    const order = ['bag', 'body', 'backpack', 'vehicle', 'shop', 'base', 'crate', 'airdrop', 'bradley', 'cargo', 'chinook', 'heli'];
    const marks = [...m.live.entities].filter(shows).sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
    for (const e of marks) if (isDot(e)) paintDot(g, e, w, h);
    if (m.layers.landmarks) paintLandmarks(g, w, h);
    for (const e of marks) if (!isDot(e)) paintMark(g, e, w, h);
    for (const p of [...m.live.players].sort((a, b) => Number(a.online) - Number(b.online))) if (p.online || m.layers.sleepers) paintPlayer(g, p, w, h);
  }

  const shows = (e) => KINDS[e.type] && m.layers[KINDS[e.type].layer];

  function paintGrid(g, w, h) {
    const { size, across, cell } = grid();
    const [left, top] = toScreen(-size / 2, size / 2);
    const [right, bottom] = toScreen(size / 2, -size / 2);
    g.strokeStyle = token('--rmap-line');
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i <= across; i += 1) {
      const x = Math.round(left + i * cell * m.scale) + 0.5;
      const y = Math.round(top + i * cell * m.scale) + 0.5;
      g.moveTo(x, Math.max(0, top)); g.lineTo(x, Math.min(h, bottom));
      g.moveTo(Math.max(0, left), y); g.lineTo(Math.min(w, right), y);
    }
    g.stroke();
    const px = cell * m.scale;
    if (px < 26) return;
    g.font = `${Math.min(13, Math.max(9, px / 5))}px ${token('--rmap-font')}`;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillStyle = token('--rmap-label');
    for (let col = 0; col < across; col += 1) {
      const x = left + col * px;
      if (x > w || x + px < 0) continue;
      for (let row = 0; row < across; row += 1) {
        const y = top + row * px;
        if (y > h || y + px < 0) continue;
        g.fillText(letters(col) + row, x + 4, y + 4);
      }
    }
  }

  function label(g, text, x, y, color, size = 11.5, weight = 600) {
    g.font = `${weight} ${size}px ${token('--rmap-font')}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 3.5;
    g.strokeStyle = token('--rmap-shade');
    g.strokeText(text, x, y);
    g.fillStyle = color;
    g.fillText(text, x, y);
  }

  function paintLandmarks(g, w, h) {
    // Big names first, so a small one never covers a large one.
    const taken = [];
    const worth = (t) => (t.safe ? 0 : /Town|Airport|Launch|Building|Radtown/i.test(t.type) ? 1 : 2);
    for (const t of [...m.info.monuments].sort((a, b) => worth(a) - worth(b))) {
      const [x, y] = toScreen(t.x, t.z);
      if (x < -80 || y < -20 || x > w + 80 || y > h + 20) continue;
      const wide = t.name.length * 3.6 + 6;
      if (taken.some((o) => Math.abs(o.x - x) < o.wide + wide && Math.abs(o.y - y) < 14)) continue;
      taken.push({ x, y, wide });
      label(g, t.name, x, y, token(t.safe ? '--rmap-safe' : '--rmap-text'));
    }
  }

  // From far away the many small things are dots, so they do not cover the island.
  const pointedAt = (e) => m.hover && m.hover.kind === 'entity' && m.hover.id === e.id;
  const isDot = (e) => m.scale < 0.75 && ['vehicles', 'bags', 'bodies', 'shops'].includes(KINDS[e.type].layer) && !pointedAt(e);

  function paintDot(g, e, w, h) {
    const [x, y] = toScreen(e.x, e.z);
    if (x < -6 || y < -6 || x > w + 6 || y > h + 6) return;
    g.beginPath();
    g.arc(x, y, 3.5, 0, Math.PI * 2);
    g.fillStyle = token(`--rmap-${KINDS[e.type].layer}`);
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = token('--rmap-shade');
    g.stroke();
  }

  const markSize = () => Math.max(8, Math.min(14, 7 + m.scale * 7));

  function paintMark(g, e, w, h) {
    const [x, y] = toScreen(e.x, e.z);
    const r = markSize() * (KINDS[e.type].layer === 'events' ? 1.25 : 1);
    if (x < -r || y < -r || x > w + r || y > h + r) return;
    const active = pointedAt(e);
    g.save();
    g.translate(x, y);
    g.beginPath();
    g.arc(0, 0, active ? r * 1.2 : r, 0, Math.PI * 2);
    g.fillStyle = token('--rmap-badge');
    g.fill();
    g.lineWidth = active ? 2.5 : 1.5;
    g.strokeStyle = token(`--rmap-${KINDS[e.type].layer}`);
    g.stroke();
    const k = (r * 1.3) / 24;
    g.scale(k, k);
    g.translate(-12, -12);
    g.fillStyle = token(`--rmap-${KINDS[e.type].layer}`);
    g.fill(paths[e.type], 'evenodd');
    g.restore();
  }

  function avatar(p) {
    if (!p.avatar) return null;
    const known = m.avatars.get(p.id);
    if (known && known.src === p.avatar) return known.image.complete ? known.image : null;
    const image = new Image();
    image.onload = draw;
    image.src = p.avatar;
    m.avatars.set(p.id, { src: p.avatar, image });
    return null;
  }

  function paintPlayer(g, p, w, h) {
    const group = groupOf(p);
    const [x, y] = pinOf(p, group);
    const r = p.online ? 15 : 11;
    if (x < -40 || y < -40 || x > w + 40 || y > h + 40) return;
    const chosen = m.selected === p.id || (m.hover && m.hover.kind === 'player' && m.hover.id === p.id);
    const color = token(p.dead ? '--danger' : p.online ? '--accent' : '--rmap-sleepers');
    g.save();
    g.translate(x, y);
    if (p.online && p.facing !== null && p.facing !== undefined) {
      // A pointer on the ring shows which way they look.
      g.save();
      g.rotate((p.facing * Math.PI) / 180);
      g.beginPath();
      g.moveTo(0, -r - 9); g.lineTo(6, -r - 1); g.lineTo(-6, -r - 1);
      g.closePath();
      g.fillStyle = color;
      g.fill();
      g.restore();
    }
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fillStyle = token('--rmap-badge');
    g.fill();
    const face = avatar(p);
    g.save();
    g.clip();
    if (face) {
      if (!p.online) g.filter = 'grayscale(1) brightness(.7)';
      g.drawImage(face, -r, -r, r * 2, r * 2);
    } else {
      g.fillStyle = color;
      g.font = `700 ${r}px ${token('--rmap-font')}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText((p.name || '?').slice(0, 1).toUpperCase(), 0, 1);
    }
    g.restore();
    g.lineWidth = chosen ? 3.5 : 2;
    g.strokeStyle = color;
    g.stroke();
    g.restore();
    if (group.length > 1) {
      // One line for the whole group, written by whoever is drawn last.
      const last = m.live.players.filter((o) => group.includes(o)).pop();
      if (m.layers.names && p === last) label(g, group.map((o) => o.name || o.id).join(' + '), toScreen(...spotOf(p))[0], y + r + 10, token('--rmap-text'), 12);
      return;
    }
    if (m.layers.names || chosen) label(g, p.name || p.id, x, y + r + 10, token(p.online ? '--rmap-text' : '--rmap-quiet'), 12);
  }

  // ---------- pointing at things ----------

  function under(sx, sy) {
    for (const p of [...m.live.players].sort((a, b) => Number(b.online) - Number(a.online))) {
      if (!p.online && !m.layers.sleepers) continue;
      const [x, y] = pinOf(p);
      if (Math.hypot(x - sx, y - sy) < (p.online ? 18 : 13)) return { kind: 'player', id: p.id, thing: p };
    }
    let best = null;
    for (const e of m.live.entities) {
      if (!shows(e)) continue;
      const [x, y] = toScreen(e.x, e.z);
      const d = Math.hypot(x - sx, y - sy);
      if (d < markSize() + 4 && (!best || d < best.d)) best = { kind: 'entity', id: e.id, thing: e, d };
    }
    return best;
  }

  const titleOf = (e) => e.label || (e.owner && ['base', 'bag', 'body', 'backpack'].includes(e.type) ? `${KINDS[e.type].name} of ${e.owner}` : KINDS[e.type].name);

  function describe(hit) {
    if (hit.kind === 'player') {
      const p = hit.thing;
      const mood = p.dead ? 'Dead' : p.wounded ? 'Knocked down' : p.sleeping || !p.online ? 'Asleep' : 'Playing';
      return [p.name || p.id, [mood, p.health != null && !p.dead ? `${Math.round(p.health)} health` : null, square(p.x, p.z)].filter(Boolean).join(' · ')];
    }
    const e = hit.thing;
    const more = e.more || {};
    const people = more.people && more.people.length ? `Allowed to build: ${more.people.join(', ')}` : null;
    return [titleOf(e), [e.label && e.type !== 'vehicle' ? KINDS[e.type].name : null, people, more.health != null ? `${Math.round(more.health)} % health` : null, square(e.x, e.z)].filter(Boolean).join(' · ')];
  }

  function showTip(hit, sx, sy) {
    const tip = $('rmap-tip');
    tip.classList.toggle('hidden', !hit);
    if (!hit) return;
    const [title, text] = describe(hit);
    fill(tip, el('strong', {}, title), text ? el('span', {}, text) : null);
    const { w } = box();
    tip.style.left = `${Math.min(sx + 14, w - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.max(8, sy - tip.offsetHeight - 12)}px`;
  }

  // ---------- right-click ----------

  const act = async (what, action, args) => {
    const done = await attempt(async () => { await api.rustMapAction(m.id, action, args); return true; });
    if (!done) return;
    toast(what);
    refresh();
  };

  function vehicleMenu(event, x, z) {
    attempt(() => api.rustVehicles(m.id)).then((all) => {
      if (!all) return;
      const items = [];
      for (const group of new Set(all.map((v) => v.group))) {
        items.push({ label: group });
        for (const v of all.filter((q) => q.group === group)) items.push({ text: v.name, run: () => act(`${v.name} placed in ${square(x, z) || 'the sea'}`, 'spawn', { vehicle: v.id, x, z }) });
      }
      rustMenu(event, items);
    });
  }

  function groundItems(event, x, z) {
    const canAct = m.live.linked;
    const items = [{ label: square(x, z) || 'Open sea' }];
    if (!canAct) return [...items, { label: 'Turn on plugins to teleport people and place things here' }];
    for (const p of m.live.players.slice(0, 8)) items.push({ text: `Send ${p.name || p.id} here`, run: () => act(`${p.name || 'Player'} is now in ${square(x, z) || 'the sea'}`, 'teleport', { player: p.id, x, z }) });
    if (m.live.players.length) items.push(null);
    items.push(
      { text: 'Drop an airdrop here', run: () => act('A plane is on its way', 'airdrop', { x, z }) },
      { text: 'Place a vehicle here…', run: () => vehicleMenu(event, x, z) });
    return items;
  }

  async function onMenu(event) {
    event.preventDefault();
    if (!m.info || !m.live.running) return;
    const rect = canvas().getBoundingClientRect();
    const hit = under(event.clientX - rect.left, event.clientY - rect.top);
    const [x, z] = toWorld(event.clientX - rect.left, event.clientY - rect.top).map(Math.round);
    if (hit && hit.kind === 'player') return playerMenu(event, hit.thing);
    if (!hit) return rustMenu(event, groundItems(event, x, z));
    const e = hit.thing;
    const items = [{ label: titleOf(e) }];
    if (m.live.linked) {
      for (const p of m.live.players.slice(0, 8)) items.push({ text: `Send ${p.name || p.id} here`, run: () => act(`${p.name || 'Player'} is now in ${square(e.x, e.z)}`, 'teleport', { player: p.id, x: e.x, z: e.z }) });
      if (['vehicle', 'body', 'backpack', 'airdrop', 'crate', 'heli', 'cargo', 'chinook', 'bradley'].includes(e.type)) {
        items.push(null, { text: `Remove ${KINDS[e.type].name.toLowerCase()}`, danger: true, run: async () => {
          if (await confirmDialog(`Remove "${titleOf(e)}" from the world? Anything inside it is gone too.`, { title: 'Remove this?', confirmText: 'Remove' })) act('Removed', 'remove', { entity: e.id });
        } });
      }
    } else items.push({ label: 'Turn on plugins for actions on the map' });
    rustMenu(event, items);
  }

  function playerMenu(event, p) {
    const row = state.playerList.find((x) => x.steamId === p.id);
    const extra = [
      { text: m.follow === p.id ? 'Stop following' : 'Follow on the map', run: () => { m.follow = m.follow === p.id ? null : p.id; renderSide(); draw(); } },
      { text: 'Show inventory', run: () => { switchTab('players'); showPlayer(`rust:${p.id}`); } },
    ];
    const known = row || { uuid: `rust:${p.id}`, steamId: p.id, name: p.name || p.id, online: p.online, whitelisted: true };
    openRustPlayerMenu(event, { ...known, inWorld: true }, extra);
  }

  // ---------- moving around ----------

  function limit() {
    const { w, h } = box();
    if (!m.info || !w) return;
    const all = m.info.worldSize + 2 * m.info.edge;
    m.scale = Math.max((Math.min(w, h) / all) * 0.75, Math.min(6, m.scale));
    const half = all / 2;
    m.cx = Math.max(-half, Math.min(half, m.cx));
    m.cz = Math.max(-half, Math.min(half, m.cz));
  }

  function fit() {
    const { w, h } = box();
    if (!m.info || !w || !h) return;
    m.follow = null;
    const all = m.info.worldSize + 2 * m.info.edge;
    const land = m.land || { x0: 0, y0: 0, x1: 1, y1: 1 };
    m.cx = ((land.x0 + land.x1) / 2 - 0.5) * all;
    m.cz = (0.5 - (land.y0 + land.y1) / 2) * all;
    m.scale = Math.min(w / ((land.x1 - land.x0) * all), h / ((land.y1 - land.y0) * all)) * 0.9;
    limit();
    draw();
  }

  function zoom(by, sx = box().w / 2, sy = box().h / 2) {
    const [x, z] = toWorld(sx, sy);
    m.scale *= by;
    limit();
    const { w, h } = box();
    if (!m.follow) {
      m.cx = x - (sx - w / 2) / m.scale;
      m.cz = z + (sy - h / 2) / m.scale;
      limit();
    }
    draw();
  }

  function goTo(x, z) {
    m.follow = null;
    m.cx = x;
    m.cz = z;
    m.scale = Math.max(m.scale, 0.55);
    limit();
    draw();
  }

  // ---------- the panel beside the map ----------

  function clock(time) {
    if (time === null || time === undefined) return null;
    const minutes = Math.floor(time * 60) % 1440;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }

  const starting = () => { const s = current(); return Boolean(s && s.status === 'starting'); };

  function renderSide() {
    const { players, entities, running } = m.live;
    const online = players.filter((p) => p.online);
    const asleep = players.filter((p) => !p.online);
    const row = (p) => el('li', { class: m.selected === p.id ? 'active' : null, onclick: () => { m.selected = p.id; goTo(p.x, p.z); renderSide(); }, oncontextmenu: (e) => { e.preventDefault(); playerMenu(e, p); } },
      rustHead(26, { avatar: p.avatar, asleep: !p.online }),
      el('span', { class: 'grow' }, el('span', { class: 'pname' }, p.name || p.id), el('span', { class: 'muted small' }, [place(p.x, p.z), p.online && p.health != null ? `${Math.round(p.health)} health` : null].filter(Boolean).join(' · '))),
      m.follow === p.id ? el('span', { class: 'tag' }, 'Following') : null);
    fill($('rmap-players'),
      !running ? el('li', { class: 'note' }, starting() ? 'You see who is where once the server runs.' : 'Start the server to see who is where.')
        : !players.length ? el('li', { class: 'note' }, 'Nobody has joined this map yet.') : null,
      online.map(row),
      asleep.length ? el('li', { class: 'note' }, 'Asleep in the world') : null,
      asleep.map(row));
    const events = entities.filter((e) => KINDS[e.type] && KINDS[e.type].layer === 'events');
    fill($('rmap-events'),
      events.length ? null : el('li', { class: 'note' }, running ? 'Nothing special at the moment.' : starting() ? 'The server is starting.' : 'Nothing while the server is off.'),
      events.map((e) => el('li', { onclick: () => goTo(e.x, e.z) }, icon(e.type), el('span', { class: 'grow' }, titleOf(e)), el('span', { class: 'muted small' }, place(e.x, e.z)))));
    const time = clock(m.live.time);
    fill($('rmap-clock'), !running ? (starting() ? 'Starting…' : 'Server is off') : time ? [el('span', { class: m.live.day ? 'sun' : 'moon' }), time] : 'Live');
  }

  function icon(type) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', `rmap-icon ${KINDS[type].layer}`);
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', KINDS[type].icon);
    path.setAttribute('fill-rule', 'evenodd');
    svg.append(path);
    return svg;
  }

  function renderLayers() {
    const sample = { bases: 'base', bags: 'bag', shops: 'shop', vehicles: 'vehicle', events: 'airdrop', bodies: 'body' };
    fill($('rmap-layers'), LAYERS.map(([key, name]) => el('button', {
      type: 'button', class: `chip${m.layers[key] ? ' on' : ''}`, 'aria-pressed': String(Boolean(m.layers[key])),
      onclick: () => { m.layers[key] = !m.layers[key]; localStorage.setItem('rust-map-layers', JSON.stringify(m.layers)); renderLayers(); draw(); },
    }, sample[key] ? icon(sample[key]) : null, name)));
  }

  function renderEmpty(text) {
    const s = current();
    const box = $('rmap-empty');
    box.classList.toggle('hidden', Boolean(m.picture) && !text);
    if (m.picture && !text) return;
    const { worldSize, seed, customMap } = (s && s.rust) || {};
    fill(box, el('div', { class: 'rmap-empty-box' },
      el('strong', {}, text || (s && s.status === 'running' ? 'Drawing the map…' : 'Your island shows up here')),
      el('p', {}, s && s.status === 'running' ? 'The server draws it once. This takes a few seconds.' : 'The server draws its map the first time it runs. After that you can also look at it while the server is off.'),
      worldSize && !customMap ? el('button', { class: 'btn', type: 'button', onclick: () => attempt(() => api.openExternal(`https://rustmaps.com/map/${worldSize}_${seed}`)) }, 'Look at this map on RustMaps') : null));
  }

  // ---------- loading ----------

  /** The part of the picture that is not open sea, as fractions of its size. */
  function landOn(picture, sea) {
    const n = 120;
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(picture, 0, 0, n, n);
    const { data } = g.getImageData(0, 0, n, n);
    let [x0, y0, x1, y1] = [n, n, -1, -1];
    for (let i = 0; i < n * n; i += 1) {
      const off = Math.abs(data[i * 4] - sea[0]) + Math.abs(data[i * 4 + 1] - sea[1]) + Math.abs(data[i * 4 + 2] - sea[2]);
      if (off < 60) continue;
      x0 = Math.min(x0, i % n); x1 = Math.max(x1, i % n);
      y0 = Math.min(y0, Math.floor(i / n)); y1 = Math.max(y1, Math.floor(i / n));
    }
    return x1 < 0 ? null : { x0: x0 / n, y0: y0 / n, x1: (x1 + 1) / n, y1: (y1 + 1) / n };
  }

  function usePicture(src) {
    return new Promise((resolve) => {
      const image = new Image();
      image.onerror = () => resolve(false);
      image.onload = () => {
        // The game's map is very bright. Tone it down once instead of on every frame.
        const c = document.createElement('canvas');
        c.width = image.width;
        c.height = image.height;
        const g = c.getContext('2d');
        g.filter = 'brightness(.72) saturate(.85) contrast(1.08)';
        g.drawImage(image, 0, 0);
        const [r, green, b] = g.getImageData(4, 4, 1, 1).data;
        m.sea = `rgb(${r}, ${green}, ${b})`;
        m.land = landOn(c, [r, green, b]);
        m.picture = c;
        resolve(true);
      };
      image.src = src;
    });
  }

  async function loadInfo() {
    const id = m.id;
    const have = m.info ? m.info.key : null;
    const info = await attempt(() => api.rustMapInfo(id, { picture: true }));
    if (!info || id !== m.id) return;
    const changed = info.key !== have || !m.picture;
    m.info = info;
    if (info.picture && changed) {
      await usePicture(info.picture);
      if (id !== m.id) return;
      m.fitted = false;
    }
    m.info.picture = null; // several megabytes; the drawn copy is enough
    if (!info.key) m.picture = null;
    renderEmpty(info.problem ? `No map picture: ${info.problem}` : null);
    if (!m.fitted) { fit(); m.fitted = true; }
    $('rmap-note').classList.toggle('hidden', !info.running || info.linked);
    draw();
  }

  async function refresh() {
    const id = m.id;
    const s = current();
    if (!id || !s || s.id !== id) return;
    if (s.status !== 'running') {
      m.live = { running: false, players: [], entities: [] };
      renderSide();
      draw();
      return;
    }
    if (!m.info || !m.info.running || !m.info.key) await loadInfo();
    const live = await api.rustMapLive(id).catch(() => null);
    if (!live || id !== m.id) return;
    const now = performance.now();
    for (const p of live.players) {
      const before = m.live.players.find((x) => x.id === p.id);
      const [x, z] = before ? spotOf(before) : [p.x, p.z];
      // A teleport is a jump, not a walk.
      m.moving.set(p.id, Math.hypot(x - p.x, z - p.z) < 150 ? { x, z, at: now } : { x: p.x, z: p.z, at: 0 });
    }
    const became = live.linked && !m.info.linked;
    m.live = live;
    if (became) { m.info.linked = true; $('rmap-note').classList.add('hidden'); }
    renderSide();
    draw();
  }

  function loop() {
    clearTimeout(m.timer);
    if (!m.id) return;
    const next = () => { if (m.id) m.timer = setTimeout(loop, m.live.linked ? 2000 : 5000); };
    if (document.hidden) return next();
    refresh().then(next, next);
  }

  async function open(id) {
    if (m.id !== id) Object.assign(m, { info: null, picture: null, sea: null, live: { players: [], entities: [] }, fitted: false, selected: null, follow: null, hover: null });
    m.id = id;
    renderLayers();
    renderSide();
    renderEmpty();
    draw();
    await loadInfo();
    loop();
  }

  function close() {
    clearTimeout(m.timer);
    m.id = null;
  }

  function wire() {
    const c = canvas();
    const at = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const [x, y] = at(e);
      m.drag = { x, y, cx: m.cx, cz: m.cz, moved: false };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      const [x, y] = at(e);
      if (m.drag) {
        if (Math.hypot(x - m.drag.x, y - m.drag.y) > 3) m.drag.moved = true;
        if (!m.drag.moved) return;
        m.follow = null;
        c.classList.add('dragging');
        m.cx = m.drag.cx - (x - m.drag.x) / m.scale;
        m.cz = m.drag.cz + (y - m.drag.y) / m.scale;
        limit();
        showTip(null);
        return draw();
      }
      const hit = under(x, y);
      m.hover = hit;
      c.classList.toggle('pointing', Boolean(hit));
      showTip(hit, x, y);
      const [wx, wz] = toWorld(x, y);
      $('rmap-coords').textContent = m.info ? [square(wx, wz), `${Math.round(wx)}, ${Math.round(wz)}`].filter(Boolean).join(' · ') : '';
      draw();
    });
    c.addEventListener('pointerup', (e) => {
      const drag = m.drag;
      m.drag = null;
      c.classList.remove('dragging');
      if (!drag || drag.moved) return;
      const hit = under(...at(e));
      m.selected = hit && hit.kind === 'player' ? hit.id : null;
      renderSide();
      draw();
    });
    c.addEventListener('pointerleave', () => { m.hover = null; showTip(null); $('rmap-coords').textContent = ''; draw(); });
    c.addEventListener('dblclick', (e) => {
      const hit = under(...at(e));
      if (hit && hit.kind === 'player') { switchTab('players'); showPlayer(`rust:${hit.id}`); } else zoom(1.8, ...at(e));
    });
    c.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, ...at(e)); }, { passive: false });
    c.addEventListener('contextmenu', onMenu);
    c.addEventListener('keydown', (e) => {
      const step = 60 / m.scale;
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
      if (moves[e.key]) { e.preventDefault(); m.follow = null; m.cx += moves[e.key][0]; m.cz += moves[e.key][1]; limit(); draw(); }
      if (e.key === '+' || e.key === '=') zoom(1.3);
      if (e.key === '-') zoom(1 / 1.3);
      if (e.key === '0') fit();
    });
    $('rmap-in').onclick = () => zoom(1.4);
    $('rmap-out').onclick = () => zoom(1 / 1.4);
    $('rmap-fit').onclick = fit;
    $('rmap-redraw').onclick = async (e) => {
      const button = e.currentTarget;
      const s = current();
      if (!s || s.status !== 'running') return toast('Start the server first. It draws the map itself.', true);
      button.disabled = true;
      if (await attempt(() => api.drawRustMap(s.id))) { m.picture = null; await loadInfo(); }
      button.disabled = false;
    };
    new ResizeObserver(() => { if (m.id) { if (!m.fitted) fit(); limit(); draw(); } }).observe($('rmap-stage'));
  }

  /** Centre on a player, also when coming from another tab. */
  async function showPlayerOnMap(id) {
    switchTab('world');
    await refresh();
    const p = m.live.players.find((x) => x.id === id);
    if (!p) return toast('They are not on the map right now', true);
    m.selected = id;
    m.fitted = true;
    goTo(p.x, p.z);
    renderSide();
  }

  return { open, close, wire, refresh, square, showPlayer: showPlayerOnMap };
})();
