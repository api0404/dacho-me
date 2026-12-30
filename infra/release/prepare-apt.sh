#!/usr/bin/env bash
set -euo pipefail

# GitHub-hosted Ubuntu runners only. Keep the signed Ubuntu repositories and
# change their mirror, not the distribution, components or trust settings.
mirror="${DACHO_APT_MIRROR:-https://archive.ubuntu.com/ubuntu}"
if [[ ! "$mirror" =~ ^https?://[A-Za-z0-9.-]+(/[A-Za-z0-9._/-]+)?$ ]]; then
  echo "Invalid DACHO_APT_MIRROR" >&2
  exit 1
fi
mirror="${mirror%/}"
for source in /etc/apt/sources.list /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources; do
  [[ -f "$source" ]] || continue
  if grep -q 'azure\.archive\.ubuntu\.com/ubuntu' "$source"; then
    sudo sed -i -E "s#https?://azure\.archive\.ubuntu\.com/ubuntu/?#$mirror/#g" "$source"
  fi
done

# Reuse downloaded .deb files, never installed system state. APT still
# resolves dependencies, verifies hashes/signatures and installs packages.
cache="$HOME/.cache/dacho-apt"
mkdir -p "$cache"
chmod 755 "$cache"
sudo tee /etc/apt/apt.conf.d/99-dacho-ci-cache >/dev/null <<EOF
Dir::Cache::archives "$cache/";
APT::Keep-Downloaded-Packages "true";
Binary::apt::APT::Keep-Downloaded-Packages "true";
Binary::apt-get::APT::Keep-Downloaded-Packages "true";
Acquire::http::Timeout "30";
Acquire::https::Timeout "30";
Acquire::Retries "3";
EOF
# The runner is thrown away afterwards: skip syncing every file to disk and
# rebuilding the manual page index.
echo force-unsafe-io | sudo tee /etc/dpkg/dpkg.cfg.d/99-dacho-ci >/dev/null
sudo rm -f /var/lib/man-db/auto-update
echo "Ubuntu package mirror: $mirror"
du -sh "$cache"
