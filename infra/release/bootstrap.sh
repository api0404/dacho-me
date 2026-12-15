#!/usr/bin/env bash
set -euo pipefail

if [[ $EUID != 0 || $# != 1 ]]; then
    echo "Usage: sudo bash $0 /path/to/deploy.pub" >&2
    exit 2
fi
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
key=$(<"$1")
key=${key%$'\r'}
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
install -d -o root -g root -m 0755 /usr/local/libexec/dacho-release /var/lib/dacho-release-control
install -o root -g root -m 0644 "$here/maintenance.py" /usr/local/libexec/dacho-release/maintenance.py
install -o root -g root -m 0755 "$here/promote.py" /usr/local/sbin/dacho-promote-release
sudo_rule=$(mktemp)
auth_file=$(mktemp)
trap 'rm -f -- "$sudo_rule" "$auth_file"' EXIT
printf '%s\n' 'dacho-deploy ALL=(root) NOPASSWD: /usr/local/sbin/dacho-promote-release ""' > "$sudo_rule"
/usr/sbin/visudo -cf "$sudo_rule"
install -o root -g root -m 0440 "$sudo_rule" /etc/sudoers.d/dacho-release
printf 'restrict,command="/usr/local/libexec/dacho-receive-release" %s\n' "$key" > "$auth_file"
install -o root -g root -m 0644 "$auth_file" /var/lib/dacho-deploy/.ssh/authorized_keys
ssh_allowlist() {
    /usr/sbin/sshd -T | awk '$1 == "allowusers" { for (i = 2; i <= NF; i++) print $i }'
}

allowed=$(ssh_allowlist)
if [[ -n $allowed ]] && ! grep -Fxq dacho-deploy <<<"$allowed"; then
    drop_in=/etc/ssh/sshd_config.d/01-dacho-deploy.conf
    if [[ -e $drop_in || -L $drop_in ]]; then
        echo "Review the existing $drop_in before continuing." >&2
        exit 1
    fi
    printf '%s\n' 'AllowUsers dacho-deploy' > "$auth_file"
    install -o root -g root -m 0644 "$auth_file" "$drop_in"
    if ! /usr/sbin/sshd -t || ! effective=$(ssh_allowlist) \
        || ! grep -Fxq dacho-deploy <<<"$effective" \
        || ! diff -q <(LC_ALL=C sort -u <<<"$effective") <(printf '%s\n' "$allowed" dacho-deploy | LC_ALL=C sort -u) \
        || ! /usr/bin/systemctl reload ssh.service; then
        rm -f -- "$drop_in"
        echo "Could not add dacho-deploy to SSH. The original allowlist was preserved." >&2
        exit 1
    fi
fi
echo "dacho-deploy is ready. Production has not been switched."
