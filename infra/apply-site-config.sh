#!/usr/bin/env bash
# Run after the application release. Existing services and certificates stay intact.
set -euo pipefail
[[ $EUID == 0 ]] || { echo 'Run with sudo: sudo bash infra/apply-site-config.sh' >&2; exit 1; }
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
sites=(dacho.me.conf app.dacho.me.conf f.dacho.me.conf s.dacho.me.conf order.dacho.me.conf)
for name in "${sites[@]}"; do
  [[ -f $repo/infra/nginx/$name ]]
  [[ $(readlink -f "/etc/nginx/sites-enabled/$name") == "/etc/nginx/sites-available/$name" ]] || {
    echo "Unexpected enabled vhost: $name. No configuration changed." >&2; exit 1;
  }
done
# An older application cannot serve the new public information/sitemap routes.
curl -fsS --max-time 8 -H 'Host: dacho.me' http://127.0.0.1:8787/public-page-shell/privacy >/dev/null
backup=$(mktemp -d /var/backups/dacho-site-XXXXXXXX)
for name in "${sites[@]}"; do cp -a "/etc/nginx/sites-available/$name" "$backup/$name"; done
rollback() {
  trap - ERR
  for name in "${sites[@]}"; do cp -a "$backup/$name" "/etc/nginx/sites-available/$name"; done
  nginx -t && systemctl reload nginx
  echo "Configuration restored after failure. Backup: $backup" >&2
}
trap rollback ERR
for name in "${sites[@]}"; do install -m 644 "$repo/infra/nginx/$name" "/etc/nginx/sites-available/$name"; done
nginx -t
systemctl reload nginx
# Wait for reloaded workers before checking the new public route.
curl -fsS --retry 10 --retry-delay 1 --retry-all-errors --max-time 8 \
  --resolve dacho.me:443:127.0.0.1 https://dacho.me/sitemap.xml >/dev/null
order_headers=$(curl -fsSI --max-time 8 --resolve order.dacho.me:443:127.0.0.1 https://order.dacho.me/)
[[ ${order_headers,,} == *'x-robots-tag: noindex, nofollow'* ]]
trap - ERR
echo "Public SEO, private Goals routing and order.dacho.me noindex installed. Backup: $backup"
