#!/bin/sh
# Installs or updates EZ Host on a Linux server with systemd (Ubuntu, Debian,
# Fedora, Arch, openSUSE and relatives). Run it from the unpacked folder:
# sudo ./install.sh
#
# It adds:  /opt/ez-host        the program, with its own copy of Node.js
#           /var/lib/ez-host    your servers, worlds and backups
#           /etc/ez-host.conf   settings
#           a system user "ezhost" that runs everything and owns only its own folder
#           the service "ez-host" and the command "ez-host"
# It opens nothing to the internet or to your home network.
set -eu
# "su" without a dash, the usual way on Debian, leaves out the folders with useradd and ldconfig.
PATH=$PATH:/usr/local/sbin:/usr/sbin:/sbin

say() { printf '%s\n' "$*"; }
fail() { printf 'Not installed: %s\n' "$*" >&2; exit 1; }

here=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || fail 'run it with sudo: sudo ./install.sh'
case "$(uname -m)" in
  x86_64) ;;
  aarch64 | arm64) fail 'this download is for 64-bit Intel and AMD processors, and this computer has an ARM one (such as a Raspberry Pi).' ;;
  *) fail 'the game servers only exist for 64-bit Intel and AMD processors.' ;;
esac
[ -d /run/systemd/system ] || fail 'this needs a system with systemd, such as Ubuntu or Debian.'
[ -f "$here/node" ] && [ -f "$here/app/package.json" ] || fail 'some files are missing. Unpack the whole download first.'

# ---------- what it needs from the system ----------

# Node.js needs libatomic, and backups need a tar that writes .zip files. SteamCMD (Zomboid and Rust) is
# a 32-bit program, so it needs 32-bit libraries. Minecraft runs without those.
atomic=libatomic1
steam='lib32gcc-s1 lib32stdc++6'
if command -v apt-get >/dev/null; then
  zip=libarchive-tools
  # A new server often updates itself at first: wait for that instead of giving up.
  refresh() {
    for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24; do
      problem=$(apt-get update -qq 2>&1) && return 0
      case "$problem" in *'Could not get lock'*) sleep 5 ;; *) break ;; esac
    done
    printf '%s\n' "$problem" >&2
    return 1
  }
  add() { DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=300 install -y -qq --no-install-recommends "$@" >/dev/null; }
elif command -v dnf >/dev/null; then
  atomic=libatomic zip=bsdtar steam='glibc.i686 libgcc.i686'
  refresh() { :; }
  add() { dnf install -y -q --setopt=install_weak_deps=False "$@" >/dev/null; }
elif command -v zypper >/dev/null; then
  zip=bsdtar steam='libgcc_s1-32bit libstdc++6-32bit'
  refresh() { zypper --non-interactive --quiet refresh >/dev/null; }
  add() { zypper --non-interactive --quiet install --no-recommends "$@" >/dev/null; }
elif command -v pacman >/dev/null; then
  atomic=libatomic zip=libarchive steam='lib32-gcc-libs'
  # Arch does not support adding packages from a newer list without updating the rest, so use the list that is there.
  refresh() { :; }
  add() { pacman -S --noconfirm --needed "$@" >/dev/null; }
else
  atomic=libatomic zip=bsdtar steam='the 32-bit versions of libgcc and libstdc++'
  refresh() { :; }
  add() { return 1; }
fi

has_library() { ldconfig -p 2>/dev/null | grep -q "$1"; }
has_steam() { [ -e /lib/ld-linux.so.2 ] && ldconfig -p 2>/dev/null | grep 'libgcc_s\.so\.1 ' | grep -qv 'x86-64'; }

missing=
has_library 'libatomic\.so\.1 .*x86-64' || missing="$missing $atomic"
command -v bsdtar >/dev/null || missing="$missing $zip"
extra=
has_steam || extra=" $steam"
if [ -n "$missing$extra" ]; then
  say "Installing system packages:$missing$extra"
  refresh || say 'Could not refresh the package list; trying with the one that is there.'
fi
# shellcheck disable=SC2086
[ -z "$missing" ] || add $missing || fail "these could not be installed:$missing. The lines above say why. Install them yourself, then run this again."
# shellcheck disable=SC2086
[ -z "$extra" ] || add $extra || say "The 32-bit libraries could not be installed:$extra. Minecraft works without them; Zomboid and Rust do not."

