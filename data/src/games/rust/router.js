// Opens a port on the home router with UPnP, and works out whether friends can
// reach this PC. Rust needs this because players must connect straight to the
// server: Steam ties each player's ticket to the address they connect to, so a
// relay such as playit.gg makes Steam turn everyone except the host away.
//
// UPnP in short: shout on the local network (SSDP), the router answers with the
// address of an XML description, and that names a page that takes SOAP requests.
const dgram = require('dgram');
const os = require('os');
const { execFile } = require('child_process');

const SSDP = { address: '239.255.255.250', port: 1900 };
const SEARCH = [
  'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
  'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
  'urn:schemas-upnp-org:service:WANPPPConnection:1',
];
const VIRTUAL = /vEthernet|WSL|VirtualBox|VMware|Hyper-V|Loopback|Tailscale|ZeroTier|docker|br-|veth/i;
const LEASE_SECONDS = 2 * 60 * 60;
const TIMEOUT_MS = 5000;

const octets = (ip) => String(ip || '').split('.').map(Number);
const isIPv4 = (ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip || '') && octets(ip).every((n) => n <= 255);

/** Home and office network addresses, which only work inside that network. */
function isPrivate(ip) {
  const [a, b] = octets(ip);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

/** 100.64.0.0/10: the address an internet provider hands out when customers share one public address. */
function isShared(ip) {
  const [a, b] = octets(ip);
  return a === 100 && b >= 64 && b <= 127;
}

/** This PC's addresses on real network adapters: [{ adapter, address }]. */
function lanAddresses() {
  const out = [];
  for (const [adapter, addresses] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL.test(adapter)) continue;
    for (const a of addresses || []) if (a.family === 'IPv4' && !a.internal) out.push({ adapter, address: a.address });
  }
  return out;
}

const tag = (xml, name) => {
  const m = String(xml).match(new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i'));
  return m ? m[1].trim().replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&') : null;
};
const escapeXml = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);

/** Ask the network for routers. Resolves to [{ location, localAddress }]. */
function search({ addresses = lanAddresses().map((a) => a.address), target = SSDP, waitMs = 2500 } = {}) {
  return new Promise((resolve) => {
    const found = new Map();
    const sockets = [];
    const timers = [];
    const finish = () => {
      timers.forEach(clearTimeout);
      for (const s of sockets) {
        try {
          s.close();
        } catch {
          // already closed
        }
      }
      resolve([...found.values()]);
    };
    if (!addresses.length) return resolve([]);
    for (const localAddress of addresses) {
      const socket = dgram.createSocket('udp4');
      sockets.push(socket);
      socket.on('error', () => {});
      socket.on('message', (data, from) => {
        const location = (data.toString().match(/^location:\s*(\S+)/im) || [])[1];
        if (!location || found.has(location)) return;
        let host;
        try {
          host = new URL(location).hostname;
        } catch {
          return;
        }
        // A device may only describe itself; never let an answer point the app at another machine.
        if (host !== from.address) return;
        found.set(location, { location, localAddress });
      });
      socket.bind(0, localAddress, () => {
        const ask = () => {
          for (const st of SEARCH) {
            const text = `M-SEARCH * HTTP/1.1\r\nHOST: ${SSDP.address}:${SSDP.port}\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`;
            socket.send(text, target.port, target.address, () => {});
          }
        };
        try {
          socket.setMulticastInterface(localAddress);
        } catch {
          // the plain send still works on most systems
        }
        ask();
        timers.push(setTimeout(ask, 700)); // the first shout is often lost
      });
    }
    setTimeout(finish, waitMs);
  });
}

class Router {
  constructor({ controlUrl, serviceType, localAddress, name }) {
    Object.assign(this, { controlUrl, serviceType, localAddress, name });
  }

  /** Read a router's description and find the page that manages ports. Null if it has none. */
  static async describe({ location, localAddress }) {
    const res = await fetch(location, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const xml = await res.text();
    const base = tag(xml, 'URLBase') || location;
    const services = [...xml.matchAll(/<service>([\s\S]*?)<\/service>/gi)].map((m) => ({ type: tag(m[1], 'serviceType') || '', control: tag(m[1], 'controlURL') }));
    const service = services.find((s) => /:WANIPConnection:/.test(s.type)) || services.find((s) => /:WANPPPConnection:/.test(s.type));
    if (!service || !service.control) return null;
    const controlUrl = new URL(service.control, base);
    if (controlUrl.hostname !== new URL(location).hostname) return null;
    return new Router({ controlUrl: controlUrl.href, serviceType: service.type, localAddress, name: tag(xml, 'friendlyName') || tag(xml, 'modelName') || 'your router' });
  }

  async call(action, args = {}) {
    const fields = Object.entries(args).map(([k, v]) => `<${k}>${escapeXml(v)}</${k}>`).join('');
    const res = await fetch(this.controlUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${this.serviceType}#${action}"` },
      body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${this.serviceType}">${fields}</u:${action}></s:Body></s:Envelope>`,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(tag(text, 'errorDescription') || `The router answered ${res.status}`);
      err.code = Number(tag(text, 'errorCode')) || res.status;
      throw err;
    }
    return text;
  }

  async externalAddress() {
    const ip = tag(await this.call('GetExternalIPAddress'), 'NewExternalIPAddress');
    return isIPv4(ip) && ip !== '0.0.0.0' ? ip : null;
  }

  /** Send a port on the router to this PC. Expires by itself unless renewed. */
  async open(port, description = 'EZ Host', protocol = 'UDP') {
    const args = (lease) => ({
      NewRemoteHost: '',
      NewExternalPort: port,
      NewProtocol: protocol,
      NewInternalPort: port,
      NewInternalClient: this.localAddress,
      NewEnabled: 1,
      NewPortMappingDescription: description,
      NewLeaseDuration: lease,
    });
    try {
      await this.call('AddPortMapping', args(LEASE_SECONDS));
    } catch (err) {
      // 725: this router only keeps permanent entries. 402: some reject the time with a vague error.
      if (err.code !== 725 && err.code !== 402) throw err;
      await this.call('AddPortMapping', args(0));
    }
  }

  async close(port, protocol = 'UDP') {
    await this.call('DeletePortMapping', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: protocol });
  }
}

/** The first router on the network that can open ports, or null. */
async function findRouter(options) {
  const tried = new Set();
  for (const answer of await search(options)) {
    if (tried.has(answer.location)) continue;
    tried.add(answer.location);
    const router = await Router.describe(answer).catch(() => null);
    if (router) return router;
  }
  return null;
}

/** The address the internet sees for this PC, or null when offline. */
async function publicAddress(urls = ['https://api.ipify.org', 'https://checkip.amazonaws.com']) {
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const ip = (await res.text()).trim();
      if (res.ok && isIPv4(ip)) return ip;
    } catch {
      // try the next one
    }
  }
  return null;
}

/** The router's own address, whose settings page is opened in a browser. Null if unknown. */
function gatewayAddress() {
  const [exe, args] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1).NextHop"]]
    : ['sh', ['-c', "ip route show default | awk '{print $3; exit}'"]];
  return new Promise((resolve) => execFile(exe, args, { windowsHide: true, timeout: 8000 }, (_err, out) => {
    const ip = String(out || '').trim();
    resolve(isIPv4(ip) && ip !== '0.0.0.0' ? ip : null);
  }));
}

module.exports = { Router, findRouter, search, publicAddress, gatewayAddress, lanAddresses, isPrivate, isShared, isIPv4 };
