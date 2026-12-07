#!/usr/bin/env bash
# Run after the application release. Existing services and certificates stay intact.
set -euo pipefail
verify_reloaded_sites() {
  local attempt sitemap order_headers
  for ((attempt=1; attempt<=10; attempt++)); do
    sitemap=$(curl -fsS --noproxy '*' --connect-timeout 1 --max-time 2 \
      --resolve dacho.me:443:127.0.0.1 https://dacho.me/sitemap.xml 2>/dev/null) || sitemap=''
    # The policy must also be present on redirects or backend error responses.
    order_headers=$(curl -sSI --noproxy '*' --connect-timeout 1 --max-time 2 \
      --resolve order.dacho.me:443:127.0.0.1 https://order.dacho.me/ 2>/dev/null) || order_headers=''
    if [[ $sitemap == *'<urlset '* && ${order_headers,,} == *'x-robots-tag: noindex, nofollow'* ]]; then
      return 0
    fi
    (( attempt == 10 )) || sleep 1
  done
  echo 'Reload checks failed: sitemap XML or order.dacho.me noindex header was not ready after 10 attempts.' >&2
  return 1
}
# Sourcing exposes only the readiness check for isolated regression tests.
if [[ ${BASH_SOURCE[0]} != "$0" ]]; then return; fi

[[ $EUID == 0 ]] || { echo 'Run with sudo: sudo bash infra/apply-site-config.sh' >&2; exit 1; }
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
sites=(dacho.me.conf app.dacho.me.conf f.dacho.me.conf s.dacho.me.conf order.dacho.me.conf)
if [[ ${1:-} == --app-only ]]; then
  sites=(app.dacho.me.conf)
  status=$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' -H 'Host: app.dacho.me' http://127.0.0.1:8787/places/config)
  [[ $status == 401 ]] || { echo 'Deploy the Places application release first.' >&2; exit 1; }
fi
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
# Graceful reloads briefly leave the previous workers serving requests.
if [[ ${1:-} == --app-only ]]; then
  places_ready=false
  for ((attempt=1; attempt<=10; attempt++)); do
    location=$(curl -sS --max-time 5 -D - -o /dev/null https://app.dacho.me/places) || location=''
    if [[ ${location,,} == *'location: '*'/sign-in?next=/places'* ]]; then
      places_ready=true
      break
    fi
    sleep 1
  done
  [[ $places_ready == true ]] || { echo 'Places sign-in readiness check failed.' >&2; false; }
else
  verify_reloaded_sites
fi
trap - ERR
echo "Site configuration installed. Backup: $backup"
