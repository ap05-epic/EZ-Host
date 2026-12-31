// Web RCON client for Rust (JSON over WebSocket), with the same command() and
// close() as the Source RCON client in engine/rcon.js, so the manager can use either.
// Messages look like { Identifier, Message, Name }; replies echo the Identifier.

const NAME = 'EZHost';
// Any cheap command that always answers. See command().
const MARKER = 'server.port';

class WebRcon {
  constructor({ host = '127.0.0.1', port, password }) {
    this.url = `ws://${host}:${port}/${encodeURIComponent(password)}`;
    this.socket = null;
    this.ready = null;
    this.nextId = 1000;
    this.pending = new Map();
    this.queue = Promise.resolve();
  }

  connect() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url);
      let open = false;
      socket.onopen = () => {
        open = true;
        this.socket = socket;
        resolve();
      };
      socket.onmessage = (event) => this.onMessage(event.data);
      const closed = () => {
        if (this.socket === socket || !this.socket) {
          this.socket = null;
          this.ready = null;
        }
        // Worded like Node's own error so the manager's "not up yet, try again" check matches.
        if (!open) reject(new Error('ECONNREFUSED: the server is not accepting commands yet'));
        for (const waiter of this.pending.values()) waiter.reject(new Error('RCON connection closed'));
        this.pending.clear();
      };
      socket.onerror = closed;
      socket.onclose = closed;
    });
    return this.ready;
  }

  onMessage(data) {
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    const waiter = this.pending.get(message.Identifier);
    if (!waiter) return; // console and chat lines the server pushes; the log already has them
    waiter.onReply(String(message.Message ?? ''));
  }

  send(cmd) {
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ Identifier: id, Message: cmd, Name: NAME }));
    return id;
  }

  /**
   * One command can answer with several messages, and an unknown command with none.
   * A second, harmless command goes right behind it: once that one answers, the
   * first is finished and whatever arrived for it is the whole reply.
   */
  exchange(cmd, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!this.socket) return reject(new Error('RCON is not connected'));
      const parts = [];
      let id;
      let marker;
      const finish = (fn) => (value) => {
        clearTimeout(timer);
        this.pending.delete(id);
        this.pending.delete(marker);
        fn(value);
      };
      const timer = setTimeout(() => finish(reject)(new Error('RCON command timed out')), timeoutMs);
      try {
        id = this.send(cmd);
        this.pending.set(id, { onReply: (text) => parts.push(text), reject: finish(reject) });
        marker = this.send(MARKER);
        this.pending.set(marker, { onReply: () => finish(resolve)(parts.join('\n').trim()), reject: finish(reject) });
      } catch (err) {
        finish(reject)(err);
      }
    });
  }

  /** Run a command and return its output text. Commands run one at a time. */
  command(cmd, { timeoutMs = 15000 } = {}) {
    const run = async () => {
      await this.connect();
      return this.exchange(cmd, timeoutMs);
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  close() {
    const socket = this.socket;
    this.socket = null;
    this.ready = null;
    if (socket) socket.close();
  }
}

module.exports = { WebRcon };
