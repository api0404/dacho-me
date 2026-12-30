#!/usr/bin/env bash
set -euo pipefail

# The tested build and the released build are the same archive.
#   package.sh pack ARCHIVE COMMIT   collects the finished builds
#   package.sh unpack ARCHIVE        puts them back where the tests expect them
operation="${1:?pack or unpack}"
archive="${2:?archive path}"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

case "$operation" in
  pack)
    commit="${3:?commit}"
    folders=()
    if [[ -d server/dist ]]; then
      mkdir -p "$work/server"
      cp -r server/dist server/package.json server/package-lock.json "$work/server/"
      printf '%s\n' "$commit" > "$work/server/dist/release-id"
      folders+=(server)
    fi
    if [[ -d client/dist ]]; then
      mkdir -p "$work/web"
      cp -r client/dist/. "$work/web/"
      printf '%s\n' "$commit" > "$work/web/assets/release-$commit.txt"
      folders+=(web)
    fi
    tar -czf "$archive" -C "$work" "${folders[@]}"
    ;;
  unpack)
    tar -xzf "$archive" -C "$work"
    if [[ -d "$work/server/dist" ]]; then
      rm -rf server/dist
      mv "$work/server/dist" server/dist
    fi
    if [[ -d "$work/web" ]]; then
      rm -rf client/dist
      mv "$work/web" client/dist
    fi
    ;;
  *) echo "Usage: package.sh pack|unpack ARCHIVE [COMMIT]" >&2; exit 1 ;;
esac
