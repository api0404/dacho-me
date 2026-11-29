#!/usr/bin/env bash
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then echo "Run with: sudo bash /home/niki/apps/dacho-me/infra/deploy.sh"; exit 1; fi
if [[ $# -gt 0 ]]; then echo "Usage: sudo bash $0"; exit 1; fi

app_dir=/home/niki/apps/dacho-me
client_dir="$app_dir/client"
server_dir="$app_dir/server"
infra_dir="$app_dir/infra"
web_root=/var/www/dacho.me
env_file=/etc/dacho-me.env

if [[ -L $web_root || -L /opt/dacho-me ]]; then
    echo "This server uses versioned releases. Run the GitHub deployment workflow." >&2
    exit 1
fi

read_setting() { [[ -f $env_file ]] && sed -n "s/^$1=//p" "$env_file" | head -1 || true; }
auth_secret=$(read_setting BETTER_AUTH_SECRET); admin_email=$(read_setting ADMIN_EMAIL)
mailgun_api_key=$(read_setting MAILGUN_API_KEY); mailgun_domain=$(read_setting MAILGUN_DOMAIN)
mcp_redirect_uris=$(read_setting MCP_CHATGPT_REDIRECT_URIS)
mailgun_from=$(read_setting MAILGUN_FROM); mailgun_region=$(read_setting MAILGUN_REGION)
auth_secret=${auth_secret:-$(openssl rand -hex 32)}; mailgun_region=${mailgun_region:-US}
if [[ -z $admin_email ]]; then read -r -p "Admin email for existing data ownership: " admin_email; fi
if [[ -z $mailgun_api_key ]]; then read -r -s -p "Mailgun domain sending API key: " mailgun_api_key; echo; fi
if [[ -z $mailgun_domain ]]; then read -r -p "Mailgun sending domain (for example mg.dacho.me): " mailgun_domain; fi
if [[ -z $mailgun_from ]]; then read -r -p "Mailgun From address (for example dacho.me <auth@mg.dacho.me>): " mailgun_from; fi
read -r -p "Mailgun region [US/EU] ($mailgun_region): " entered_mailgun_region
mailgun_region=${entered_mailgun_region:-$mailgun_region}; mailgun_region=${mailgun_region^^}
if [[ $mailgun_region != US && $mailgun_region != EU ]]; then echo "Mailgun region must be US or EU."; exit 1; fi
if [[ -z $admin_email || -z $mailgun_api_key || -z $mailgun_domain || -z $mailgun_from ]]; then echo "Admin email and all Mailgun settings are required."; exit 1; fi

install -m 644 "$infra_dir/nginx/cloudflare-real-ip.conf" /etc/nginx/snippets/cloudflare-real-ip.conf
install -m 644 "$infra_dir/nginx/cloudflare-origin-map.conf" /etc/nginx/conf.d/dacho-cloudflare-origin.conf
for host in f.dacho.me s.dacho.me; do
  if [[ ! -f /etc/letsencrypt/live/$host/fullchain.pem ]]; then
    install -m 644 "$infra_dir/nginx/$host.bootstrap.conf" "/etc/nginx/sites-available/$host.conf"
    ln -sfn "/etc/nginx/sites-available/$host.conf" "/etc/nginx/sites-enabled/$host.conf"
    nginx -t; systemctl reload nginx
    certbot certonly --webroot --webroot-path "$web_root" --cert-name "$host" --domain "$host" --non-interactive
  fi
done

if ! id -u dacho >/dev/null 2>&1; then useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin dacho; fi
if [[ -d /var/lib/dacho-image-host && ! -e /var/lib/dacho-me ]]; then mv /var/lib/dacho-image-host /var/lib/dacho-me; fi
install -d -o dacho -g dacho -m 700 /var/lib/dacho-me /var/lib/dacho-me/uploads /var/lib/dacho-me/pending
chown -R dacho:dacho /var/lib/dacho-me

/usr/local/bin/npm ci --prefix "$server_dir"
/usr/local/bin/npm run build --prefix "$server_dir"
/usr/local/bin/npm ci --ignore-scripts --prefix "$client_dir"
/usr/local/bin/npm run build --prefix "$client_dir"
install -d -o root -g root -m 755 "$web_root"
find "$web_root" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
while IFS= read -r source; do
  relative=${source#"$client_dir/dist/"}
  install -D -m 644 "$source" "$web_root/$relative"
done < <(find "$client_dir/dist" -type f -print)

install -m 644 "$infra_dir/nginx/dacho.me.conf" /etc/nginx/sites-available/dacho.me.conf
install -m 644 "$infra_dir/nginx/f.dacho.me.conf" /etc/nginx/sites-available/f.dacho.me.conf
install -m 644 "$infra_dir/nginx/s.dacho.me.conf" /etc/nginx/sites-available/s.dacho.me.conf
ln -sfn /etc/nginx/sites-available/f.dacho.me.conf /etc/nginx/sites-enabled/f.dacho.me.conf
ln -sfn /etc/nginx/sites-available/s.dacho.me.conf /etc/nginx/sites-enabled/s.dacho.me.conf
install -m 644 "$infra_dir/systemd/dacho-me.service" /etc/systemd/system/dacho-me.service

media_packages=(); command -v ffmpeg >/dev/null 2>&1 || media_packages+=(ffmpeg); command -v exiftool >/dev/null 2>&1 || media_packages+=(libimage-exiftool-perl)
dpkg-query -W -f='${Status}' python3-venv 2>/dev/null | grep -q 'install ok installed' || media_packages+=(python3-venv)
if [[ ${#media_packages[@]} -gt 0 ]]; then apt-get update; apt-get install -y "${media_packages[@]}"; fi

rm -rf /opt/dacho-me
install -d -o root -g root -m 755 /opt/dacho-me
install -m 644 "$server_dir/package.json" "$server_dir/package-lock.json" /opt/dacho-me/
while IFS= read -r source; do
  relative=${source#"$server_dir/"}
  install -D -m 644 "$source" "/opt/dacho-me/$relative"
done < <(find "$server_dir/dist" -type f -print)
/usr/local/bin/npm ci --omit=dev --prefix /opt/dacho-me
python3 -m venv /opt/dacho-me/dist/worker/.venv
/opt/dacho-me/dist/worker/.venv/bin/pip install -r /opt/dacho-me/dist/worker/requirements.txt
if [[ -f /opt/dacho-me/dist/worker/boostcamp-requirements.txt ]]; then
  python3 -m venv /opt/dacho-me/dist/worker/.boostcamp-venv
  /opt/dacho-me/dist/worker/.boostcamp-venv/bin/python -m pip install -r /opt/dacho-me/dist/worker/boostcamp-requirements.txt
fi
chown -R root:root /opt/dacho-me
printf 'BETTER_AUTH_SECRET=%s\nADMIN_EMAIL=%s\nMAILGUN_API_KEY=%s\nMAILGUN_DOMAIN=%s\nMAILGUN_FROM=%s\nMAILGUN_REGION=%s\nUPLOAD_DIR=/var/lib/dacho-me/uploads\nPORT=8787\nMAX_UPLOAD_BYTES=2147483648\nSTORAGE_QUOTA_BYTES=53687091200\nMIN_FREE_BYTES=5368709120\n' "$auth_secret" "$admin_email" "$mailgun_api_key" "$mailgun_domain" "$mailgun_from" "$mailgun_region" > "$env_file"
if [[ -n $mcp_redirect_uris ]]; then printf 'MCP_CHATGPT_REDIRECT_URIS=%s\n' "$mcp_redirect_uris" >> "$env_file"; fi
chmod 600 "$env_file"

nginx -t
systemctl disable --now image-host.service 2>/dev/null || true
rm -f /etc/systemd/system/image-host.service /etc/dacho-image-host.env
rm -rf /opt/dacho-file-host
systemctl daemon-reload
systemctl enable dacho-me.service
systemctl restart dacho-me.service
systemctl reload nginx
echo "Live: https://dacho.me"
