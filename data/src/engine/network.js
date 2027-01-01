// This computer's own addresses on the home network.
const dgram = require('dgram');
const os = require('os');

// Adapters nobody outside this computer can use to reach it: virtual machines, containers and VPNs.
const VIRTUAL = /vEthernet|WSL|VirtualBox|VMware|Hyper-V|Loopback|Tailscale|ZeroTier|WARP|docker|br-|veth|virbr|^(?:tun|wg|lxc|cni)/i;

const octets = (ip) => String(ip || '').split('.').map(Number);
const isIPv4 = (ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip || '') && octets(ip).every((n) => n <= 255);

/** Home and office network addresses, which only work inside that network. */
function isPrivate(ip) {
  const [a, b] = octets(ip);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

let outgoing = null;

/**
 * The address this computer uses towards the internet. It matters on computers
 * with two connections (cable and Wi-Fi): only this one leads to the right router.
 * Asking the system which way it would send is enough; nothing is sent.
 */
function findOutgoingAddress() {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const finish = () => {
      try {
        const { address } = socket.address();
        if (isIPv4(address) && address !== '0.0.0.0') outgoing = address;
      } catch {
        // no connection at all
      }
      socket.close();
      resolve(outgoing);
    };
    socket.once('error', () => { socket.close(); resolve(outgoing); });
    socket.connect(53, '1.1.1.1', finish);
  });
}

/** Addresses on real network adapters, the one towards the internet first: [{ adapter, address, netmask }]. */
function lanAddresses() {
  const out = [];
  for (const [adapter, addresses] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL.test(adapter)) continue;
    for (const a of addresses || []) if (a.family === 'IPv4' && !a.internal) out.push({ adapter, address: a.address, netmask: a.netmask });
  }
  return out.sort((a, b) => (b.address === outgoing) - (a.address === outgoing));
}

/** This computer's address on its owner's Tailscale network, or null. Only people they let in can reach it. */
function tailscaleAddress(interfaces = os.networkInterfaces()) {
  for (const [adapter, addresses] of Object.entries(interfaces)) {
    if (!/^tailscale/i.test(adapter)) continue;
    const found = (addresses || []).find((a) => a.family === 'IPv4');
    if (found) return found.address;
  }
  return null;
}

const number = (ip) => octets(ip).reduce((n, part) => n * 256 + part, 0);

/** Whether `ip` is another device on the same home network as this computer. */
function isNeighbour(ip, addresses = lanAddresses()) {
  if (!isIPv4(ip) || !isPrivate(ip)) return false;
  return addresses.some(({ address, netmask }) => {
    const size = 2 ** 32 - number(netmask || '255.255.255.0');
    return Math.floor(number(address) / size) === Math.floor(number(ip) / size);
  });
}

module.exports = { lanAddresses, tailscaleAddress, findOutgoingAddress, isNeighbour, isPrivate, isIPv4 };
