#!/usr/bin/env bash
set -euo pipefail

started=$SECONDS
trap 'result=$?; echo "System dependencies finished in $((SECONDS-started))s (exit $result)"' EXIT
sudo apt-get -o Acquire::Retries=5 update
sudo apt-get \
  -o Acquire::Retries=5 \
  -o Acquire::http::Timeout=30 \
  -o Acquire::https::Timeout=30 \
  install -y --no-install-recommends \
  ffmpeg libimage-exiftool-perl poppler-utils python3-venv postgresql
