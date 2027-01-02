// How much memory this program and its servers may still use.
const fs = require('fs');
const os = require('os');
const path = require('path');

const MB = 1024 * 1024;
const read = (file) => fs.readFileSync(file, 'utf8').trim();

/** What the service's own limit leaves over, in MB. Infinity without a limit. */
function underLimit({ self = '/proc/self/cgroup', root = '/sys/fs/cgroup' } = {}) {
  try {
    const own = /^0::(.+)$/m.exec(read(self))[1];
    const dir = path.join(root, own);
    const limits = ['memory.high', 'memory.max'].map((f) => read(path.join(dir, f))).filter((v) => v !== 'max').map(Number);
    if (!limits.length) return Infinity;
    // Files kept in memory to speed up the disk are given back when needed, so only count what programs hold.
    const held = Number(/^anon (\d+)$/m.exec(read(path.join(dir, 'memory.stat')))[1]);
    return Math.max(0, Math.floor((Math.min(...limits) - held) / MB));
  } catch {
    return Infinity; // not Linux, or no limit to read
  }
}

/**
 * Free memory in MB: what the computer has left, or what we are allowed to use if that is less.
 * `spare` stays free for other programs. Our own limit already leaves room for those.
 */
const freeMemoryMb = (spare = 0) => Math.min(Math.floor(os.freemem() / MB) - spare, underLimit());

module.exports = { freeMemoryMb, underLimit };
