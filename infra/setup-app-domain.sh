#!/usr/bin/env bash
# Run once after creating the app.dacho.me Cloudflare DNS record.
set -euo pipefail
[[ $EUID == 0 ]] || { echo 'Run this script with sudo.' >&2; exit 1; }
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
for tool in nginx certbot openssl curl; do command -v "$tool" >/dev/null; done
backup=$(mktemp -d /var/backups/dacho-app-XXXXXXXX)
for name in dacho.me.conf app.dacho.me.conf; do
  [[ ! -e /etc/nginx/sites-available/$name ]] || cp -a "/etc/nginx/sites-available/$name" "$backup/$name"
done
rollback() {
  trap - ERR
  for name in dacho.me.conf app.dacho.me.conf; do
    if [[ -f $backup/$name ]]; then cp -a "$backup/$name" "/etc/nginx/sites-available/$name";
    elif [[ $name == app.dacho.me.conf ]]; then rm -f "/etc/nginx/sites-available/$name" /etc/nginx/sites-enabled/app.dacho.me.conf; fi
  done
  nginx -t && systemctl reload nginx
  echo "Setup failed; previous vhosts restored. Backup: $backup" >&2
}
trap rollback ERR
install -d -m 755 /var/lib/letsencrypt/.well-known/acme-challenge
# Obtain an app-only certificate without changing the existing site's certificate.
if [[ ! -f /etc/letsencrypt/live/app.dacho.me/fullchain.pem ]]; then
  cat > /etc/nginx/sites-available/app.dacho.me.conf <<'NGINX'
server {
    listen 80;
    listen [::]:80;
    server_name app.dacho.me;
    location ^~ /.well-known/acme-challenge/ { root /var/lib/letsencrypt; }
    location / { return 503; }
}
NGINX
  ln -sfn /etc/nginx/sites-available/app.dacho.me.conf /etc/nginx/sites-enabled/app.dacho.me.conf
  nginx -t
  systemctl reload nginx
  certbot certonly --webroot -w /var/lib/letsencrypt -d app.dacho.me --cert-name app.dacho.me --non-interactive --agree-tos --register-unsafely-without-email
fi
openssl x509 -in /etc/letsencrypt/live/app.dacho.me/fullchain.pem -noout -checkhost app.dacho.me
install -m 644 "$repo/infra/nginx/app.dacho.me.conf" /etc/nginx/sites-available/app.dacho.me.conf
install -m 644 "$repo/infra/nginx/dacho.me.conf" /etc/nginx/sites-available/dacho.me.conf
ln -sfn /etc/nginx/sites-available/app.dacho.me.conf /etc/nginx/sites-enabled/app.dacho.me.conf
nginx -t
systemctl reload nginx
# nginx reload returns before its new workers necessarily accept TLS connections.
# Retry briefly while retaining certificate and hostname verification.
curl -fsS --retry 10 --retry-all-errors --retry-delay 1 --retry-max-time 20 --max-time 15 --resolve app.dacho.me:443:127.0.0.1 https://app.dacho.me/auth/get-session >/dev/null
# Webroot renewal needs nginx to load the renewed certificate.
install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nnginx -t && systemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/dacho-nginx
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/dacho-nginx
trap - ERR
echo "Ready: https://app.dacho.me/home — add this site to your iPhone Home Screen."
echo "Previous configuration: $backup"
