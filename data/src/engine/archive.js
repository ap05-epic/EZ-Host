// The tar program that can write .zip files: Windows 10 and newer have one built
// in, and on Linux it is called bsdtar. The usual Linux tar (GNU tar) would
// quietly write a file named .zip that is not a zip, so it is never used here.
const path = require('path');
const { execFile } = require('child_process');

// Called by full path on Windows: a GNU tar from Git or MSYS may come first on PATH.
const ZIP_TAR = process.platform === 'win32'
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  : 'bsdtar';

/** Run it. Archives are written straight to disk, so large worlds never have to fit in memory. */
function zipTar(args, what = 'Archive failed') {
  return new Promise((resolve, reject) => execFile(ZIP_TAR, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, _stdout, stderr) => {
    if (!err) resolve();
    else if (err.code === 'ENOENT') reject(new Error(`${what}: the program "bsdtar" is missing. Install it with: sudo apt install libarchive-tools`));
    else reject(new Error(`${what}: ${stderr || err.message}`));
  }));
}

/**
 * Unpack a .tar.gz into a folder that exists. Not with GNU tar when it can be
 * helped: the one in newer Ubuntu versions opens files in subfolders with a
 * system call (openat2) that the locked down Linux service is not given, and
 * stops with "Function not implemented".
 */
async function unpackTar(archive, dest) {
  const run = (program) => new Promise((resolve, reject) => execFile(program, ['-xzf', archive, '-C', dest], { windowsHide: true }, (err) => (err ? reject(err) : resolve())));
  try {
    await run(ZIP_TAR);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    await run('tar');
  }
}

module.exports = { zipTar, unpackTar };
