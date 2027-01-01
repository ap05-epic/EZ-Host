// Gives the screens the same `window.api` they have in the Windows app, but
// over the network. What Windows did for the app (choosing files, saving them,
// the clipboard, opening links) is done by the browser here.
(() => {
  const { calls, events, name: serverName } = window.EZHOST_BRIDGE;
  const root = document.documentElement;
  root.dataset.host = 'on';
  const host = { name: serverName, online: true };
  window.EZHOST = host;

  const leave = () => location.replace('/enter');

  async function post(url, body, headers = {}) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', body, credentials: 'same-origin', headers: { 'X-EZ-Host': '1', ...headers } });
    } catch {
      throw new Error('No connection to the server right now. It reconnects by itself.');
    }
    if (res.status === 401) {
      leave();
      throw new Error('Signed out');
    }
    const answer = await res.json().catch(() => ({ ok: false, error: `The server answered with an error (${res.status}).` }));
    if (!answer.ok) throw new Error(answer.error || 'Something went wrong');
    return answer;
  }

  function save({ id, name }) {
    const a = document.createElement('a');
    a.href = `/api/download/${id}`;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
  }

  async function call(channel, args, files = []) {
    const answer = await post('/api/call', JSON.stringify({ channel, args, files }), { 'Content-Type': 'application/json' });
    (answer.downloads || []).forEach(save);
    if (answer.open) window.open(answer.open, '_blank', 'noopener');
    return answer.result;
  }

  // ---------- files from the computer you are sitting at ----------

  const PICKS = {
    'files:upload': { multiple: true },
    'servers:createFromFile': { accept: '.mrpack' },
    'rust:pluginFile': { accept: '.cs' },
    'servers:chooseIcon': { accept: 'image/png,image/jpeg,image/gif,image/bmp,image/webp', prepare: squareIcon },
  };

  const pick = ({ accept = '', multiple = false }) => new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });

  /** Minecraft only shows a 64x64 PNG: crop to a centred square, then shrink. */
  async function squareIcon(file) {
    const image = await createImageBitmap(file).catch(() => { throw new Error('That file is not an image EZ Host can read'); });
    const side = Math.min(image.width, image.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const draw = canvas.getContext('2d');
    draw.imageSmoothingQuality = 'high';
    draw.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 64, 64);
    return new File([await new Promise((done) => canvas.toBlob(done, 'image/png'))], 'icon.png');
  }

  function upload(file, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}`);
      x.setRequestHeader('X-EZ-Host', '1');
      x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      x.onerror = () => reject(new Error(`"${file.name}" did not arrive. Check the connection and try again.`));
      x.onload = () => {
        let answer = {};
        try { answer = JSON.parse(x.responseText); } catch { /* handled below */ }
        if (answer.ok) resolve(answer.id);
        else reject(new Error(answer.error || `The server did not accept "${file.name}".`));
      };
      x.send(file);
    });
  }

  async function withFiles(channel, args) {
    const how = PICKS[channel];
    const files = await pick(how);
    if (!files.length) return channel === 'files:upload' ? false : null;
    const ids = [];
    try {
      for (const [n, file] of files.entries()) {
        const ready = how.prepare ? await how.prepare(file) : file;
        const of = files.length > 1 ? ` (${n + 1} of ${files.length})` : '';
        ids.push(await upload(ready, (part) => note('upload', `Sending ${file.name}${of}: ${Math.round(part * 100)}%`)));
      }
      return await call(channel, args, ids);
    } finally {
      note('upload', null);
    }
  }

  // ---------- things this computer does by itself ----------

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Browsers only allow the modern way on secure addresses.
      const area = document.createElement('textarea');
      area.value = text;
      area.className = 'host-copy';
      document.body.append(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (!ok) throw new Error('Your browser did not allow copying. Select the text and copy it by hand.');
    }
    return true;
  }

  const LOCAL = {
    'system:copy': (text) => copy(String(text)),
    'system:openExternal': (url) => { if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener'); },
    'servers:openFolder': () => { throw new Error('The files are on the server. Use the Files tab.'); },
    'auth:logout': async () => { await call('auth:logout', []); leave(); },
  };

  // ---------- live updates ----------

  const listeners = new Map();
  const on = (channel) => (callback) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel).add(callback);
    return () => listeners.get(channel).delete(callback);
  };
  const tell = (channel, ...args) => (listeners.get(channel) || []).forEach((fn) => fn(...args));

  let missed = false;
  const source = new EventSource('/api/events');
  source.onopen = () => {
    host.online = true;
    note('connection', null);
    // Anything may have happened while the connection was gone, so start from a fresh page.
    if (missed) location.reload();
  };
  source.onmessage = (e) => JSON.parse(e.data).forEach(([channel, ...args]) => tell(channel, ...args));
  source.onerror = () => {
    host.online = false;
    missed = true;
    note('connection', 'No connection to the server. Trying again…');
    if (source.readyState === EventSource.CLOSED) setTimeout(() => location.reload(), 3000);
  };

  // ---------- small messages and the server's health ----------

  const notes = new Map();
  function note(key, text) {
    if (text) notes.set(key, text);
    else notes.delete(key);
    let bar = document.getElementById('host-note');
    if (!bar) {
      if (!document.body || !notes.size) return;
      bar = document.createElement('div');
      bar.id = 'host-note';
      bar.setAttribute('role', 'status');
      document.body.append(bar);
    }
    bar.textContent = [...notes.values()].pop() || '';
    bar.hidden = !notes.size;
  }

  function health(info) {
    const gb = (mb) => `${(mb / 1024).toFixed(1)} GB`;
    const low = info.availableMb < Math.max(1024, info.totalMb * 0.1);
    const hot = info.temperature !== null && info.temperature >= 92;
    const part = (text, bad) => {
      const span = document.createElement('span');
      span.textContent = text;
      if (bad) span.className = 'bad';
      return span;
    };
    const box = document.getElementById('host-health');
    box.replaceChildren(
      Object.assign(document.createElement('strong'), { textContent: info.name }),
      part(`${gb(info.availableMb)} memory free`, low),
      part(`Processor ${info.processor}%${info.temperature !== null ? ` · ${info.temperature} °C` : ''}`, hot),
      ...(info.diskFreeGb !== null ? [part(`${info.diskFreeGb} GB disk free`, info.diskFreeGb < 10)] : []),
    );
    box.title = low ? 'Memory is nearly used up. Stop a server you are not playing on.' : hot ? 'The processor is very hot. Check that air can get to the fans.' : 'How the server computer is doing right now';
  }

  async function watchHealth() {
    if (!document.hidden && host.online) {
      try {
        const info = await call('host:info', []);
        host.name = info.name;
        host.availableMb = info.availableMb;
        document.title = `EZ Host · ${info.name}`;
        health(info);
      } catch {
        // shown by the connection message
      }
    }
    setTimeout(watchHealth, 10000);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const box = document.createElement('div');
    box.id = 'host-health';
    document.querySelector('.sidebar-foot').prepend(box);
    watchHealth();
    on('host:notify')(({ title, body }) => {
      if (document.hidden && window.Notification && Notification.permission === 'granted') new Notification(title, { body, silent: true });
    });
  });

  // ---------- the API itself ----------

  const api = {};
  for (const [name, channel] of Object.entries(calls)) {
    api[name] = LOCAL[channel] ? async (...args) => LOCAL[channel](...args)
      : PICKS[channel] ? (...args) => withFiles(channel, args)
        : (...args) => call(channel, args);
  }
  for (const [name, channel] of Object.entries(events)) api[name] = on(channel);
  window.api = Object.freeze(api);
})();
