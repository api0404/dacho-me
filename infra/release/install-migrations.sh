#!/usr/bin/env bash
# Root installation and upgrades; the ordinary deploy key cannot modify these helpers.
set -euo pipefail
[[ $EUID == 0 ]] || { echo "Run with sudo." >&2; exit 1; }
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
config=/etc/dacho-me-migrate.env
[[ -f /etc/dacho-me-postgres-authoritative ]] || { echo "PostgreSQL authority marker missing." >&2; exit 1; }
for tool in /usr/bin/pg_dump /usr/bin/pg_restore /usr/bin/psql /usr/sbin/runuser /usr/bin/systemd-run /usr/local/bin/node; do
  [[ -x $tool ]] || { echo "Missing $tool." >&2; exit 1; }
done
if ! id -u dacho-migrate >/dev/null 2>&1; then
  useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin dacho-migrate
fi
if [[ ! -e $config && ! -L $config ]]; then
  umask 077
  read -r -s -p "Migration role PostgreSQL socket URL (not the runtime URL): " migration_url
  printf '\n'
  [[ $migration_url =~ ^postgres(ql)?:// ]] || { echo "Use a PostgreSQL connection URL." >&2; exit 1; }
  # Require percent encoding of whitespace/quotes/backslashes in the URI.
  [[ $migration_url != *[[:space:]]* && $migration_url != *\"* && $migration_url != *\\* && $migration_url != *\'* ]] ||
    { echo "Percent-encode special characters in the connection URL." >&2; exit 1; }
  temp=$(mktemp /etc/.dacho-migrate.XXXXXX)
  trap 'rm -f -- "$temp"' EXIT
  printf 'DATABASE_URL="%s"\n' "$migration_url" > "$temp"
  install -o root -g root -m 0600 "$temp" "$config"
  unset migration_url
fi
[[ -f $config && ! -L $config && $(stat -c '%u:%a' "$config") == 0:600 ]] ||
  { echo "Migration environment must be a root-owned regular file with mode 0600." >&2; exit 1; }
# Defaults match the documented production database; overrides are explicit.
database=${1:-dacho_me}
port=${2:-5434}
[[ $# -le 2 && $database =~ ^dacho_[a-z0-9_]{1,48}$ && $port =~ ^[0-9]{1,5}$ ]] || { echo "Usage: sudo bash $0 [database] [port]" >&2; exit 2; }
(( 10#$port >= 1 && 10#$port <= 65535 ))
control=/var/lib/dacho-release-control
install -d -o root -g root -m 0755 "$control" /usr/local/libexec/dacho-release /etc/systemd/system/dacho-me.service.d
exec 9>"$control/lock"
flock -n 9 || { echo "Release operation active." >&2; exit 1; }
for marker in active.json maintenance blocked; do
    [[ ! -e "$control/$marker" ]] || { echo "Recover the interrupted release before installing." >&2; exit 1; }
done
dbconfig=/etc/dacho-me-release-db.json
if [[ -e $dbconfig ]]; then
    [[ ! -L $dbconfig && $(stat -c '%u:%a' "$dbconfig") == 0:600 ]]
    python3 -c 'import json,sys; assert json.load(open(sys.argv[1])) == {"database":sys.argv[2],"port":int(sys.argv[3])}' "$dbconfig" "$database" "$port"
fi
result=$(runuser -u postgres -- env -i PATH=/usr/bin:/bin LC_ALL=C /usr/bin/psql -X -qAt -v ON_ERROR_STOP=1 --host=/var/run/postgresql --port="$port" --username=postgres --no-password --dbname="$database" -c 'SELECT current_database()')
[[ $result == "$database" ]]
if [[ ! -e $dbconfig ]]; then
    tmp=$(mktemp /etc/.dacho-release-db.XXXXXX)
    printf '{"database":"%s","port":%d}\n' "$database" "$((10#$port))" > "$tmp"
    install -o root -g root -m 0600 "$tmp" "$dbconfig"
    rm -f -- "$tmp"
fi
dropin=/etc/systemd/system/dacho-me.service.d/99-release-maintenance.conf
tmp=$(mktemp)
printf '[Unit]\nConditionPathExists=!%s/blocked\n' "$control" > "$tmp"
install -o root -g root -m 0644 "$tmp" "$dropin"
rm -f -- "$tmp"
install_helper() (
  local source=$1 target=$2 temp
  temp=$(mktemp "${target}.XXXXXX")
  trap 'rm -f -- "$temp"' EXIT
  install -o root -g root -m 0755 "$source" "$temp"
  mv -fT -- "$temp" "$target"
)
install_helper "$here/maintenance.py" /usr/local/libexec/dacho-release/maintenance.py
install_helper "$here/receive.py" /usr/local/libexec/dacho-receive-release
install_helper "$here/promote.py" /usr/local/sbin/dacho-promote-release
printf 'probe-migrations 4\n' | /usr/local/sbin/dacho-promote-release
install -o root -g root -m 0644 "$here/../systemd/dacho-release-headroom.service" \
  "$here/../systemd/dacho-release-headroom.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable dacho-release-headroom.timer
# The timer may have a missed run. Release the installer lock before starting it.
flock -u 9
systemctl start dacho-release-headroom.timer
echo "Migration deployment helper protocol 4 installed; the live service was not restarted."
