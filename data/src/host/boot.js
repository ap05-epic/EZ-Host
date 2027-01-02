// After a restart of the computer (an update, a power cut), the servers that
// were running come back by themselves.
const fs = require('fs');
const path = require('path');

const FILE = 'was-running.json';

const fileOf = (manager) => path.join(manager.paths.root, FILE);

function remembered(manager) {
  try {
    const list = JSON.parse(fs.readFileSync(fileOf(manager), 'utf8'));
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Start what was running last time, one after another, and keep the list up to date from now on. */
async function startAutomatically(manager, log = () => {}, { tries = 3, pause = 30000 } = {}) {
  const before = remembered(manager).filter((id) => manager.list().some((s) => s.id === id));
  const wanted = new Set(before);
  const save = () => {
    try {
      fs.mkdirSync(manager.paths.root, { recursive: true });
      fs.writeFileSync(fileOf(manager), JSON.stringify([...wanted]));
    } catch (err) {
      log(`Could not remember which servers are running: ${err.message}`);
    }
  };
  manager.on('status', (id, status) => {
    // Stopping everything because the computer shuts down is not the same as somebody pressing Stop.
    if (manager.shuttingDown) return;
    if (status === 'running') wanted.add(id);
    else if (status === 'stopping') wanted.delete(id);
    else return;
    save();
  });
  manager.on('changed', () => {
    const known = new Set(manager.list().map((s) => s.id));
    for (const id of wanted) if (!known.has(id)) wanted.delete(id);
  });
  for (const id of before) {
    const { name } = manager.list().find((s) => s.id === id);
    log(`Starting "${name}" again, as it was running before`);
    try {
      // Right after a restart the computer can still be busy, so try more than once.
      let begun = false;
      for (let n = 1; !begun; n++) {
        try {
          await manager.start(id);
          begun = true;
        } catch (err) {
          if (/already running/.test(err.message)) break; // somebody pressed Start meanwhile
          if (n >= tries || manager.shuttingDown) throw err;
          log(`"${name}" did not start yet: ${err.message}`);
          await new Promise((resolve) => setTimeout(resolve, pause));
          if (!wanted.has(id)) break;
        }
      }
      if (!begun) continue;
      // One at a time: building several worlds at once would fight over the disk and memory.
      await new Promise((resolve) => {
        const done = (changed, status) => {
          if (changed !== id || !['running', 'stopped'].includes(status)) return;
          clearTimeout(timer);
          manager.off('status', done);
          resolve();
        };
        const timer = setTimeout(() => done(id, 'stopped'), 15 * 60 * 1000);
        timer.unref();
        manager.on('status', done);
      });
    } catch (err) {
      log(`"${name}" did not start: ${err.message}`);
      manager.notStarted.set(id, err.message);
      manager.emit('changed');
    }
  }
}

module.exports = { startAutomatically, remembered };
