// Carbon loads plugins into the Rust server. Its program files live in the shared
// server folder; every server has its own plugins, settings and data:
//   <data>/games/rust-server/carbon/   Carbon itself
//   <server>/carbon/                   plugins, configs, data, lang, logs of this server
// Carbon updates itself on each start, so it stays in step with Rust.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');
const AdmZip = require('adm-zip');
const { download } = require('../../engine/http');

const RELEASE = 'https://github.com/CarbonCommunity/Carbon/releases/download/production_build';
const COMPANION = 'EZHost.cs';
const FOLDERS = { scriptdir: 'plugins', configdir: 'configs', datadir: 'data', langdir: 'lang', logdir: 'logs', extdir: 'extensions', modifierdir: 'modifiers' };

const windows = () => process.platform === 'win32';
const preloader = (installDir) => path.join(installDir, 'carbon', 'managed', 'Carbon.Preloader.dll');
const hook = (installDir) => path.join(installDir, windows() ? 'winhttp.dll' : 'libdoorstop.so');
const isInstalled = (installDir) => fs.existsSync(preloader(installDir)) && fs.existsSync(hook(installDir));

const home = (serverDir) => path.join(serverDir, 'carbon');
const folder = (serverDir, name) => path.join(home(serverDir), name);

async function unpack(archive, dest) {
  if (archive.endsWith('.zip')) {
    const zip = new AdmZip(archive);
    for (const entry of zip.getEntries()) {
      const target = path.resolve(dest, entry.entryName);
      if (target !== dest && !target.startsWith(dest + path.sep)) throw new Error('The plugin loader download is damaged');
    }
    zip.extractAllTo(dest, true);
    return;
  }
  await new Promise((resolve, reject) => execFile('tar', ['-xzf', archive, '-C', dest], (err) => (err ? reject(err) : resolve())));
}

/** Put Carbon in the shared server folder. `again` replaces the files that are there. */
async function ensureCarbon(installDir, { log = () => {}, progress = () => {}, again = false } = {}) {
  if (!again && isInstalled(installDir)) return false;
  log(again ? 'Downloading the plugin loader (Carbon) again...' : 'Downloading the plugin loader (Carbon, about 20 MB)...');
  const file = windows() ? 'Carbon.Windows.Release.zip' : 'Carbon.Linux.Release.tar.gz';
  const archive = path.join(installDir, file);
  try {
    await download(`${RELEASE}/${file}`, archive, { onProgress: (done, total) => total && progress('Plugin loader: downloading', Math.round((done / total) * 100), 100) });
    await unpack(archive, installDir);
  } finally {
    await fsp.rm(archive, { force: true });
  }
  if (!isInstalled(installDir)) throw new Error('The plugin loader was not installed completely. Your antivirus may have removed a file.');
  setUp(installDir);
  return true;
}

/** Carbon sends usage statistics to its makers unless told not to. */
function setUp(installDir) {
  const file = path.join(installDir, 'carbon', 'config.json');
  let config = {};
  try {
    config = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    // not made yet: Carbon fills in the rest on its first start
  }
  if (config.Analytics && config.Analytics.Enabled === false) return;
  config.Analytics = { ...config.Analytics, Enabled: false };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
}

/** Make this server's folders and bring the app's own plugin up to date. */
function prepare(serverDir, settings) {
  for (const name of Object.values(FOLDERS)) fs.mkdirSync(folder(serverDir, name), { recursive: true });
  const source = fs.readFileSync(path.join(__dirname, 'plugin', COMPANION), 'utf8');
  const target = path.join(folder(serverDir, 'plugins'), COMPANION);
  if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== source) fs.writeFileSync(target, source);
  writeCompanionSettings(serverDir, settings);
}

function writeCompanionSettings(serverDir, settings) {
  const file = path.join(folder(serverDir, 'configs'), 'EZHost.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(settings, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

/** Start options that point Carbon at this server's folders. */
function startArgs(installDir, serverDir) {
  const relative = (dir) => path.relative(installDir, dir).replace(/\\/g, '/');
  // carbonconfigdir and moduledir exist too, but Carbon fails to load with them.
  return Object.entries(FOLDERS).flatMap(([option, name]) => [`-carbon.${option}`, relative(folder(serverDir, name))]);
}

/** Environment for the server process. Without plugins, the loader's hook must stay out of the way. */
function startEnv(installDir, enabled) {
  if (windows()) return enabled ? {} : { DOORSTOP_DISABLE: 'TRUE' };
  if (!enabled) return {};
  // The same as carbon/tools/environment.sh
  const managed = path.join(installDir, 'carbon', 'managed');
  return {
    TERM: process.env.TERM || 'xterm',
    DOORSTOP_ENABLED: '1',
    DOORSTOP_TARGET_ASSEMBLY: path.join(managed, 'Carbon.Preloader.dll'),
    LD_PRELOAD: [path.join(installDir, 'libdoorstop.so'), process.env.LD_PRELOAD].filter(Boolean).join(':'),
  };
}

module.exports = { ensureCarbon, isInstalled, prepare, writeCompanionSettings, startArgs, startEnv, home, folder, setUp, COMPANION, FOLDERS };
