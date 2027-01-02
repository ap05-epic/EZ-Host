#!/bin/sh
# Removes EZ Host. Your worlds and backups stay in /var/lib/ez-host.
set -eu
[ "$(id -u)" = 0 ] || { echo 'Run it with sudo: sudo ez-host uninstall' >&2; exit 1; }
systemctl disable --now ez-host 2>/dev/null || true
rm -f /etc/systemd/system/ez-host.service /usr/local/bin/ez-host
if [ "$(readlink /usr/bin/ez-host)" = /opt/ez-host/ez-host ]; then rm -f /usr/bin/ez-host; fi
systemctl daemon-reload
rm -rf /opt/ez-host
echo 'EZ Host is removed. Your servers, worlds and backups are still in /var/lib/ez-host.'
echo 'To delete those too: sudo rm -rf /var/lib/ez-host /etc/ez-host.conf && sudo userdel ezhost'
