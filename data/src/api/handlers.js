// Everything the screens can ask for, in one place. The Windows app answers these
// over Electron's IPC; the Linux host answers the same list over a private web
// page. Whatever differs between the two (file pickers, notifications, opening
// folders) comes in as `desktop`, and who is asking comes in as `session`.
const path = require('path');
const fs = require('fs/promises');
const modrinth = require('../engine/modrinth');
const { lanAddresses, isPrivate } = require('../engine/network');
const cohostAuth = require('../engine/cohost-auth');
const { createStatusServer } = require('../engine/status-server');

const COHOST_PERMISSIONS = ['server', 'console', 'players', 'files', 'backups', 'settings', 'tools'];
/** What a co-host needs for each request. Anything not listed is for the host only. */
const CHANNEL_PERMISSION = {
  'servers:list': 'server', 'servers:get': 'server', 'servers:console': 'console', 'servers:start': 'server', 'servers:stop': 'server',
  'servers:acceptEula': 'server', 'servers:players': 'server', 'profiles:list': 'server', 'servers:checkProfile': 'server',
  'servers:command': 'console', 'servers:update': 'settings', 'servers:properties': 'settings', 'servers:setProperties': 'settings',
  'servers:delete': 'settings', 'servers:openFolder': 'settings', 'servers:players': 'players', 'players:list': 'players',
  'whitelist:status': 'players', 'whitelist:add': 'players', 'whitelist:remove': 'players', 'whitelist:enable': 'players', 'whitelist:deny': 'players',
  'players:details': 'players', 'players:action': 'players', 'map:dimensions': 'server', 'map:regions': 'server', 'map:tile': 'server',
  'map:players': 'players', 'map:forceloaded': 'server', 'map:forceload': 'server', 'servers:joinInfo': 'server', 'servers:clientNeeds': 'server',
  'servers:exportClientPack': 'server', 'controls:read': 'server', 'controls:set': 'settings', 'controls:preset': 'settings', 'controls:action': 'tools', 'friends:pack': 'server', 'friends:savePack': 'settings', 'friends:search': 'server', 'friends:exportPack': 'server', 'servers:newAddress': 'settings', 'servers:tunnel': 'server',
  'servers:pregen': 'server', 'servers:installChunky': 'settings', 'servers:pregenStart': 'server', 'servers:pregenPause': 'server',
  'servers:pregenContinue': 'server', 'servers:pregenCancel': 'server', 'playit:status': 'server', 'playit:link': 'settings',
  'playit:unlink': 'settings', 'playit:retry': 'settings', 'files:list': 'files', 'files:read': 'files', 'files:write': 'files',
  'files:mkdir': 'files', 'files:rename': 'files', 'files:delete': 'files', 'files:upload': 'files', 'files:download': 'files',
  'files:archive': 'files', 'files:extract': 'files', 'backups:list': 'backups', 'backups:create': 'backups', 'backups:restore': 'backups',
  'backups:settings': 'backups', 'backups:setSettings': 'backups', 'tasks:list': 'backups', 'tasks:save': 'backups', 'tasks:run': 'backups',
  'servers:activity': 'server', 'servers:metrics': 'server', 'servers:commands': 'tools', 'servers:setCommands': 'tools',
  'servers:setDiskWarning': 'settings',
  'servers:changeSoftware': 'settings', 'plugins:search': 'tools', 'plugins:install': 'tools', 'extras:list': 'server', 'extras:addMod': 'settings', 'modrinth:compareUpdate': 'settings',
  'modrinth:update': 'settings', 'servers:installBedrock': 'tools', 'share:export': 'server', 'settings:hostName': 'server', 'items:art': 'players', 'settings:setHostName': 'settings',
  'servers:exportStatusPage': 'server', 'system:copy': 'server', 'system:totalMemoryMb': 'server',
  'settings:notifications': 'settings', 'settings:setNotifications': 'settings',
  'minecraft:versions': 'server',
  'zomboid:localConfigs': 'server', 'servers:createZomboid': 'settings', 'servers:retryZomboidSetup': 'settings', 'zomboid:settings': 'settings', 'zomboid:saveSettings': 'settings',
  'zomboid:collections': 'server', 'zomboid:previewCollection': 'server', 'zomboid:installCollection': 'settings', 'zomboid:suggestions': 'server', 'zomboid:installPicks': 'settings', 'zomboid:sandbox': 'settings', 'zomboid:items': 'players', 'zomboid:presets': 'server', 'zomboid:applyPreset': 'settings', 'zomboid:vehicles': 'players', 'zomboid:perks': 'players', 'zomboid:mapInfo': 'server', 'zomboid:mapTile': 'server', 'zomboid:positions': 'players', 'zomboid:serverAction': 'tools', 'zomboid:serverOptions': 'settings', 'zomboid:saveServerOptions': 'settings', 'zomboid:saveSandbox': 'settings',
  'rust:hostAccounts': 'settings', 'servers:createRust': 'settings', 'servers:retryRustSetup': 'settings', 'rust:joinInfo': 'server', 'rust:recheck': 'server', 'rust:retryPhone': 'server', 'rust:allowFirewall': 'settings',
  'rust:settings': 'settings', 'rust:saveSettings': 'settings', 'rust:newWorld': 'settings', 'rust:items': 'players', 'rust:serverAction': 'tools',
  'rust:plugins': 'server', 'rust:setPlugins': 'settings', 'rust:pluginPicks': 'server', 'rust:pluginSearch': 'server', 'rust:pluginInstall': 'settings', 'rust:pluginEnable': 'settings', 'rust:pluginRemove': 'settings', 'rust:pluginUpdates': 'server', 'rust:pluginUpdate': 'settings', 'rust:pluginSettings': 'settings', 'rust:savePluginSettings': 'settings', 'rust:pluginRights': 'settings', 'rust:setPluginRight': 'settings', 'rust:mapInfo': 'server', 'rust:mapDraw': 'server', 'rust:mapLive': 'players', 'rust:mapAction': 'players', 'rust:vehicles': 'players', 'rust:player': 'players', 'rust:rules': 'settings', 'rust:saveRules': 'settings', 'rust:saveRates': 'settings', 'rust:saveEvents': 'settings', 'rust:applyPreset': 'settings', 'rust:presets': 'server', 'rust:setInvite': 'settings', 'rust:pluginFile': 'settings',
  'host:info': 'server', 'settings:app': 'server', 'settings:setApp': 'settings',
  'mods:overview': 'server', 'mods:setEnabled': 'settings',
  'perf:advice': 'server', 'perf:applySettings': 'settings', 'perf:installMods': 'settings', 'servers:setMemory': 'settings',
  'servers:icon': 'server', 'servers:chooseIcon': 'settings', 'servers:removeIcon': 'settings',
  'sftp:start': 'settings', 'sftp:stop': 'settings', 'sftp:status': 'settings',
  'status:start': 'settings', 'status:stop': 'settings', 'status:state': 'settings', 'status:open': 'settings',
};

