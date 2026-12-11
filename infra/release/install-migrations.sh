#!/usr/bin/env bash
# Root installation and upgrades; the ordinary deploy key cannot modify these helpers.
set -euo pipefail
[[ $EUID == 0 ]] || { echo "Run with sudo." >&2; exit 1; }
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
config=/etc/dacho-me-migrate.env
[[ -f /etc/dacho-me-postgres-authoritative ]] || { echo "PostgreSQL authority marker missing." >&2; exit 1; }
for tool in /usr/bin/pg_dump /usr/bin/pg_restore /usr/bin/systemd-run /usr/local/bin/node; do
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
install -d -o root -g root -m 0755 /usr/local/libexec
install_helper() (
  local source=$1 target=$2 temp
  temp=$(mktemp "${target}.XXXXXX")
  trap 'rm -f -- "$temp"' EXIT
  install -o root -g root -m 0755 "$source" "$temp"
  mv -fT -- "$temp" "$target"
)
install_helper "$here/receive.py" /usr/local/libexec/dacho-receive-release
install_helper "$here/promote.py" /usr/local/sbin/dacho-promote-release
printf 'probe-migrations 2\n' | /usr/local/sbin/dacho-promote-release
echo "Migration deployment helper installed; the live service was not changed."
