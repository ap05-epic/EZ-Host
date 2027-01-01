// Windows Firewall: a Rust server takes connections straight from the internet,
// so Windows has to let RustDedicated.exe receive them.
const { execFile } = require('child_process');

const RULE = 'EZ Host Rust server';
const PHONE_RULE = 'EZ Host Rust phone app';
const PAGE_RULE = 'EZ Host invite page';

function powershell(script, timeout) {
  return new Promise((resolve, reject) => execFile(
    'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout },
    (err, stdout) => (err ? reject(err) : resolve(String(stdout)))
  ));
}

const literal = (text) => `'${String(text).replace(/'/g, "''")}'`;

/** 'allowed', 'blocked', 'missing' (no rule yet), or 'unknown'. */
async function firewallStatus(exe) {
  if (process.platform !== 'win32') return 'unknown';
  try {
    const out = await powershell(
      `Get-NetFirewallApplicationFilter -Program ${literal(exe)} -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Direction -eq 'Inbound' -and $_.Enabled -eq 'True' } | ForEach-Object { "$($_.Action)" }; 'done'`,
      15000
    );
    if (!/done/.test(out)) return 'unknown';
    // A block rule beats an allow rule in Windows, so look for it first.
    if (/Block/.test(out)) return 'blocked';
    return /Allow/.test(out) ? 'allowed' : 'missing';
  } catch {
    return 'unknown';
  }
}

/** Add the rules: for the game, for its Rust+ phone app, and for the invite page this app shows. Windows asks the host for permission first. */
async function allowThroughFirewall(exe, app = process.execPath) {
  if (process.platform !== 'win32') throw new Error('This is only needed on Windows');
  if (/["%&^|<>]/.test(exe + app)) throw new Error('The app folder has a character Windows cannot use in a firewall rule. Allow RustDedicated.exe in Windows Security yourself.');
  // Saying no to Windows' own question leaves block rules behind; clear those for this program only.
  const page = `netsh advfirewall firewall delete rule name="${PAGE_RULE}" & netsh advfirewall firewall add rule name="${PAGE_RULE}" dir=in action=allow program="${app}" protocol=TCP profile=any enable=yes`;
  const command = `netsh advfirewall firewall delete rule name=all dir=in program="${exe}" & netsh advfirewall firewall add rule name="${RULE}" dir=in action=allow program="${exe}" protocol=UDP profile=any enable=yes & netsh advfirewall firewall add rule name="${PHONE_RULE}" dir=in action=allow program="${exe}" protocol=TCP profile=any enable=yes`;
  try {
    await powershell(`Start-Process -FilePath cmd.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList ${literal(`/c ${command} & ${page}`)}`, 120000);
  } catch {
    throw new Error('Windows did not change the firewall. Press Yes when Windows asks for permission.');
  }
  return firewallStatus(exe);
}

module.exports = { firewallStatus, allowThroughFirewall };
