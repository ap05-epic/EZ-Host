// Runs one Rust dedicated server and exposes its console. Same events and
// methods as the Minecraft ServerProcess, so the app treats every game alike.
// Rust writes its console to a log file (read here as it grows) and takes
// commands over web RCON, not over stdin.
const fs = require('fs');
const net = require('net');
const path = require('path');
const dgram = require('dgram');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { StringDecoder } = require('string_decoder');
const { WebRcon } = require('./web-rcon');

const MAX_HISTORY = 2000;
const POLL_MS = 250;

// Startup stages from the Rust server log.
const STAGES = [
  { re: /^Loading maps\/|^\[Bootstrap\]/, at: 5, label: 'Loading the game files' },
  { re: /^\[Bootstrap\] Loading Items/, at: 15, label: 'Loading the game files' },
  { re: /^Asset Warmup/, at: 20, label: 'Loading the game files' },
  { re: /^Generating procedural map/, at: 30, label: 'Building the map (only the first time; bigger maps take longer)' },
  { re: /^Loading (?:world|map)|\.map\b.*load/i, at: 40, label: 'Loading the map' },
  { re: /Spawning World/, at: 60, label: 'Placing the world' },
  { re: /Processing World/, at: 70, label: 'Placing the world' },
  { re: /^Spawning \d+ entities|\.sav\b/, at: 80, label: 'Filling the world' },
  { re: /^SteamServer Initialized/, at: 95, label: 'Opening to players' },
];

