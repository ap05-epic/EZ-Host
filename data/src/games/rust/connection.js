// Works out how friends reach a Rust server and keeps the router's port open
// while it runs. The result is what the "How friends join" card shows.
const net = require('./router');

const RENEW_MS = 30 * 60 * 1000;

const MESSAGES = {
  checking: 'Checking how friends can connect…',
  open: 'Your router is letting friends in.',
  manual: 'Your router did not open the port by itself. Open it once by hand, using the steps below.',
  conflict: 'Your router already sends this port to another device. Change the port in Settings, or remove the old entry in your router.',
  shared: 'Your internet provider shares one address between several homes, so nobody outside can connect to your home. Ask your provider for your own public IP address, or try a free virtual network such as ZeroTier.',
  router: 'There are two routers in a row between the server and the internet, so opening the port on one is not enough. Set the first box to "bridge mode", or open the port on both.',
  vpn: 'The computer that runs the server goes online through a VPN or proxy. Turn it off while you host: Steam turns friends away when the server\'s address does not match.',
  offline: 'The computer that runs the server does not seem to be online.',
};

/**
 * Compare what the router says with what the internet sees.
 * Returns the reason friends cannot connect, or null if nothing is in the way.
 */
function blockedBy({ publicIp, routerIp }) {
  if (!routerIp) return null;
  if (net.isShared(routerIp)) return 'shared';
  if (net.isPrivate(routerIp)) return 'router';
  if (publicIp && routerIp !== publicIp) return 'vpn';
  return null;
}

class RustConnection {
  /** `webPort` and `phonePort`: TCP ports of the invite page and the Rust+ phone app, which may fail to open without stopping the game. */
  constructor({ id, port, extraPorts = [], webPort = null, phonePort = null, auto = true, confirmedIp = null, onChange = () => {}, log = () => {}, net: network = net }) {
    Object.assign(this, { id, port, extraPorts, webPort, phonePort, auto, confirmedIp, onChange, log, net: network });
    this.router = null;
    this.opened = [];
    this.closed = false;
    this.state = { state: 'checking', port, message: MESSAGES.checking };
  }

  set(state, extra = {}) {
    const next = { ...this.state, ...extra, state, message: extra.message || MESSAGES[state], checkedAt: Date.now() };
    next.address = next.publicIp ? `${next.publicIp}:${this.port}` : null;
    const changed = JSON.stringify({ ...next, checkedAt: 0 }) !== JSON.stringify({ ...this.state, checkedAt: 0 });
    this.state = next;
    if (changed) this.onChange(next);
    return next;
  }

  /** Look again from the start. Also renews the router's entry, which expires by itself. */
  async check() {
    if (this.checking) return this.checking;
    this.checking = this.run().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  async run() {
    const own = await this.net.findOutgoingAddress();
    const lan = this.net.lanAddresses();
    const [publicIp, router, gateway] = await Promise.all([
      this.net.publicAddress(),
      this.net.findRouter(own ? { addresses: [own] } : {}).catch(() => null),
      this.net.gatewayAddress(),
    ]);
    if (this.closed) return this.state;
    this.router = router;
    const base = { publicIp, gateway, lanIp: (router && router.localAddress) || (lan[0] && lan[0].address) || null, routerName: router ? router.name : null, confirmed: Boolean(publicIp && this.confirmedIp === publicIp) };
    if (!publicIp && !router) return this.set('offline', base);
    // Some PCs sit on the internet directly, with no router to ask.
    if (publicIp && lan.some((a) => a.address === publicIp)) return this.set('open', { ...base, message: 'Your computer is directly on the internet, so friends can connect.' });

    if (router) {
      const routerIp = await router.externalAddress().catch(() => null);
      const reason = blockedBy({ publicIp, routerIp });
      if (reason) return this.set(reason, { ...base, publicIp: publicIp || routerIp });
      if (this.auto) {
        try {
          for (const port of [this.port, ...this.extraPorts]) {
            await router.open(port, 'EZ Host Rust');
            this.note(port, 'UDP');
          }
          const web = this.webPort ? await router.open(this.webPort, 'EZ Host invite page', 'TCP').then(() => this.note(this.webPort, 'TCP'), () => false) : false;
          if (this.phonePort) await router.open(this.phonePort, 'EZ Host Rust phone app', 'TCP').then(() => this.note(this.phonePort, 'TCP'), (err) => this.log(`Your router did not open port ${this.phonePort} for the phone app: ${err.message}`));
          // Stopped while the router was answering: do not leave the port open.
          if (this.closed) {
            await this.release();
            return this.state;
          }
          return this.set('open', { ...base, publicIp: publicIp || routerIp, automatic: true, web: web !== false });
        } catch (err) {
          this.log(`Your router did not open port ${this.port}: ${err.message}`);
          if (err.code === 718) return this.set('conflict', base);
        }
      }
    }
    if (base.confirmed) return this.set('open', { ...base, message: 'A friend has joined from outside your home before, so the port is open.' });
    return this.set('manual', this.auto ? base : { ...base, message: 'EZ Host leaves your router alone, so nothing is open to the internet. To let friends in from outside, open the port once by hand with the steps below.' });
  }

  note(port, protocol) {
    if (!this.opened.some((o) => o.port === port && o.protocol === protocol)) this.opened.push({ port, protocol });
    return true;
  }

  /** Someone from outside this network joined: proof that the port works. */
  confirm(ip) {
    if (!this.state.publicIp || this.net.isPrivate(ip)) return false;
    if (this.confirmedIp === this.state.publicIp && this.state.confirmed) return false;
    this.confirmedIp = this.state.publicIp;
    this.set('open', { confirmed: true, message: 'Friends are connecting from outside your home, so everything works.' });
    return true;
  }

  start() {
    this.timer = setInterval(() => this.check().catch(() => {}), RENEW_MS);
    if (this.timer.unref) this.timer.unref();
    return this.check();
  }

  async release() {
    for (const { port, protocol } of this.opened.splice(0)) if (this.router) await this.router.close(port, protocol).catch(() => {});
  }

  /** Someone opened the invite page from outside: proof that its port works. */
  confirmWeb(ip) {
    if (!this.net.isPrivate(ip) && !this.state.web) this.set(this.state.state, { web: true, message: this.state.message });
  }

  /** Close the port again when the server stops. */
  async stop() {
    this.closed = true;
    clearInterval(this.timer);
    await this.release();
  }
}

module.exports = { RustConnection, blockedBy, MESSAGES };
