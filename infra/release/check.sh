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

(
  started=$SECONDS
  trap 'result=$?; echo "Backend finished in $((SECONDS-started))s (exit $result)"' EXIT
  npm --prefix server run test:built
) > >(tee "$RUNNER_TEMP/backend.log" | sed -u 's/^/[backend] /') 2>&1 &
backend=$!
(
  started=$SECONDS
  trap 'result=$?; echo "Browser finished in $((SECONDS-started))s (exit $result)"' EXIT
  cd client
  npm test
  if [[ "${PLAYWRIGHT_READY:-false}" != true ]]; then
    npx playwright install-deps chromium webkit
    npx playwright install --only-shell chromium
  else
    npx playwright install-deps webkit
  fi
  npx playwright install webkit
  npm run test:browser
  PWA_ENGINE=webkit npm run test:browser -- pwa-smoke.mjs
  PWA_ENGINE=webkit PWA_STANDALONE=false npm run test:browser -- pwa-smoke.mjs
) > >(tee "$RUNNER_TEMP/browser.log" | sed -u 's/^/[browser] /') 2>&1 &
browser=$!
(
  started=$SECONDS
  trap 'result=$?; echo "Python finished in $((SECONDS-started))s (exit $result)"' EXIT
  python3 -m venv "$RUNNER_TEMP/boostcamp"
  "$RUNNER_TEMP/boostcamp/bin/python" -m pip install -r worker/boostcamp-requirements.txt
  (cd worker && "$RUNNER_TEMP/boostcamp/bin/python" -B -m unittest discover -s tests -p 'test_*.py')
  python3 -B -m unittest discover -s infra/release -p 'test_*.py'
  python3 -B -m unittest discover -s infra/shortcuts -p 'test_*.py'
) > >(tee "$RUNNER_TEMP/python.log" | sed -u 's/^/[python] /') 2>&1 &
python=$!

failed=0
for check in "backend:$backend" "browser:$browser" "python:$python"; do
  if ! wait "${check#*:}"; then
    echo "${check%%:*} validation failed."
    failed=1
  fi
done
exit "$failed"