/** What a co-host needs to hear each live update. */
const EVENT_PERMISSION = {
  'server:console': 'console', 'server:players': 'players', 'server:whitelist': 'players', 'server:backup': 'backups', 'server:task': 'backups', 'playit:status': 'settings',
};

const describeUser = (cohost) => (cohost
  ? { username: cohost.username, permissions: cohost.permissions, host: false }
  : { username: 'Host', permissions: COHOST_PERMISSIONS, host: true });

function safeFileName(name) {
  return String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'server';
}

const lanIPv4 = () => [...new Set(lanAddresses().map((a) => a.address))];

/** Throws if this co-host may not use `channel`. */
function requirePermission(cohost, channel) {
  if (!cohost || channel.startsWith('auth:')) return;
  const required = CHANNEL_PERMISSION[channel];
  if (!required || !cohost.permissions.includes(required)) throw new Error(`This co-host account does not have permission to use ${required || 'this feature'}.`);
}

/**
 * Build the API. Returns { channels, call(channel, args), cohost(username), checkCohost(credentials), close() }.
 *   send(channel, ...args)   tell every open screen about something
 *   session                  { cohost(), signIn(cohost), signOut(), send(channel, ...args) } for whoever is asking right now
 *   desktop                  { userData, pickFiles, saveFile, iconPng, openFolder, openUrl, copy, notify, canEncrypt, encrypt, decrypt, startWithWindows }
 */
