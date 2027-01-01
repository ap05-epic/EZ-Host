#!/usr/bin/env node
// EZ Host without a screen, for a Linux server. Run it as a service:
//
//   ez-host run                     start the host
//   ez-host link                    a link that signs you in once (for a browser on this computer, or over SSH)
//   ez-host status                  what is running
//   ez-host start|stop <server>     start or stop a game server by name
//   ez-host password                choose the password for signing in from a browser
//
// Settings come from the environment:
//   EZHOST_DATA     where servers, backups and settings are kept (default /var/lib/ez-host)
//   EZHOST_PORT     the page's port (default 27800)
//   EZHOST_LISTEN   extra places to listen besides this computer itself, separated by
//                   commas: "tailscale", "lan", or an address of this computer
//   EZHOST_NAME     the name shown in the app (default: the computer's name)
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const dataDir = process.env.EZHOST_DATA || '/var/lib/ez-host';
const port = Number(process.env.EZHOST_PORT) || 27800;
const socketFile = process.env.EZHOST_SOCKET || (process.env.RUNTIME_DIRECTORY ? path.join(process.env.RUNTIME_DIRECTORY, 'control.sock') : '/run/ez-host/control.sock');

// ---------- the service ----------

/** The addresses behind "tailscale" and "lan" right now. Both can appear later than we do. */
function listenAddresses(setting) {
  const { lanIPv4 } = require('../api/handlers');
  const out = new Set();
  for (const word of String(setting || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    if (word === 'tailscale') {
      for (const [name, list] of Object.entries(os.networkInterfaces())) {
        if (/^tailscale/i.test(name)) for (const a of list) if (a.family === 'IPv4') out.add(a.address);
      }
    } else if (word === 'lan') lanIPv4().forEach((a) => out.add(a));
    else if (net.isIP(word)) out.add(word);
  }
  out.delete('127.0.0.1');
  return [...out];
}

/** Answers the `ez-host` command. Only people who can open the socket file (its group) can talk to it. */
function controlServer({ host, manager, log }) {
  const find = (wanted) => {
    const text = String(wanted || '').trim().toLowerCase();
    const list = manager.list();
    const found = list.filter((s) => s.id === text || s.name.toLowerCase() === text);
    if (found.length !== 1) throw new Error(found.length ? `More than one server is called "${wanted}". Use its id: ${found.map((s) => s.id).join(', ')}` : `No server is called "${wanted}". You have: ${list.map((s) => s.name).join(', ') || 'none yet'}`);
    return found[0];
  };
  const commands = {
    link: () => ({ port, code: host.access.createCode() }),
    status: () => ({ port, servers: manager.list().map((s) => ({ name: s.name, game: s.game || 'minecraft', status: s.status, players: manager.isRunning(s.id) ? manager.players(s.id).length : 0 })) }),
    start: async ([name]) => { const s = find(name); await manager.start(s.id); return { name: s.name }; },
    stop: async ([name]) => { const s = find(name); await manager.stop(s.id); return { name: s.name }; },
    password: ([password]) => { host.access.setPassword(password); return {}; },
  };
  const server = net.createServer((socket) => {
    let text = '';
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('data', async (chunk) => {
      text += chunk;
      if (text.length > 4096) return socket.destroy();
      if (!text.includes('\n')) return;
      let answer;
      try {
        const { command, args = [] } = JSON.parse(text);
        if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command: ${command}`);
        manager.setActor('ez-host command');
        answer = { ok: true, ...(await commands[command](args)) };
      } catch (err) {
        answer = { ok: false, error: err.message };
      }
      socket.end(`${JSON.stringify(answer)}\n`);
    });
  });
  fs.mkdirSync(path.dirname(socketFile), { recursive: true });
  fs.rmSync(socketFile, { force: true });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketFile, () => {
      fs.chmodSync(socketFile, 0o660);
      log(`Waiting for the ez-host command at ${socketFile}`);
      resolve(server);
    });
  });
}

async function run() {
  process.umask(0o027);
  const { ServerManager } = require('../engine/manager');
  const { createHost } = require('./server');
  const { startAutomatically } = require('./boot');
  const log = (text) => console.log(text);
  fs.mkdirSync(dataDir, { recursive: true });
  const manager = new ServerManager(path.join(dataDir, 'data'));
  const host = createHost({ manager, dataDir, name: process.env.EZHOST_NAME || os.hostname(), log });
  await host.listen('127.0.0.1', port);
  log(`EZ Host is ready on http://127.0.0.1:${port} (this computer only)`);

  const wanted = process.env.EZHOST_LISTEN;
  const widen = async () => {
    for (const address of listenAddresses(wanted)) {
      if (widen.done.has(address)) continue;
      try {
        await host.listen(address, port);
        widen.done.add(address);
        log(`Also on http://${address}:${port}`);
      } catch (err) {
        log(`Cannot listen on ${address}: ${err.message}`);
      }
    }
  };
  widen.done = new Set();
  let again = null;
  if (wanted) {
    await widen();
    again = setInterval(widen, 30000);
  }
  const control = await controlServer({ host, manager, log });

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    log(`${signal}: saving and stopping every server…`);
    clearInterval(again);
    control.close();
    await host.close().catch((err) => log(`Stop failed: ${err.message}`));
    log('Everything is saved.');
    process.exit(0);
  };
  process.on('SIGTERM', () => stop('Stopping'));
  process.on('SIGINT', () => stop('Stopping'));
  // One broken request must not take every game server down with it.
  process.on('unhandledRejection', (err) => log(`Unexpected error: ${(err && err.stack) || err}`));
  await startAutomatically(manager, log);
}

// ---------- the command ----------

function ask(command, args = []) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketFile);
    let text = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(`${JSON.stringify({ command, args })}\n`));
    socket.on('data', (d) => (text += d));
    socket.on('error', (err) => reject(new Error(
      err.code === 'EACCES' ? 'You are not allowed to control EZ Host yet. Run "sudo usermod -aG ezhost $USER", then log in again.'
        : err.code === 'ENOENT' || err.code === 'ECONNREFUSED' ? 'EZ Host is not running. Start it with "sudo systemctl start ez-host".'
          : err.message)));
    socket.on('end', () => {
      try {
        const answer = JSON.parse(text);
        if (answer.ok) resolve(answer);
        else reject(new Error(answer.error));
      } catch {
        reject(new Error('EZ Host did not answer'));
      }
    });
  });
}

