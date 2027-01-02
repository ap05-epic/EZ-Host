// How the server computer is doing: shown at the bottom of the page, so nobody
// has to log in to see whether it is running hot or short of memory.
const fs = require('fs');
const os = require('os');
const { freeMemoryMb } = require('../engine/memory');

/** The processor's temperature in degrees Celsius, or null. */
function temperature(root = '/sys/class/hwmon') {
  try {
    for (const dir of fs.readdirSync(root)) {
      const name = fs.readFileSync(`${root}/${dir}/name`, 'utf8').trim();
      if (!['coretemp', 'k10temp', 'zenpower'].includes(name)) continue;
      const value = Number(fs.readFileSync(`${root}/${dir}/temp1_input`, 'utf8')) / 1000;
      if (value > 0 && value < 130) return Math.round(value);
    }
  } catch {
    // no sensor, or not allowed to read it
  }
  return null;
}

let last = null;

/** Processor use since the last time somebody asked, in percent of the whole chip. */
function processorPercent() {
  const sum = os.cpus().reduce((a, c) => {
    const busy = c.times.user + c.times.nice + c.times.sys + c.times.irq;
    return { busy: a.busy + busy, all: a.all + busy + c.times.idle };
  }, { busy: 0, all: 0 });
  const before = last;
  last = sum;
  if (!before || sum.all <= before.all) return Math.min(100, Math.round((os.loadavg()[0] / os.cpus().length) * 100));
  return Math.round(((sum.busy - before.busy) / (sum.all - before.all)) * 100);
}

function hostInfo({ name, manager }) {
  let disk = null;
  try {
    const s = fs.statfsSync(manager.paths.root);
    disk = Math.floor((s.bavail * s.bsize) / 1024 ** 3);
  } catch {
    // the folder is made on the first start
  }
  return {
    name,
    totalMb: Math.floor(os.totalmem() / 1024 / 1024),
    availableMb: freeMemoryMb(),
    processor: processorPercent(),
    temperature: temperature(),
    diskFreeGb: disk,
    upSeconds: Math.floor(process.uptime()),
  };
}

module.exports = { hostInfo, temperature };
