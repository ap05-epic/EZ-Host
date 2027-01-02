// Who may open the host's page. Three ways in:
//   - a one-time code from the `ez-host` command, which only people with a login
//     on this computer can run (this is what the Windows app uses, over SSH)
//   - the owner's password
//   - a co-host account made in the app, limited to what the owner ticked
// Sign-ins are remembered as hashes, so the file alone does not let anyone in.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { hashPassword, checkPassword } = require('../engine/cohost-auth');

const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_MS = 2 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;

const sha = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');
const secret = () => crypto.randomBytes(32).toString('base64url');

function writePrivate(file, data) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(temp, file);
}

class Access {
  constructor(dir, { now = Date.now } = {}) {
    this.file = path.join(dir, 'host-access.json');
    this.now = now;
    this.codes = new Map(); // hash -> expires
    this.failures = new Map(); // address -> { count, since }
    let saved = {};
    try {
      saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') throw new Error(`Cannot read ${this.file}: ${err.message}`);
    }
    this.owner = saved.owner || null;
    this.sessions = new Map(Object.entries(saved.sessions || {}));
  }

  save() {
    writePrivate(this.file, { owner: this.owner, sessions: Object.fromEntries(this.sessions) });
  }

  hasPassword() {
    return Boolean(this.owner);
  }

  /** Set the owner's password. Everyone who was signed in has to sign in again. */
  setPassword(password) {
    const text = String(password || '');
    if (text.length < 10 || text.length > 128) throw new Error('Use a password with 10 to 128 characters.');
    const { salt, hash } = hashPassword(text);
    this.owner = { salt, passwordHash: hash };
    this.sessions.clear();
    this.save();
  }

  /** A code that signs in once, within two minutes. */
  createCode() {
    for (const [hash, expires] of this.codes) if (expires < this.now()) this.codes.delete(hash);
    const code = secret();
    this.codes.set(sha(code), this.now() + CODE_MS);
    return code;
  }

  useCode(code) {
    const hash = sha(code);
    const expires = this.codes.get(hash);
    this.codes.delete(hash);
    return Boolean(expires && expires >= this.now());
  }

  checkOwner(password) {
    return Boolean(this.owner && String(password || '').length <= 128 && checkPassword(String(password || ''), this.owner));
  }

  /** Throws when this address has guessed wrong too often. */
  requireAllowed(address) {
    const f = this.failures.get(address);
    if (f && this.now() - f.since > WINDOW_MS) this.failures.delete(address);
    else if (f && f.count >= MAX_FAILURES) throw new Error('Too many wrong passwords. Wait 15 minutes and try again.');
  }

  noteFailure(address) {
    if (this.failures.size > 1000) this.failures.clear();
    const f = this.failures.get(address) || { count: 0, since: this.now() };
    f.count += 1;
    this.failures.set(address, f);
  }

  /** Start a sign-in. `cohost` is null for the owner, or a co-host's username. Returns the cookie's value. */
  signIn(cohost = null) {
    const token = secret();
    for (const [hash, s] of this.sessions) if (this.now() - s.seen > SESSION_MS) this.sessions.delete(hash);
    this.sessions.set(sha(token), { cohost, seen: this.now() });
    this.save();
    return token;
  }

  /** The sign-in behind a cookie, or null: { id, cohost }. */
  find(token) {
    if (!token) return null;
    const id = sha(token);
    const s = this.sessions.get(id);
    if (!s) return null;
    if (this.now() - s.seen > SESSION_MS) {
      this.sessions.delete(id);
      return null;
    }
    // Writing the file on every request would wear the disk for nothing; once an hour is enough.
    if (this.now() - s.seen > 60 * 60 * 1000) {
      s.seen = this.now();
      this.save();
    }
    return { id, cohost: s.cohost };
  }

  signOut(id) {
    if (this.sessions.delete(id)) this.save();
  }
}

/** Encrypts small secrets (authenticator keys) with a key file only this program can read. */
class Vault {
  constructor(dir) {
    const file = path.join(dir, 'host-key');
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' });
    this.key = fs.readFileSync(file);
    if (this.key.length !== 32) throw new Error(`${file} is damaged`);
  }

  encrypt(text) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }

  decrypt(text) {
    const raw = Buffer.from(text, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }
}

module.exports = { Access, Vault, SESSION_MS };
