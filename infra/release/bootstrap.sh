#!/usr/bin/env bash
set -euo pipefail

if [[ $EUID != 0 || $# != 1 ]]; then
    echo "Usage: sudo bash $0 /path/to/deploy.pub" >&2
    exit 2
fi
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
key=$(<"$1")
[[ $key =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [a-zA-Z0-9_.@-]+)?$ ]]
for tool in /usr/local/bin/node /usr/local/bin/npm /usr/bin/python3 /usr/bin/ffmpeg /usr/bin/exiftool; do
    [[ -x $tool ]] || { echo "Missing $tool" >&2; exit 1; }
done

if ! id -u dacho-deploy >/dev/null 2>&1; then
    useradd --system --user-group --home-dir /var/lib/dacho-deploy --shell /bin/bash dacho-deploy
fi
expected=$(getent passwd dacho-deploy | cut -d: -f6,7)
[[ $expected == /var/lib/dacho-deploy:/bin/bash ]]
install -d -o root -g root -m 0755 /var/lib/dacho-deploy /var/lib/dacho-deploy/.ssh /usr/local/libexec
install -d -o dacho-deploy -g dacho-deploy -m 0755 /srv/dacho-releases
install -d -o dacho-deploy -g dacho-deploy -m 0700 /var/cache/dacho-deploy
install -o root -g root -m 0755 "$here/receive.py" /usr/local/libexec/dacho-receive-release
install -o root -g root -m 0755 "$here/promote.py" /usr/local/sbin/dacho-promote-release
sudo_rule=$(mktemp)
auth_file=$(mktemp)
trap 'rm -f -- "$sudo_rule" "$auth_file"' EXIT
printf '%s\n' 'dacho-deploy ALL=(root) NOPASSWD: /usr/local/sbin/dacho-promote-release ""' > "$sudo_rule"
/usr/sbin/visudo -cf "$sudo_rule"
install -o root -g root -m 0440 "$sudo_rule" /etc/sudoers.d/dacho-release
printf 'restrict,command="/usr/local/libexec/dacho-receive-release" %s\n' "$key" > "$auth_file"
install -o root -g root -m 0644 "$auth_file" /var/lib/dacho-deploy/.ssh/authorized_keys
echo "dacho-deploy is ready. Production has not been switched."
