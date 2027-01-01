#!/bin/sh
# Installs or updates EZ Host on a Linux server with systemd (Ubuntu, Debian and
# relatives). Run it from the unpacked folder: sudo ./install.sh
#
# It adds:  /opt/ez-host        the program, with its own copy of Node.js
#           /var/lib/ez-host    your servers, worlds and backups
#           /etc/ez-host.conf   settings
#           a system user "ezhost" that runs everything and owns only its own folder
#           the service "ez-host" and the command "ez-host"
# It opens nothing to the internet or to your home network.
set -eu

say() { printf '%s\n' "$*"; }
fail() { printf 'Not installed: %s\n' "$*" >&2; exit 1; }

here=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || fail 'run it with sudo: sudo ./install.sh'
[ "$(uname -m)" = x86_64 ] || fail 'the game servers only exist for 64-bit Intel and AMD processors.'
[ -d /run/systemd/system ] || fail 'this needs a system with systemd, such as Ubuntu or Debian.'
[ -f "$here/node" ] && [ -f "$here/app/package.json" ] || fail 'some files are missing. Unpack the whole download first.'

# Node.js needs libatomic1, SteamCMD is a 32-bit program, and backups need a tar that writes .zip files.
missing=
for package in libatomic1 lib32gcc-s1 lib32stdc++6 libarchive-tools; do
  dpkg-query -W -f='${Status}' "$package" 2>/dev/null | grep -q 'ok installed' || missing="$missing $package"
done
if [ -n "$missing" ]; then
  say "Installing system packages:$missing"
  apt-get update -qq || say 'Could not refresh the package list; trying with the one that is there.'
  # shellcheck disable=SC2086
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends $missing >/dev/null || fail 'the system packages could not be installed.'
fi

"$here/node" --version >/dev/null || fail 'its own copy of Node.js does not run here. The line above says why.'

id ezhost >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/ez-host --no-create-home --shell /usr/sbin/nologin ezhost

if systemctl is-active --quiet ez-host; then
  say 'Saving and stopping the servers that run now. They start again afterwards.'
  systemctl stop ez-host
fi

# Put the new program next to the old one and swap, so a cut-off copy never leaves half a program.
rm -rf /opt/ez-host.new /opt/ez-host.old
mkdir -p /opt/ez-host.new
cp -R "$here/node" "$here/app" "$here/ez-host" "$here/uninstall.sh" "$here/LICENSES" /opt/ez-host.new/
chown -R root:root /opt/ez-host.new
chmod -R u=rwX,go=rX /opt/ez-host.new
chmod 755 /opt/ez-host.new/node /opt/ez-host.new/ez-host /opt/ez-host.new/uninstall.sh
[ -d /opt/ez-host ] && mv /opt/ez-host /opt/ez-host.old
mv /opt/ez-host.new /opt/ez-host
rm -rf /opt/ez-host.old
ln -sf /opt/ez-host/ez-host /usr/local/bin/ez-host

[ -f /etc/ez-host.conf ] || install -m 644 "$here/ez-host.conf" /etc/ez-host.conf
install -m 644 "$here/ez-host.service" /etc/systemd/system/ez-host.service
systemctl daemon-reload
systemctl enable --quiet ez-host
systemctl restart ez-host

# Whoever installs it may control it, without sudo.
owner=${SUDO_USER:-}
if [ -n "$owner" ] && [ "$owner" != root ]; then usermod -aG ezhost "$owner"; fi

for _ in 1 2 3 4 5 6 7 8 9 10; do
  if /usr/local/bin/ez-host status >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[ "${ready:-}" = 1 ] || { journalctl -u ez-host -n 20 --no-pager >&2; fail 'the service did not start. The lines above say why.'; }

say ''
say 'EZ Host is running.'
if [ -n "$owner" ] && [ "$owner" != root ]; then
  # With cable and Wi-Fi at once, show the address this computer uses towards the internet.
  address=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')
  say "On your own PC, open EZ Host, press \"Another computer\" and connect to $owner@${address:-$(hostname -I | cut -d' ' -f1)}"
fi