// Harmless engine messages that would bury the useful ones.
const NOISE = [/^Shader '.*fallback shader/, /^\s*$/, /^\[CrashSessionMarker\]/, /^HDR Render Texture/, /^Input System /, /^Shutdown handler/];

// 203.0.113.5:61012/76561198000000001/Name joined [windows/76561198000000001]
const JOINED = /^(\S+?):\d+\/(\d{17})\/(.*) joined \[(\w+)\/(\d+)\]$/;
const LEFT = /^(\S+?):\d+\/(\d{17})\/(.*) disconnecting: (.*)$/;
const REJECTED = /^(\S+?):\d+\/(\d{17})\/(.*) Rejecting connection - (.*)$/;
// The app's own plugin reports who it let in or turned away. Chat lines start with [CHAT], so they never match.
// What Rust says when its phone app service cannot be used. It then switches that off by itself.
const PHONE_PROBLEM = /Rust\+ companion server connectivity test failed|Failed to setup companion server registration|Failed to determine public IP address for Rust\+|Companion server failed to start|Failed to check connectivity to the companion server/;
const COMPANION = /^\[EZ Host\] EZHOST (\{.*\})$/;
// Steam checks players again after they join; a failed check lands here.
const AUTH_LOST = /^Kicking (\S+?):\d+\/(\d{17})\/(.*) \(Steam Status "(\w+)"\)/;

// Linux and Windows wording for the same thing.
const PORT_TAKEN = /^SocketException: .*(already in use|Only one usage of each socket address)/i;
const portMessage = (port) => `Another program is already using this server's port (${port}). Close it, or change the port in Settings.`;

/** The first of the server's three ports that something else holds, or null. */
async function busyPort(port) {
  const free = (socket, open) => new Promise((resolve) => {
    socket.once('error', () => resolve(false));
    open(() => socket.close(() => resolve(true)));
  });
  for (const p of [port, port + 1]) {
    const socket = dgram.createSocket('udp4');
    if (!(await free(socket, (done) => socket.bind({ port: p, exclusive: true }, done)))) return p;
  }
  const control = net.createServer();
  return (await free(control, (done) => control.listen({ port: port + 2, host: '127.0.0.1', exclusive: true }, done))) ? null : port + 2;
}

class RustProcess extends EventEmitter {
  constructor({ exe, installDir, args, logFile, port, rcon, env = {}, lastStartMs = 0, newWorld = false }) {
    super();
    this.exe = exe;
    this.installDir = installDir;
    this.args = args;
    this.logFile = logFile;
    this.port = port;
    this.extraEnv = env;
    this.secret = rcon.password;
    this.rcon = new WebRcon(rcon);
    this.lastStartMs = lastStartMs;
    this.newWorld = newWorld;
    this.child = null;
    this.status = 'stopped';
    this.history = [];
    this.players = new Set(); // display names, for the shared parts of the app
    this.roster = new Map(); // steamId -> details of everyone online
    this.failure = null;
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.emit('status', status);
  }

  pushLine(raw, stream) {
    // Rust repeats its start options in the log, including the control password.
    const text = this.secret ? raw.split(this.secret).join('********') : raw;
    this.history.push({ text, stream, time: Date.now() });
    if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
    this.emit('line', text, stream);
  }

  progressState() {
    const elapsed = Date.now() - this.startedAt;
    // Building a map takes far longer than loading one, so an old start time only helps the same kind of start.
    const byTime = this.lastStartMs && !this.newWorld ? Math.min(95, (elapsed / this.lastStartMs) * 100) : 0;
    return {
      percent: Math.round(Math.min(99, Math.max(this.stagePercent, Math.min(byTime, this.stagePercent + 25)))),
      stage: this.stageLabel,
      stalled: Date.now() - this.lastLineAt > 5 * 60 * 1000,
      failure: this.failure,
    };
  }

  emitProgress() {
    if (this.status === 'starting') this.emit('progress', this.progressState());
  }

  fail(kind, summary) {
    if (!this.failure) this.failure = { kind, summary, mods: [] };
  }

  track(line) {
    this.lastLineAt = Date.now();
    if (this.status === 'starting') {
      for (const s of STAGES) {
        if (s.at > this.stagePercent && s.re.test(line)) {
          this.stagePercent = s.at;
          this.stageLabel = s.label;
        }
      }
      if (/^Couldn't Start Server/.test(line) || PORT_TAKEN.test(line)) {
        this.fail('port', portMessage(this.port));
        // Rust does not quit in this state: it runs without a network, or hangs. So end it here.
        this.child.kill();
      } else if (/^Server startup complete/.test(line) && !this.failure) {
        clearInterval(this.progressTimer);
        this.startupMs = Date.now() - this.startedAt;
        this.setStatus('running');
      }
    }
    if (/out of memory|Could not allocate memory/i.test(line)) {
      this.fail('memory', 'This PC ran out of memory for the server. Close other programs, or use a smaller map.');
    }
    // "restart" typed in the console or by an admin in the game counts down, then quits.
    if (/^Restarting in \d+ seconds/.test(line)) this.restartRequested = true;
    if (/Server Shutting Down \(quit\)/.test(line)) this.cleanQuit = true;
    if (PHONE_PROBLEM.test(line)) {
      this.phoneProblem = true;
      this.emit('phone');
    }

    const companion = line.match(COMPANION);
    if (companion) {
      try {
        this.emit('companion', JSON.parse(companion[1]));
      } catch {
        // cut off line
      }
      return;
    }
    const joined = line.match(JOINED);
    if (joined) {
      const player = { steamId: joined[2], name: joined[3], ip: joined[1] };
      this.roster.set(player.steamId, { ...this.roster.get(player.steamId), ...player });
      this.updatePlayers();
      this.emit('joined', player);
      return;
    }
    const left = line.match(LEFT);
    if (left) {
      if (this.roster.delete(left[2])) this.updatePlayers();
      return;
    }
    const rejected = line.match(REJECTED);
    if (rejected) {
      this.emit('rejected', { ip: rejected[1], steamId: rejected[2], name: rejected[3], reason: rejected[4] });
      return;
    }
    const lost = line.match(AUTH_LOST);
    if (lost) this.emit('rejected', { ip: lost[1], steamId: lost[2], name: lost[3], reason: `Steam ${lost[4]}` });
  }

  /** Replace the list of online players with what the server itself reports. */
  setRoster(list) {
    this.roster = new Map(list.map((p) => [p.steamId, { ...this.roster.get(p.steamId), ...p }]));
    this.updatePlayers();
  }

  updatePlayers() {
    const names = new Set();
    for (const p of this.roster.values()) {
      const name = p.name || p.steamId;
      names.add(names.has(name) ? `${name} (${p.steamId.slice(-4)})` : name);
    }
    if (names.size === this.players.size && [...names].every((n) => this.players.has(n))) return;
    this.players = names;
    this.emit('players', [...names]);
  }

  // ---------- log file ----------

  openLog() {
    fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
    // Keep one older log. A leftover log must not be read as this run's output.
    const previous = this.logFile.replace(/\.log$/, '.previous.log');
    fs.rmSync(previous, { force: true });
    if (fs.existsSync(this.logFile)) fs.renameSync(this.logFile, previous);
    this.logOffset = 0;
    this.logRest = '';
    this.logDecoder = new StringDecoder('utf8');
    this.logTimer = setInterval(() => this.readLog(), POLL_MS);
  }

  readLog(last = false) {
    let fd;
    try {
      fd = fs.openSync(this.logFile, 'r');
      const buffer = Buffer.alloc(64 * 1024);
      for (;;) {
        const read = fs.readSync(fd, buffer, 0, buffer.length, this.logOffset);
        if (!read) break;
        this.logOffset += read;
        this.logRest += this.logDecoder.write(buffer.subarray(0, read));
        const lines = this.logRest.split(/\r?\n/);
        this.logRest = lines.pop();
        for (const line of lines) this.readLine(line);
      }
    } catch {
      // the server has not created its log yet
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
    if (last && this.logRest) {
      this.readLine(this.logRest);
      this.logRest = '';
    }
  }

  readLine(line) {
    if (NOISE.some((re) => re.test(line))) return;
    this.pushLine(line, 'stdout');
    this.track(line);
  }

  // ---------- running ----------

  start() {
    if (this.child) throw new Error('Server is already running');
    this.pushLine(`> ${path.basename(this.exe)} ${this.args.join(' ')}`, 'system');
    this.crashed = false;
    this.failure = null;
    this.cleanQuit = false;
    this.restartRequested = false;
    this.phoneProblem = false;
    this.startedAt = Date.now();
    this.lastLineAt = Date.now();
    this.stagePercent = 1;
    this.stageLabel = 'Starting the Rust server';
    this.setStatus('starting');
    this.openLog();
    this.progressTimer = setInterval(() => this.emitProgress(), 2000);

    const env = { ...process.env, ...this.extraEnv };
    if (process.platform === 'linux') {
      const plugins = path.join(this.installDir, 'RustDedicated_Data', 'Plugins');
      env.LD_LIBRARY_PATH = [plugins, path.join(plugins, 'x86_64'), env.LD_LIBRARY_PATH].filter(Boolean).join(':');
    }
    // Rust finds its files relative to the folder it runs in.
    const child = spawn(this.exe, this.args, { cwd: this.installDir, windowsHide: true, stdio: 'ignore', env });
    this.child = child;
    let finalized = false;
    const finish = (code) => {
      if (finalized) return;
      finalized = true;
      clearTimeout(this.stopTimer);
      clearInterval(this.progressTimer);
      clearInterval(this.logTimer);
      this.readLog(true);
      this.rcon.close();
      this.child = null;
      if (this.roster.size) {
        this.roster.clear();
        this.updatePlayers();
      }
      // Rust ends itself hard after saving, so the exit code says nothing about a clean stop.
      const wanted = this.status === 'stopping' || (this.cleanQuit && !this.failure);
      this.crashed = !wanted;
      if (this.crashed && this.status === 'starting') {
        this.fail('crash', 'The server stopped while starting. The Console tab shows why.');
      }
      this.pushLine(wanted ? 'Server stopped' : `Server process exited with code ${code}`, 'system');
      this.setStatus('stopped');
      this.emit('exit', code);
    };
    child.on('error', (err) => {
      this.pushLine(`Could not start the Rust server: ${err.message}`, 'system');
      if (child.pid == null) finish(null);
    });
    child.on('exit', finish);
  }

  /** Run a console command and show its answer in the console. */
  send(command) {
    if (!this.child) throw new Error('Server is not running');
    this.pushLine(`> ${command}`, 'input');
    const asked = this.history[this.history.length - 1];
    if (this.status !== 'running') {
      this.pushLine('The server takes commands once it has finished starting.', 'system');
      return;
    }
    this.rcon.command(command).then(
      (reply) => {
        // Some of the answer is in the log as well; show each line once.
        setTimeout(() => {
          // Only what came after the question: asking twice gives the same answer twice.
          const shown = new Set(this.history.slice(this.history.lastIndexOf(asked) + 1).map((l) => l.text));
          for (const line of reply.split(/\r?\n/)) if (line.trim() && !shown.has(line)) this.pushLine(line, 'stdout');
        }, POLL_MS * 2);
      },
      (err) => {
        if (this.child && this.status === 'running') this.pushLine(`No answer: ${err.message}`, 'system');
      }
    );
  }

  /** "quit" saves the world and exits; kill it if it takes too long. */
  stop(timeoutMs = 90000) {
    if (!this.child) return Promise.resolve();
    return new Promise((resolve) => {
      this.once('exit', () => resolve());
      if (this.status === 'stopping') return;
      const wasStarting = this.status === 'starting';
      this.setStatus('stopping');
      // Until it has started there is nothing to save, and it does not listen to commands.
      if (wasStarting) {
        this.child.kill();
        return;
      }
      this.rcon.command('quit').catch(() => {});
      this.stopTimer = setTimeout(() => {
        if (this.child) {
          this.pushLine('Server did not stop in time, killing it', 'system');
          this.child.kill('SIGKILL');
        }
      }, timeoutMs);
    });
  }

  kill() {
    if (this.child) this.child.kill();
  }
}

module.exports = { RustProcess, busyPort, portMessage, JOINED, LEFT, REJECTED, COMPANION, PHONE_PROBLEM };
