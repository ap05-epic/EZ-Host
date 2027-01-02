// "Servers on another computer": opens an EZ Host that runs on a Linux machine
// in its own window. Only in the Windows app; see src/main/remote.js.

async function renderRemotes(list) {
  const hosts = list || (await attempt(() => api.remoteHosts())) || [];
  fill($('remote-list'), hosts.map((h) => el('li', {},
    el('div', { class: 'grow' }, el('strong', {}, h.name), el('span', { class: 'muted small' }, h.address)),
    el('label', { class: 'checkbox small' },
      el('input', { type: 'checkbox', checked: h.atStart ? '' : null, onchange: async (e) => renderRemotes(await attempt(() => api.setRemoteAtStart(h.address, e.target.checked))) }),
      ' Open at start'),
    el('button', { class: 'btn', type: 'button', onclick: (e) => connectRemote(h.address, e.target) }, h.open ? 'Show' : 'Open'),
    el('button', { class: 'btn btn-ghost', type: 'button', title: `Forget ${h.name}`, 'aria-label': `Forget ${h.name}`, onclick: async () => renderRemotes(await attempt(() => api.forgetRemote(h.address))) }, '×'))));
  return hosts;
}

async function connectRemote(address, button) {
  const error = $('remote-error');
  const label = button.textContent;
  error.classList.add('hidden');
  button.disabled = true;
  button.textContent = 'Connecting…';
  try {
    renderRemotes(await api.connectRemote(address));
    $('remote-address').value = '';
    $('remote-modal').classList.add('hidden');
  } catch (err) {
    error.textContent = String(err.message || err).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
    error.classList.remove('hidden');
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

if (!REMOTE) {
  const close = () => $('remote-modal').classList.add('hidden');
  $('remote-btn').onclick = async () => {
    $('remote-error').classList.add('hidden');
    $('remote-modal').classList.remove('hidden');
    const hosts = await renderRemotes();
    if (!hosts.length) $('remote-address').focus();
  };
  $('remote-close').onclick = close;
  $('remote-modal').onclick = (e) => { if (e.target === $('remote-modal')) close(); };
  $('remote-modal').onkeydown = (e) => { if (e.key === 'Escape') close(); };
  $('remote-form').onsubmit = (e) => {
    e.preventDefault();
    const address = $('remote-address').value.trim();
    if (!address) return $('remote-address').focus();
    return connectRemote(address, $('remote-connect'));
  };
}