/** Read a line without showing it. */
function readHidden(question) {
  return new Promise((resolve) => {
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
    rl.question(question, (answer) => {
      rl.close();
      if (process.stdin.isTTY) process.stdout.write('\n');
      resolve(answer);
    });
    if (process.stdin.isTTY) rl._writeToOutput = () => {};
  });
}

const HELP = `EZ Host ${require('../../package.json').version}

  ez-host status            what is running
  ez-host start <server>    start a server
  ez-host stop <server>     save and stop a server
  ez-host link              a link that signs you in once
  ez-host password          choose the password for signing in from a browser
`;

async function main([command = 'help', ...args]) {
  if (command === 'run') return run();
  if (command === 'link') {
    const { code } = await ask('link');
    console.log(`http://127.0.0.1:${port}/enter#${code}`);
    console.log('It works once, for two minutes, on this computer or through an SSH connection to it.');
    return undefined;
  }
  // The Windows app runs this over SSH. It keeps the connection (and its tunnel) open until the app goes away.
  if (command === 'connect') {
    const { code } = await ask('link');
    console.log(`EZHOST ${JSON.stringify({ version: 1, port, code })}`);
    process.stdin.resume();
    await new Promise((resolve) => process.stdin.on('end', resolve).on('close', resolve).on('error', resolve));
    return undefined;
  }
  if (command === 'status') {
    const { servers } = await ask('status');
    if (!servers.length) console.log('No servers yet. Make one in the app.');
    for (const s of servers) console.log(`${s.status.padEnd(11)} ${s.name} (${s.game})${s.status === 'running' ? `, ${s.players} online` : ''}`);
    return undefined;
  }
  if (command === 'start' || command === 'stop') {
    if (!args.length) throw new Error(`Which server? ez-host ${command} "My server"`);
    const { name } = await ask(command, [args.join(' ')]);
    console.log(command === 'start' ? `${name} is starting.` : `${name} is saved and stopped.`);
    return undefined;
  }
  if (command === 'password') {
    const first = await readHidden('New password (at least 10 characters): ');
    if (process.stdin.isTTY && (await readHidden('The same again: ')) !== first) throw new Error('Those were not the same. Nothing changed.');
    await ask('password', [first]);
    console.log('Done. Everyone who was signed in has to sign in again.');
    return undefined;
  }
  console.log(HELP);
  return undefined;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { listenAddresses };