"$here/node" --version >/dev/null || fail 'its own copy of Node.js does not run here. The line above says why. It needs a system from 2019 or newer, and a folder that programs may run from.'

# ---------- the program ----------

if ! id ezhost >/dev/null 2>&1; then
  # The group can be left over from an earlier time.
  if getent group ezhost >/dev/null; then group='--gid ezhost'; else group=--user-group; fi
  # shellcheck disable=SC2086
  useradd --system $group --home-dir /var/lib/ez-host --no-create-home --shell /usr/sbin/nologin ezhost
fi

# Copy the new program next to the old one before anything stops, so a full disk or a cut-off copy changes nothing.
rm -rf /opt/ez-host.new /opt/ez-host.old
mkdir -p /opt/ez-host.new
need=$(du -sk "$here/node" "$here/app" | awk '{ sum += $1 } END { print sum + 10240 }')
free=$(df -Pk /opt/ez-host.new | awk 'NR == 2 { print $4 }')
if [ "$free" -lt "$need" ]; then
  rm -rf /opt/ez-host.new
  fail "there is not enough room on the disk: it needs $((need / 1024)) MB in /opt, and $((free / 1024)) MB is free. The games need several GB more."
fi
trap 'rm -rf /opt/ez-host.new' EXIT
cp -R "$here/node" "$here/app" "$here/ez-host" "$here/uninstall.sh" "$here/LICENSES" /opt/ez-host.new/
chown -R root:root /opt/ez-host.new
chmod -R u=rwX,go=rX /opt/ez-host.new
chmod 755 /opt/ez-host.new/node /opt/ez-host.new/ez-host /opt/ez-host.new/uninstall.sh

if systemctl is-active --quiet ez-host; then
  say 'Saving and stopping the servers that run now. They start again afterwards.'
  systemctl stop ez-host
fi
if [ -d /opt/ez-host ]; then mv /opt/ez-host /opt/ez-host.old; fi
mv /opt/ez-host.new /opt/ez-host
rm -rf /opt/ez-host.old
mkdir -p /usr/local/bin
ln -sf /opt/ez-host/ez-host /usr/local/bin/ez-host
# On RHEL and its relatives, sudo does not look in /usr/local/bin.
if grep -qs '^Defaults *secure_path' /etc/sudoers && ! grep -qs '^Defaults *secure_path.*/usr/local/bin' /etc/sudoers; then
  ln -sf /opt/ez-host/ez-host /usr/bin/ez-host
fi

[ -f /etc/ez-host.conf ] || install -m 644 "$here/ez-host.conf" /etc/ez-host.conf
install -m 644 "$here/ez-host.service" /etc/systemd/system/ez-host.service
systemctl daemon-reload
systemctl enable --quiet ez-host
systemctl restart ez-host

# Whoever installs it may control it, without sudo. After "su", the one who logged in.
owner=${SUDO_USER:-$(logname 2>/dev/null || echo root)}
if [ "$owner" != root ]; then usermod -aG ezhost "$owner"; fi

for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
  if /usr/local/bin/ez-host status >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
if [ "${ready:-}" != 1 ]; then
  lines=$(journalctl -u ez-host -n 20 --no-pager)
  printf '%s\n' "$lines" >&2
  case "$lines" in
    *EADDRINUSE*) why='another program uses its port. Put for example EZHOST_PORT=27801 in /etc/ez-host.conf, then run: sudo systemctl restart ez-host' ;;
    *NAMESPACE*) why='this container does not let a service protect itself. In Proxmox, turn on Options > Features > Nesting for it and restart it.' ;;
    *) why='the lines above say why.' ;;
  esac
  printf 'EZ Host is installed, but it did not start: %s\n' "$why" >&2
  exit 1
fi

say ''
say 'EZ Host is running.'
# With cable and Wi-Fi at once, show the address this computer uses towards the internet.
address=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')
say "On your own PC, open EZ Host, press \"Another computer\" and connect to $owner@${address:-$(hostname -I 2>/dev/null | cut -d' ' -f1)}"
