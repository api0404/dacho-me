#!/usr/bin/env bash
# Install or update the dacho.me backup on the server. Safe to run again.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }
cd "$(dirname "${BASH_SOURCE[0]}")"
command -v restic >/dev/null

id dacho-backup >/dev/null 2>&1 ||
  useradd --system --user-group --no-create-home --home-dir / --shell /usr/sbin/nologin dacho-backup
install -d -m 0755 /etc/dacho-me-backup /srv/dacho-backup
install -d -m 0711 /var/lib/dacho-me-backup
install -d -m 0750 -o root -g dacho-backup /srv/dacho-backup/repo
install -d -m 0750 -o dacho-backup -g dacho-backup /srv/dacho-backup/status
[[ -e /etc/dacho-me-backup/authorized_keys ]] || install -m 0644 /dev/null /etc/dacho-me-backup/authorized_keys
if [[ ! -s /etc/dacho-me-backup/password ]]; then
  [[ ! -e /srv/dacho-backup/repo/config ]] || { echo "The repository exists but its password is missing." >&2; exit 1; }
  (umask 077; python3 -Ic 'import secrets; a="abcdefghjkmnpqrstuvwxyz23456789"; print("-".join("".join(secrets.choice(a) for _ in range(5)) for _ in range(6)))' >/etc/dacho-me-backup/password)
fi
install -m 0755 dacho-backup.py /usr/local/sbin/dacho-backup
install -d -m 0755 /usr/local/share/dacho-backup
install -m 0644 windows/*.ps1 /usr/local/share/dacho-backup/
[[ -e /srv/dacho-backup/repo/config ]] ||
  restic init --quiet --repo /srv/dacho-backup/repo --password-file /etc/dacho-me-backup/password

# Only reload SSH when the complete configuration is valid.
conf=/etc/ssh/sshd_config.d/99-dacho-backup.conf
if ! cmp -s sshd.conf "$conf"; then
  install -m 0644 sshd.conf "$conf"
  sshd -t || { rm "$conf"; echo "SSH configuration rejected; removed it again." >&2; exit 1; }
  systemctl reload ssh
fi

install -m 0644 systemd/dacho-backup* /etc/systemd/system/
systemctl daemon-reload
systemctl enable --quiet --now dacho-backup.timer dacho-backup-verify.timer
echo "Installed. Run: sudo systemctl start dacho-backup.service"
