#!/usr/bin/env bash
set -euo pipefail

# The release workflow has built both applications.
sudo apt-get -o Acquire::Retries=5 update

sudo apt-get \
  -o Acquire::Retries=5 \
  -o Acquire::http::Timeout=30 \
  -o Acquire::https::Timeout=30 \
  install -y --no-install-recommends \
  ffmpeg libimage-exiftool-perl poppler-utils python3-venv

bash infra/release/package-poppler.sh server/dist/poppler

npm --prefix server run test:built > "$RUNNER_TEMP/backend.log" 2>&1 &
backend=$!
(
  cd client
  npm test
  if [[ "${PLAYWRIGHT_READY:-false}" != true ]]; then
    npx playwright install --with-deps --only-shell chromium
  fi
  npm run test:browser
  npx playwright install --with-deps webkit
  PWA_ENGINE=webkit npm run test:browser -- pwa-smoke.mjs
  PWA_ENGINE=webkit PWA_STANDALONE=false npm run test:browser -- pwa-smoke.mjs
) > "$RUNNER_TEMP/browser.log" 2>&1 &
browser=$!
(
  python3 -m venv "$RUNNER_TEMP/boostcamp"
  "$RUNNER_TEMP/boostcamp/bin/python" -m pip install -r worker/boostcamp-requirements.txt
  (cd worker && "$RUNNER_TEMP/boostcamp/bin/python" -B -m unittest discover -s tests -p 'test_*.py')
  python3 -B -m unittest discover -s infra/release -p 'test_*.py'
  python3 -B -m unittest discover -s infra/shortcuts -p 'test_*.py'
) > "$RUNNER_TEMP/python.log" 2>&1 &
python=$!

failed=0
for check in "backend:$backend" "browser:$browser" "python:$python"; do
  wait "${check#*:}" || failed=1
  name="${check%%:*}"
  echo "::group::$name"
  cat "$RUNNER_TEMP/$name.log"
  echo "::endgroup::"
done
exit "$failed"