function createApi({ manager, send, session, desktop }) {
  const channels = new Map();
  const handle = (channel, fn) => channels.set(channel, fn);
  let sftpHost = null;
  let statusHost = null;
  const authFailures = new Map();
  const accountsFile = path.join(desktop.userData, 'cohosts.json');

  async function readCohosts() {
    try { return JSON.parse(await fs.readFile(accountsFile, 'utf8')); }
    catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  }

  /** Check a co-host's name, password and authenticator code. Returns { username, permissions } or throws. */
  async function checkCohost({ username, password, code }) {
    const name = String(username || '').trim().toLowerCase();
    if (String(password || '').length > 128) throw new Error('The password is too long.');
    const now = Date.now();
    const failures = authFailures.get(name) || { count: 0, since: now };
    if (now - failures.since > 15 * 60 * 1000) { failures.count = 0; failures.since = now; }
    if (failures.count >= 5) throw new Error('Too many sign-in attempts. Wait 15 minutes and try again.');
    const account = (await readCohosts()).find((item) => item.username.toLowerCase() === name);
    let valid = Boolean(account && cohostAuth.checkPassword(password, account));
    if (valid && account.totpSecret) {
      try { valid = cohostAuth.verifyTotp(desktop.decrypt(account.totpSecret), code); }
      catch { valid = false; }
    }
    if (!valid) {
      failures.count += 1;
      // Names are typed by whoever is trying, so the list may not grow without end.
      if (authFailures.size > 1000) authFailures.clear();
      authFailures.set(name, failures);
      throw new Error('Username, password, or authenticator code is incorrect.');
    }
    authFailures.delete(name);
    return { username: account.username, permissions: account.permissions };
  }

  handle('auth:current', () => describeUser(session.cohost()));
  handle('auth:list', async () => {
    if (session.cohost()) throw new Error('Only the host can manage co-host accounts.');
    return (await readCohosts()).map(({ username, permissions, totpSecret }) => ({ username, permissions, twoFactor: Boolean(totpSecret) }));
  });
  handle('auth:create', async ({ username, password, permissions, twoFactor }) => {
    if (session.cohost()) throw new Error('Only the host can create co-host accounts.');
    const name = String(username || '').trim();
    if (!/^[A-Za-z0-9_.-]{3,24}$/.test(name)) throw new Error('Use a username with 3–24 letters, numbers, dots, dashes, or underscores.');
    if (String(password || '').length < 10 || String(password || '').length > 128) throw new Error('Use a password with 10–128 characters.');
    const accounts = await readCohosts();
    if (accounts.some((account) => account.username.toLowerCase() === name.toLowerCase())) throw new Error('That co-host username already exists.');
    const selected = [...new Set((Array.isArray(permissions) ? permissions : []).filter((permission) => COHOST_PERMISSIONS.includes(permission)))];
    if (!selected.length) throw new Error('Select at least one permission.');
    if (!selected.includes('server')) throw new Error('Co-hosts need Server overview access to select a server.');
    const passwordRecord = cohostAuth.hashPassword(password);
    let secret = null;
    if (twoFactor) {
      if (!desktop.canEncrypt()) throw new Error('Secrets cannot be stored safely on this account.');
      secret = cohostAuth.createTotpSecret();
    }
    accounts.push({ username: name, salt: passwordRecord.salt, passwordHash: passwordRecord.hash, permissions: selected, totpSecret: secret ? desktop.encrypt(secret) : null, createdAt: new Date().toISOString() });
    await fs.writeFile(accountsFile, JSON.stringify(accounts, null, 2));
    return { username: name, permissions: selected, twoFactorSecret: secret };
  });
  handle('auth:login', async (credentials) => {
    session.signIn(await checkCohost(credentials || {}));
    const user = describeUser(session.cohost());
    manager.setActor(user.username);
    session.send('auth:changed', user);
    return user;
  });
  handle('auth:logout', () => {
    session.signOut();
    const user = describeUser(session.cohost());
    manager.setActor(user.username);
    session.send('auth:changed', user);
    return user;
  });
  handle('auth:remove', async (username) => {
    if (session.cohost()) throw new Error('Only the host can remove co-host accounts.');
    const accounts = await readCohosts();
    const next = accounts.filter((item) => item.username !== username);
    if (next.length === accounts.length) return false;
    await fs.writeFile(accountsFile, JSON.stringify(next, null, 2));
    return true;
  });

  handle('modrinth:search', (query, opts) => modrinth.searchModpacks(query, opts));
  handle('modrinth:picks', () => manager.modpackPicks());
  handle('plugins:picks', () => manager.pluginPicks());
  handle('minecraft:paperVersions', () => manager.paperVersions());
  handle('extras:list', (id) => manager.extras(id));
  handle('extras:addMod', (id, slug) => manager.addServerMod(id, slug));
  handle('modrinth:versions', (projectId) => modrinth.getModpackVersions(projectId));
  handle('plugins:search', (query, options) => manager.searchPlugins(query, options));
  handle('plugins:install', (id, projectId, opts) => manager.installPlugin(id, projectId, { backupBefore: !(opts && opts.backup === false) }));
  handle('servers:installBedrock', (id) => manager.installBedrockBridge(id));

  handle('servers:list', () => manager.list());
  handle('servers:get', (id) => manager.describe(id));
  handle('servers:console', (id) => manager.consoleHistory(id));
  handle('servers:metrics', (id) => manager.serverMetrics(id));
  handle('servers:setDiskWarning', (id, gigabytes) => manager.setDiskWarningLimit(id, gigabytes));
  handle('servers:activity', (id) => manager.activity(id));
  handle('servers:commands', (id) => manager.commandButtons(id));
  handle('servers:setCommands', (id, buttons) => manager.setCommandButtons(id, buttons));
  handle('servers:changeSoftware', (id, software, minecraft) => manager.changeSoftware(id, software, minecraft));
  handle('modrinth:compareUpdate', (id) => manager.compareModpackUpdate(id));
  handle('modrinth:update', (id, versionId) => manager.updateModpack(id, versionId));
  handle('settings:notifications', () => manager.readSettings().notifications || { start: true, stop: true, crash: true, attention: true });
  handle('settings:setNotifications', async (preferences) => {
    const saved = Object.fromEntries(['start', 'stop', 'crash', 'attention'].map((key) => [key, preferences && preferences[key] !== false]));
    await manager.updateSettings({ notifications: saved });
    return saved;
  });
  handle('servers:exportStatusPage', async (id) => {
    const server = manager.describe(id);
    const join = manager.joinInfo(id);
    const players = manager.players(id);
    const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const address = manager.tunnelStatus(id).address || (join.lan[0] && join.lan[0].address) || join.local;
    const status = server.status === 'running' ? 'Online' : server.status === 'installing' ? 'Installing' : 'Offline';
    const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${safe(server.name)} — Minecraft server</title><style>body{margin:0;background:#14161a;color:#e7ebf2;font:16px system-ui;display:grid;place-items:center;min-height:100vh}.card{width:min(640px,calc(100% - 40px));box-sizing:border-box;padding:28px;background:#20242b;border:1px solid #3a404b;border-radius:16px}h1{margin-top:0}.tag{color:#8bd5ff}.address{padding:12px;background:#14161a;border-radius:8px;font:600 20px ui-monospace,monospace;word-break:break-all}li{margin:6px 0}</style><main class="card"><h1>${safe(server.name)}</h1><p class="tag">${safe(status)} · Minecraft ${safe(server.minecraft || 'version not set')}</p><h2>Join address</h2><div class="address">${safe(address)}</div><p>Java Edition players can add this address in Multiplayer. Use the Minecraft version shown above${server.loader && server.loader !== 'vanilla' ? ` with ${safe(server.loader)} ${safe(server.loaderVersion || '')} and the server's modpack` : ''}.</p><h2>Players online</h2><p>${players.length ? players.map(safe).join(', ') : 'No players right now.'}</p><p>Shared from EZ Host.</p></main></html>`;
    return desktop.saveFile({
      title: 'Export shareable server status', folder: 'documents', name: `${safeFileName(server.name)}-join.html`,
      filters: [{ name: 'HTML page', extensions: ['html'] }],
    }, (file) => fs.writeFile(file, html, 'utf8'));
  });
  handle('sftp:status', (id) => sftpHost
    ? { active: true, otherServer: sftpHost.serverId !== id, serverName: manager.describe(sftpHost.serverId).name, port: sftpHost.port, host: sftpHost.host, username: 'minecraft', fingerprint: sftpHost.fingerprint }
    : { active: false });
  handle('sftp:start', async (id, { port = 2222, lanAccess = false } = {}) => {
    const listenPort = Math.max(1024, Math.min(65535, Math.floor(Number(port) || 2222)));
    if (sftpHost) { await sftpHost.close(); sftpHost = null; }
    const password = require('crypto').randomBytes(24).toString('base64url');
    const service = await require('../engine/sftp-host').startSftpHost({
      root: manager.serverDir(id), hostKeyPath: path.join(desktop.userData, 'sftp-host-key'),
      password, port: listenPort, lanAccess: Boolean(lanAccess),
      onChange: (action, details) => manager.audit(id, action, details, 'SFTP client'),
    });
    sftpHost = { ...service, serverId: id };
    await manager.audit(id, 'Started SFTP access', { port: listenPort, lanAccess: Boolean(lanAccess) });
    const addresses = lanAccess ? lanIPv4() : ['127.0.0.1'];
    return { active: true, port: listenPort, host: service.host, addresses, username: service.username, password, fingerprint: service.fingerprint };
  });
  handle('sftp:stop', async (id) => {
    if (!sftpHost) return false;
    const activeServerId = sftpHost.serverId;
    await sftpHost.close();
    sftpHost = null;
    await manager.audit(activeServerId, 'Stopped SFTP access');
    return true;
  });
  handle('status:state', (id) => statusHost
    ? { active: true, otherServer: statusHost.serverId !== id, serverName: manager.describe(statusHost.serverId).name, host: statusHost.host, port: statusHost.port, lanAccess: statusHost.lanAccess, addresses: statusHost.addresses }
    : { active: false });
  handle('status:open', async (id) => {
    if (!statusHost || statusHost.serverId !== id) throw new Error('Start the live status page first.');
    await desktop.openUrl(`http://127.0.0.1:${statusHost.port}/`);
    return true;
  });
  handle('status:start', async (id, { lanAccess = false } = {}) => {
    if (statusHost) { await statusHost.close(); statusHost = null; }
    const port = 27892;
    const service = await createStatusServer({ port, lanAccess: Boolean(lanAccess), getStatus: async () => {
      const server = manager.describe(id);
      const join = manager.joinInfo(id);
      const tunnel = manager.tunnelStatus(id);
      const address = tunnel.address || (join.lan[0] && join.lan[0].address) || join.local;
      return {
        name: server.name, online: server.status === 'running', version: server.minecraft,
        software: server.software || null, loader: server.loader, loaderVersion: server.loaderVersion,
        address, players: server.status === 'running' ? manager.players(id) : [], updatedAt: new Date().toISOString(),
      };
    } });
    const addresses = lanAccess ? lanIPv4() : ['127.0.0.1'];
    statusHost = { ...service, serverId: id, lanAccess: Boolean(lanAccess), addresses };
    await manager.audit(id, 'Started live status page', { port, lanAccess: Boolean(lanAccess) });
    return { active: true, host: service.host, port, lanAccess: Boolean(lanAccess), addresses };
  });
  handle('status:stop', async (id) => {
    if (!statusHost) return false;
    const activeServerId = statusHost.serverId;
    await statusHost.close();
    statusHost = null;
    await manager.audit(activeServerId, 'Stopped live status page');
    return true;
  });
  handle('backups:list', (id) => manager.listBackups(id));
  handle('backups:create', (id, reason) => manager.createBackup(id, reason));
  handle('backups:restore', (id, backupId) => manager.restoreBackup(id, backupId));
  handle('backups:settings', (id) => manager.backupSettings(id));
  handle('backups:setSettings', (id, patch) => manager.setBackupSettings(id, patch));
  handle('tasks:list', (id) => manager.listTasks(id));
  handle('tasks:save', (id, tasks) => manager.saveTasks(id, tasks));
  handle('tasks:run', (id, taskId) => manager.runTaskNow(id, taskId));
  handle('files:list', (id, dir) => manager.listFiles(id, dir));
  handle('files:read', (id, file) => manager.readServerFile(id, file));
  handle('files:write', (id, file, text) => manager.writeServerFile(id, file, text));
  handle('files:mkdir', (id, dir, name) => manager.createServerFolder(id, dir, name));
  handle('files:rename', (id, file, name) => manager.renameServerFile(id, file, name));
  handle('files:delete', (id, file) => manager.deleteServerFile(id, file));
  handle('files:upload', async (id, dir) => {
    const files = await desktop.pickFiles({ title: 'Upload server files', multiple: true });
    if (!files) return false;
    for (const file of files) await manager.uploadServerFile(id, dir, file);
    return true;
  });
  handle('files:download', async (id, file) => {
    return Boolean(await desktop.saveFile({ title: 'Download server file', name: path.basename(file) }, (dest) => manager.downloadServerFile(id, file, dest)));
  });
  handle('files:archive', async (id, folder) => {
    const name = path.basename(folder) || 'server-files';
    return Boolean(await desktop.saveFile({
      title: 'Create a ZIP archive', name: `${safeFileName(name)}.zip`, filters: [{ name: 'ZIP archive', extensions: ['zip'] }],
    }, (dest) => manager.archiveServerFolder(id, folder, dest)));
  });
  handle('files:extract', (id, file) => manager.extractServerArchive(id, file));
  handle('servers:createFromModrinth', (opts) => manager.createFromModrinth(opts));
  handle('servers:createFromFile', async (opts) => {
    const files = await desktop.pickFiles({ title: 'Choose a Modrinth modpack', filters: [{ name: 'Modrinth modpack', extensions: ['mrpack'] }] });
    return files ? manager.createFromFile({ ...opts, filePath: files[0] }) : null;
  });
  handle('servers:acceptEula', (id) => manager.acceptEula(id));
  handle('servers:start', (id) => manager.start(id));
  handle('servers:stop', (id) => manager.stop(id));
  handle('servers:command', (id, command) => manager.sendCommand(id, command));
  handle('servers:update', (id, patch) => {
    // Only let the UI change user-editable settings.
    const allowed = {};
    if (typeof patch.name === 'string' && patch.name.trim()) allowed.name = patch.name.trim().slice(0, 64);
    if (typeof patch.autoRestart === 'boolean') allowed.autoRestart = patch.autoRestart;
    if (typeof patch.modUpdateRestart === 'boolean') allowed.modUpdateRestart = patch.modUpdateRestart;
    if (Number.isInteger(patch.memoryMb) && patch.memoryMb >= 1024 && patch.memoryMb <= 65536) {
      allowed.memoryMb = patch.memoryMb;
    }
    return manager.updateConfig(id, allowed);
  });
  handle('servers:properties', (id) => manager.readProperties(id));
  handle('servers:setProperties', (id, patch) => {
    const allowed = {};
    const values = patch && typeof patch === 'object' ? patch : {};
    const valid = {
      motd: (value) => String(value).slice(0, 256).replace(/[\r\n]/g, ' '),
      difficulty: (value) => ['peaceful', 'easy', 'normal', 'hard'].includes(value) ? value : undefined,
      gamemode: (value) => ['survival', 'creative', 'adventure', 'spectator'].includes(value) ? value : undefined,
      'server-port': (value) => Number.isInteger(Number(value)) && Number(value) >= 1024 && Number(value) <= 65535 ? String(Number(value)) : undefined,
      'max-players': (value) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 200 ? String(Number(value)) : undefined,
      'spawn-protection': (value) => Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 1000 ? String(Number(value)) : undefined,
      pvp: (value) => ['true', 'false'].includes(String(value)) ? String(value) : undefined,
      'enable-command-block': (value) => ['true', 'false'].includes(String(value)) ? String(value) : undefined,
      'force-gamemode': (value) => ['true', 'false'].includes(String(value)) ? String(value) : undefined,
    };
    for (const [key, value] of Object.entries(values)) if (valid[key]) { const safe = valid[key](value); if (safe !== undefined) allowed[key] = safe; }
    return manager.writeProperties(id, allowed);
  });
  handle('servers:delete', async (id) => {
    if (sftpHost && sftpHost.serverId === id) { await sftpHost.close(); sftpHost = null; }
    if (statusHost && statusHost.serverId === id) { await statusHost.close(); statusHost = null; }
    return manager.remove(id);
  });
  handle('servers:openFolder', (id) => desktop.openFolder(manager.serverDir(id)));
  handle('system:totalMemoryMb', () => Math.floor(require('os').totalmem() / 1024 / 1024));
  handle('system:copy', (text) => { desktop.copy(String(text)); return true; });

  handle('playit:status', () => manager.playitStatus());
  handle('playit:link', () => {
    // Runs in the background; progress arrives as 'playit' events.
    manager.linkPlayit((url) => desktop.openUrl(url)).catch(() => {});
  });
  handle('playit:unlink', () => manager.unlinkPlayit());
  handle('playit:retry', (id) => manager.startTunnel(id));
  handle('servers:players', (id) => manager.players(id));
  handle('servers:tunnel', (id) => manager.tunnelStatus(id));
  handle('servers:pregen', (id) => manager.pregenStatus(id));
  handle('players:list', (id) => manager.listPlayersWithNames(id));
  handle('whitelist:status', (id) => manager.whitelistStatus(id));
  handle('whitelist:add', (id, name, password) => manager.whitelistAdd(id, name, password));
  handle('whitelist:remove', (id, name) => manager.whitelistRemove(id, name));
  handle('whitelist:enable', (id, on) => manager.setWhitelistEnabled(id, Boolean(on)));
  handle('whitelist:deny', (id, name) => manager.denyJoiner(id, name));
  handle('settings:hostName', () => manager.hostName());
  handle('items:art', (version, id, serverId) => require('../engine/item-art').itemArt(version, id, manager.paths.cache, serverId ? path.join(manager.serverDir(serverId), 'mods') : null));
  handle('zomboid:localConfigs', () => manager.zomboid.localConfigs());
  handle('servers:createZomboid', (opts) => manager.zomboid.create(opts || {}));
  handle('servers:retryZomboidSetup', (id) => manager.zomboid.retrySetup(id));
  handle('zomboid:settings', (id) => manager.zomboid.settings(id));
  handle('zomboid:saveSettings', (id, values) => manager.zomboid.saveSettings(id, values || {}));
  handle('zomboid:collections', () => manager.zomboid.listCollections());
  handle('zomboid:previewCollection', (link) => manager.zomboid.previewCollection(link));
  handle('zomboid:installCollection', (id, link) => manager.zomboid.installCollection(id, link));
  handle('zomboid:suggestions', () => manager.zomboid.suggestions());
  handle('zomboid:installPicks', (id, mods) => manager.zomboid.installPicks(id, mods || []));
  handle('zomboid:sandbox', (id) => manager.zomboid.sandbox(id));
  handle('zomboid:items', (id) => manager.zomboid.items(id));
  handle('zomboid:presets', () => manager.zomboid.presets().map(({ id, name, description }) => ({ id, name, description })));
  handle('zomboid:applyPreset', (id, preset) => manager.zomboid.applyPreset(id, preset));
  handle('zomboid:vehicles', (id) => manager.zomboid.vehicles(id));
  handle('zomboid:perks', () => require('../games/zomboid').PERKS);
  handle('zomboid:mapInfo', () => manager.zomboid.mapInfo());
  handle('zomboid:mapTile', (level, tx, ty) => manager.zomboid.mapTile(level, tx, ty));
  handle('zomboid:positions', (id) => manager.zomboid.playerPositions(id));
  handle('zomboid:serverAction', (id, action, args) => manager.zomboid.serverAction(id, action, args || {}));
  handle('zomboid:serverOptions', (id) => manager.zomboid.serverOptions(id));
  handle('zomboid:saveServerOptions', (id, values) => manager.zomboid.saveServerOptions(id, values || {}));
  handle('zomboid:saveSandbox', (id, values) => manager.zomboid.saveSandbox(id, values || {}));
  handle('rust:hostAccounts', () => manager.rust.hostAccounts());
  handle('servers:createRust', (opts) => manager.rust.create(opts || {}));
  handle('servers:retryRustSetup', (id) => manager.rust.retrySetup(id));
  handle('rust:joinInfo', (id) => manager.rust.joinInfo(id));
  handle('rust:recheck', (id) => manager.rust.recheck(id));
  handle('rust:retryPhone', (id) => manager.rust.retryPhone(id));
  handle('rust:allowFirewall', () => manager.rust.allowFirewall());
  handle('rust:settings', (id) => manager.rust.settings(id));
  handle('rust:saveSettings', (id, values) => manager.rust.saveSettings(id, values || {}));
  handle('rust:newWorld', (id, options) => manager.rust.newWorld(id, options || {}));
  handle('rust:items', () => manager.rust.items());
  handle('rust:serverAction', (id, action, args) => manager.rust.serverAction(id, action, args || {}));
  handle('rust:plugins', (id) => manager.rust.plugins.list(id).then((list) => ({ ...list, status: manager.rust.pluginStatus(id) })));
  handle('rust:setPlugins', (id, enabled) => manager.rust.setPlugins(id, enabled));
  handle('rust:pluginPicks', (id) => manager.rust.plugins.picks(id));
  handle('rust:pluginSearch', (id, options) => manager.rust.plugins.search(id, options || {}));
  handle('rust:pluginInstall', (id, plugin) => manager.rust.plugins.install(id, plugin || {}));
  handle('rust:pluginEnable', (id, name, enabled) => manager.rust.plugins.setEnabled(id, name, enabled));
  handle('rust:pluginRemove', (id, name, options) => manager.rust.plugins.remove(id, name, options || {}));
  handle('rust:pluginUpdates', (id) => manager.rust.plugins.updates(id));
  handle('rust:pluginUpdate', (id, name) => manager.rust.plugins.update(id, name));
  handle('rust:pluginSettings', (id, name) => manager.rust.plugins.settings(id, name));
  handle('rust:savePluginSettings', (id, name, values) => manager.rust.plugins.saveSettings(id, name, values || {}));
  handle('rust:pluginRights', (id, name) => manager.rust.plugins.rights(id, name));
  handle('rust:setPluginRight', (id, right, who) => manager.rust.plugins.setRight(id, right, who));
  handle('rust:mapInfo', (id, options) => manager.rust.map.info(id, options || {}));
  handle('rust:mapDraw', (id) => manager.rust.map.draw(id));
  handle('rust:mapLive', (id) => manager.rust.map.live(id));
  handle('rust:mapAction', (id, action, args) => manager.rust.mapAction(id, action, args || {}));
  handle('rust:vehicles', () => manager.rust.vehicles());
  handle('rust:player', (id, player) => manager.rust.player(id, player));
  handle('rust:rules', (id) => manager.rust.rules.view(id));
  handle('rust:saveRules', (id, values) => manager.rust.rules.save(id, values || {}));
  handle('rust:saveRates', (id, values) => manager.rust.rules.saveRates(id, values || {}));
  handle('rust:saveEvents', (id, values) => manager.rust.rules.saveEvents(id, values || {}));
  handle('rust:applyPreset', (id, preset) => manager.rust.rules.applyPreset(id, preset));
  handle('rust:presets', () => manager.rust.presets());
  handle('rust:setInvite', (id, options) => manager.rust.setInvite(id, options || {}));
  handle('rust:pluginFile', async (id) => {
    const files = await desktop.pickFiles({ title: 'Choose a Rust plugin', filters: [{ name: 'Rust plugin', extensions: ['cs'] }] });
    return files ? manager.rust.plugins.installFile(id, files[0]) : null;
  });
  handle('settings:app', () => manager.appSettings());
  handle('settings:setApp', async (patch) => {
    const next = await manager.setAppSettings(patch || {});
    if (typeof (patch || {}).startWithWindows === 'boolean') desktop.startWithWindows(next.startWithWindows);
    return next;
  });
  handle('settings:setHostName', (name) => manager.setHostName(name));
  handle('map:dimensions', (id) => manager.mapDimensions(id));
  handle('map:regions', (id, dim) => manager.mapRegions(id, dim));
  handle('map:tile', (id, dim, rx, rz, mode) => manager.mapTile(id, dim, rx, rz, mode));
  handle('map:players', (id) => manager.playerPositions(id));
  handle('map:forceloaded', (id, dim) => manager.forceloaded(id, dim));
  handle('map:forceload', (id, dim, rect, add) => manager.forceload(id, dim, rect, add));
  handle('players:details', (id, uuid) => manager.playerDetails(id, uuid));
  handle('players:action', (id, uuid, action, args) => manager.playerAction(id, uuid, action, args));
  handle('servers:installChunky', (id) => manager.installChunky(id));
  handle('mods:overview', (id) => manager.modsOverview(id));
  handle('mods:setEnabled', (id, fileName, enabled) => manager.setModEnabled(id, fileName, Boolean(enabled)));
  handle('perf:advice', (id) => manager.performanceAdvice(id));
  handle('perf:applySettings', (id) => manager.applyPerformanceSettings(id));
  handle('perf:installMods', (id, slugs) => manager.installPerformanceMods(id, Array.isArray(slugs) ? slugs : []));
  handle('servers:setMemory', (id, mb) => {
    const value = Math.round(Number(mb) / 512) * 512;
    if (!(value >= 1024 && value <= 65536)) throw new Error('Invalid memory amount');
    return manager.updateConfig(id, { memoryMb: value });
  });
  handle('servers:icon', (id) => manager.serverIcon(id));
  handle('servers:removeIcon', (id) => manager.setServerIcon(id, null));
  handle('servers:chooseIcon', async (id) => {
    const files = await desktop.pickFiles({ title: 'Choose a server icon', filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'] }] });
    if (!files) return null;
    const png = await desktop.iconPng(files[0]);
    return manager.setServerIcon(id, png);
  });
  handle('servers:pregenStart', (id, radius) => manager.startPregen(id, radius));
  handle('servers:pregenPause', (id) => manager.pausePregen(id));
  handle('servers:pregenContinue', (id) => manager.continuePregen(id));
  handle('servers:pregenCancel', (id) => manager.cancelPregen(id));
  handle('servers:newAddress', (id) => manager.newAddress(id));
  handle('servers:createVanilla', (opts) => manager.createVanilla(opts));
  handle('minecraft:versions', () => manager.listMinecraftVersions());
  handle('system:openExternal', (url) => {
    let target;
    try { target = new URL(String(url)); } catch { return; }
    // Plain http is only for pages the app itself serves at home, such as a server's invite page.
    const ownPage = target.protocol === 'http:' && (target.hostname === 'localhost' || isPrivate(target.hostname));
    if (target.protocol === 'https:' || ownPage) desktop.openUrl(target.href);
  });

  handle('profiles:list', () => manager.listProfiles());
  handle('servers:createFromProfile', (opts) => manager.createFromProfile(opts));
  handle('servers:checkProfile', (id, profileId) => manager.checkProfile(id, profileId));
  handle('servers:joinInfo', (id) => manager.joinInfo(id));
  handle('servers:clientNeeds', async (id) => {
    const needs = await manager.clientNeeds(id);
    return { ...needs, modCount: needs.mods.length, mods: undefined };
  });
  handle('servers:exportClientPack', async (id) => {
    const config = manager.readConfig(id);
    return desktop.saveFile({
      title: 'Save the pack for CurseForge', name: `${safeFileName(config.name)} (CurseForge).zip`, filters: [{ name: 'CurseForge profile', extensions: ['zip'] }],
    }, (file) => manager.exportClientPack(id, file, { onProgress: (done, total) => session.send('server:export', id, { done, total }) }));
  });
  handle('controls:read', (id) => manager.controls.read(id));
  handle('controls:set', (id, patch) => manager.controls.set(id, patch || {}));
  handle('controls:preset', (id, preset) => manager.controls.preset(id, preset));
  handle('controls:action', (id, action, args) => manager.controls.action(id, action, args));
  handle('friends:pack', (id) => manager.friendPack(id));
  handle('friends:savePack', (id, patch) => manager.setFriendPack(id, patch || {}));
  handle('friends:search', (id, kind, query) => manager.searchFriendExtras(id, kind, query));
  handle('friends:exportPack', async (id) => {
    const config = manager.readConfig(id);
    let made = null;
    const file = await desktop.saveFile({
      title: 'Save the file for your friends', name: `${safeFileName(config.name)}.mrpack`, filters: [{ name: 'Minecraft pack', extensions: ['mrpack'] }],
    }, async (out) => { made = await manager.exportFriendPack(id, out); });
    return file ? { ...made, outFile: undefined, file } : null;
  });

  const notify = (kind, title, body) => {
    const prefs = manager.readSettings().notifications || {};
    if (prefs[kind] !== false) desktop.notify(title, body);
  };
  manager.on('console', (id, line) => send('server:console', id, line));
  manager.on('startup', (id, state) => send('server:startup', id, state));
  manager.on('status', (id, status) => {
    send('server:status', id, status);
    const server = manager.describe(id);
    const game = { zomboid: 'Project Zomboid', rust: 'Rust' }[server.game] || 'Minecraft';
    if (status === 'running') notify('start', `${server.name} is online`, `The ${game} server has started.`);
    else if (status === 'stopped' && server.crashed) notify('crash', `${server.name} stopped unexpectedly`, 'Automatic restart is being attempted. Check the console if it does not recover.');
    else if (status === 'stopped') notify('stop', `${server.name} is offline`, `The ${game} server has stopped.`);
    if (status === 'stopped') manager.audit(id, server.crashed ? 'Server crashed' : 'Server stopped', { crashed: server.crashed }).catch(() => {});
    if (status === 'running') manager.audit(id, 'Server started').catch(() => {});
  });
  manager.on('install', (id, event) => send('server:install', id, event));
  manager.on('changed', () => send('servers:changed'));
  manager.on('playit', (state) => send('playit:status', state));
  manager.on('players', (id, players) => send('server:players', id, players));
  manager.on('tunnel', (id, state) => send('server:tunnel', id, state));
  manager.on('pregen', (id, state) => send('server:pregen', id, state));
  manager.on('whitelist', (id, state) => send('server:whitelist', id, state));
  manager.on('backup', (id, state) => send('server:backup', id, state));
  manager.on('mods', (id) => send('server:mods', id));
  manager.on('rust', (id) => send('server:rust', id));
  manager.on('task', (id, state) => send('server:task', id, state));
  manager.on('attention', (id, state) => {
    send('server:attention', id, state);
    const server = manager.describe(id);
    notify('attention', `${server.name} needs attention`, state === 'crash-loop' ? 'Automatic restarts were paused after repeated crashes.' : String(state));
  });

  /** A co-host's current permissions, or null once the owner has removed them. */
  async function cohost(username) {
    const account = (await readCohosts()).find((item) => item.username === username);
    return account ? { username: account.username, permissions: account.permissions } : null;
  }

  async function call(channel, args = []) {
    const fn = channels.get(channel);
    if (!fn) throw new Error('Unknown request');
    const asking = session.cohost();
    requirePermission(asking, channel);
    manager.setActor(asking ? asking.username : 'Host');
    const result = await fn(...args);
    if (channel === 'servers:command') await manager.audit(args[0], 'Ran a console command', { command: String(args[1] || '').slice(0, 160) });
    if (channel === 'players:action') await manager.audit(args[0], 'Used a player control', { action: args[2] });
    return result;
  }

  async function close() {
    await Promise.allSettled([sftpHost && sftpHost.close(), statusHost && statusHost.close()]);
    sftpHost = null;
    statusHost = null;
    await manager.stopAll();
  }

  return { channels, call, cohost, checkCohost, close };
}

module.exports = { createApi, describeUser, lanIPv4, safeFileName, COHOST_PERMISSIONS, EVENT_PERMISSION };
