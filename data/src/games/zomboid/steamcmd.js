// SteamCMD: Valve's command-line Steam client, used to install and update
// dedicated servers (Project Zomboid is app 380870, Rust is 258550) with an
// anonymous login.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn, execFile } = require('child_process');
const AdmZip = require('adm-zip');
const { download } = require('../../engine/http');
const { unpackTar } = require('../../engine/archive');

const STEAMCMD_URL = 'https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip';
const STEAMCMD_LINUX_URL = 'https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz';

/** Check that steamcmd.exe is signed by Valve before running it (Windows only). */
function verifyValveSignature(exe) {
  if (process.platform !== 'win32') return Promise.resolve();
  const script = `$s = Get-AuthenticodeSignature -LiteralPath '${exe.replace(/'/g, "''")}'; "$($s.Status)|$($s.SignerCertificate.Subject)"`;
  return new Promise((resolve, reject) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }, (err, out) => {
      if (err) return reject(err);
      const [status, subject = ''] = out.trim().split('|');
      if (status === 'Valid' && /CN=Valve\b/.test(subject)) resolve();
      else reject(new Error(`SteamCMD failed its signature check (${status})`));
    })
  );
}

/** SteamCMD for Linux. It is a 32-bit program, so it needs two small system packages. */
async function ensureSteamCmdLinux(dir, log) {
  const script = path.join(dir, 'steamcmd.sh');
  if (!fs.existsSync('/lib/ld-linux.so.2')) throw new Error('SteamCMD is a 32-bit program, and this system has no 32-bit libraries. Run the EZ Host installer again (sudo ./install.sh), which adds them. On Ubuntu and Debian this also works: sudo apt install lib32gcc-s1 lib32stdc++6');
  // Both, so that a download that was only half unpacked is done again.
  if (fs.existsSync(script) && fs.existsSync(path.join(dir, 'linux32', 'steamcmd'))) return script;
  await fsp.mkdir(dir, { recursive: true });
  log('Downloading SteamCMD (Valve\'s tool for installing game servers)...');
  const archive = path.join(dir, 'steamcmd_linux.tar.gz');
  await download(STEAMCMD_LINUX_URL, archive);
  await unpackTar(archive, dir);
  await fsp.rm(archive, { force: true });
  return script;
}

/** Download SteamCMD into `dir` the first time. Returns the path to the program. */
async function ensureSteamCmd(dir, log = () => {}) {
  if (process.platform === 'linux') return ensureSteamCmdLinux(dir, log);
  if (process.platform !== 'win32') throw new Error('Steam game servers run on Windows and Linux only');
  const exe = path.join(dir, 'steamcmd.exe');
  if (fs.existsSync(exe)) return exe;
  await fsp.mkdir(dir, { recursive: true });
  log('Downloading SteamCMD (Valve\'s tool for installing game servers)...');
  const zipFile = path.join(dir, 'steamcmd.zip');
  await download(STEAMCMD_URL, zipFile);
  new AdmZip(zipFile).extractAllTo(dir, true);
  await fsp.rm(zipFile, { force: true });
  try {
    await verifyValveSignature(exe);
  } catch (err) {
    await fsp.rm(exe, { force: true });
    throw err;
  }
  return exe;
}

// What SteamCMD is doing, in plain words.
const STAGES = [[/^download/i, 'Downloading'], [/^verif/i, 'Checking the files'], [/^(preallocat|reconfigur)/i, 'Getting ready'], [/^(stag|commit)/i, 'Putting the files in place']];

/** One of SteamCMD's progress lines as { label, done, total } in bytes, or null for any other line. */
function readProgress(line) {
  const m = /Update state \(0x[0-9a-f]+\) (\w[\w ]*?), progress: [\d.]+ \((\d+) \/ (\d+)\)/i.exec(line);
  if (!m) return null;
  const [, label] = STAGES.find(([pattern]) => pattern.test(m[1])) || [null, m[1].replace(/^\w/, (c) => c.toUpperCase())];
  return { label, done: Number(m[2]), total: Number(m[3]) };
}

/**
 * Install or update a Steam app with SteamCMD. `onProgress({ label, done, total })`
 * follows SteamCMD's own progress lines.
 */
function appUpdate(steamcmd, installDir, appId, { onProgress = () => {}, log = () => {}, validate = false } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['+force_install_dir', installDir, '+login', 'anonymous', '+app_update', String(appId)];
    if (validate) args.push('validate');
    args.push('+quit');
    const child = spawn(steamcmd, args, { cwd: path.dirname(steamcmd), windowsHide: true });
    let success = false;
    let lastError = null;
    let buffer = '';
    const onData = (data) => {
      buffer += data.toString();
      const lines = buffer.split(/\r?\n|\r/);
      buffer = lines.pop();
      for (const raw of lines) {
        // SteamCMD colours its text on some systems; those codes mean nothing in the app's console.
        const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trim();
        if (!line) continue;
        const progress = readProgress(line);
        if (progress) {
          onProgress(progress);
          continue;
        }
        if (/Success! App '\d+' (fully installed|already up to date)/i.test(line)) success = true;
        if (/^ERROR!|Error! App/i.test(line)) lastError = line;
        if (/Steam Console Client|Loading Steam API|Connecting anonymously|Waiting for|Logged in|Success|ERROR|Update state/i.test(line)) log(line);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', reject);
    child.on('exit', (code) => {
      // SteamCMD exits with 7 after updating itself on the first run; that is fine if the app installed.
      if (success) resolve();
      else reject(new Error(lastError || `SteamCMD stopped with code ${code}`));
    });
  });
}

module.exports = { ensureSteamCmd, appUpdate, readProgress };
