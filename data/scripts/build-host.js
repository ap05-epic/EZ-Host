// Builds the Linux host: one file with the program, its own Node.js and the
// installer. Usage: npm run dist:host   (result in dist/)
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { download } = require('../src/engine/http');

const ROOT = path.join(__dirname, '..');
const { version, dependencies } = require('../package.json');

// The official Node.js build, and the checksum nodejs.org publishes for it.
const NODE = { version: 'v26.15.1', sha256: '382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae' };
// Only the Windows app needs these. preload.js stays: the host reads the list of requests from it.
const NOT_NEEDED = new Set(['src/main/main.js', 'src/main/remote.js', 'src/renderer/remote.js', 'src/engine/sftp-host.js']);
const NOT_NEEDED_PACKAGES = new Set(['ssh2']); // file access over SFTP; a server with SSH already has that

const run = (command, args, options = {}) => execFileSync(command, args, { stdio: ['ignore', 'ignore', 'inherit'], ...options });

async function nodeBinary(cache) {
  const name = `node-${NODE.version}-linux-x64`;
  const archive = path.join(cache, `${name}.tar.xz`);
  const sum = () => crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
  if (!fs.existsSync(archive) || sum() !== NODE.sha256) {
    console.log(`Downloading Node.js ${NODE.version}`);
    await download(`https://nodejs.org/dist/${NODE.version}/${name}.tar.xz`, archive, { hashes: { sha256: NODE.sha256 } });
  }
  run('tar', ['-xJf', archive, '-C', cache, `${name}/bin/node`, `${name}/LICENSE`]);
  return path.join(cache, name);
}

async function main() {
  const dist = path.join(ROOT, 'dist');
  const name = `ez-host-linux-x64-${version}`;
  const out = path.join(dist, name);
  const cache = path.join(dist, '.cache');
  await fsp.rm(out, { recursive: true, force: true });
  await fsp.mkdir(path.join(out, 'app'), { recursive: true });
  await fsp.mkdir(path.join(out, 'LICENSES'), { recursive: true });
  await fsp.mkdir(cache, { recursive: true });

  await fsp.cp(path.join(ROOT, 'src'), path.join(out, 'app', 'src'), {
    recursive: true,
    filter: (file) => !NOT_NEEDED.has(path.relative(ROOT, file).split(path.sep).join('/')),
  });
  const wanted = Object.fromEntries(Object.entries(dependencies).filter(([dep]) => !NOT_NEEDED_PACKAGES.has(dep)));
  await fsp.writeFile(path.join(out, 'app', 'package.json'), JSON.stringify({ name: 'ez-host', version, private: true, license: 'MIT', dependencies: wanted }, null, 2));
  for (const dep of Object.keys(wanted)) await fsp.cp(path.join(ROOT, 'node_modules', dep), path.join(out, 'app', 'node_modules', dep), { recursive: true });

  const node = await nodeBinary(cache);
  await fsp.copyFile(path.join(node, 'bin', 'node'), path.join(out, 'node'));
  await fsp.copyFile(path.join(node, 'LICENSE'), path.join(out, 'LICENSES', 'nodejs.txt'));
  for (const file of fs.readdirSync(path.join(ROOT, 'host'))) await fsp.copyFile(path.join(ROOT, 'host', file), path.join(out, file));
  for (const file of ['node', 'ez-host', 'install.sh', 'uninstall.sh']) await fsp.chmod(path.join(out, file), 0o755);

  const archive = `${name}.tar.gz`;
  run('tar', ['-czf', archive, name], { cwd: dist });
  await fsp.rm(out, { recursive: true, force: true });
  const file = path.join(dist, archive);
  console.log(`${file}  ${(fs.statSync(file).size / 1048576).toFixed(0)} MB`);
  console.log(`sha256 ${crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
