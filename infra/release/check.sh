#!/usr/bin/env bash
set -euo pipefail

mode="${DACHO_CHECK_MODE:-full}"
[[ "$mode" == full || "$mode" == provider ]] || { echo "Invalid check mode" >&2; exit 1; }

# The release workflow has built the required applications. Full CI runs install
# system packages concurrently with the builds; other callers still prepare them.
if [[ "${DACHO_SYSTEM_READY:-false}" != true ]]; then
  bash infra/release/install-system.sh
fi

# Install browser system dependencies only when browser tests run.
if [[ "$mode" == full ]]; then
(
  cd client
  if [[ "${PLAYWRIGHT_READY:-false}" != true ]]; then
    npx playwright install-deps chromium webkit
  else
    npx playwright install-deps webkit
  fi
)
fi

if [[ -z "${DACHO_TEST_POSTGRES_URL:-}" && "${GITHUB_ACTIONS:-}" == true ]]; then
  read -r pg_version pg_cluster pg_port < <(pg_lsclusters --no-header | awk 'NR==1 {print $1, $2, $3}')
  sudo pg_ctlcluster "$pg_version" "$pg_cluster" status >/dev/null ||
    sudo pg_ctlcluster "$pg_version" "$pg_cluster" start
  sudo -u postgres createuser --createdb "$(id -un)"
  sudo -u postgres psql --no-psqlrc --set ON_ERROR_STOP=1 -c "CREATE ROLE dacho_release_test_runtime LOGIN PASSWORD 'disposable-release-test'"
  export DACHO_TEST_RELEASE_RUNTIME_ROLE=dacho_release_test_runtime
  export DACHO_TEST_RELEASE_RUNTIME_PASSWORD=disposable-release-test
  export DACHO_TEST_POSTGRES_URL="postgresql://$(id -un)@localhost/postgres?host=%2Fvar%2Frun%2Fpostgresql&port=$pg_port"
fi

bash infra/release/package-poppler.sh server/dist/poppler

(
  started=$SECONDS
  trap 'result=$?; echo "Backend finished in $((SECONDS-started))s (exit $result)"' EXIT
  npm --prefix server run test:built
  npm --prefix server run check:postgres-auth
  npm --prefix server run test:postgres
) > >(tee "$RUNNER_TEMP/backend.log" | sed -u 's/^/[backend] /') 2>&1 &
backend=$!
if [[ "$mode" == full ]]; then
(
  started=$SECONDS
  trap 'result=$?; echo "Browser finished in $((SECONDS-started))s (exit $result)"' EXIT
  cd client
  npm test
  if [[ "${PLAYWRIGHT_READY:-false}" != true ]]; then
    npx playwright install --only-shell chromium
  fi
  npx playwright install webkit
  echo "Browser preparation finished in $((SECONDS-started))s"
  BROWSER_WORKERS="${BROWSER_WORKERS:-auto}" npm run test:browser -- --all-engines
) > >(tee "$RUNNER_TEMP/browser.log" | sed -u 's/^/[browser] /') 2>&1 &
browser=$!
fi
(
  started=$SECONDS
  trap 'result=$?; echo "Python finished in $((SECONDS-started))s (exit $result)"' EXIT
  python3 -B -m unittest discover -s infra/release -p 'test_*.py'
  python3 -B -m unittest discover -s infra/shortcuts -p 'test_*.py'
  python3 -B -m unittest discover -s infra/backup -p 'test_*.py'
) > >(tee "$RUNNER_TEMP/python.log" | sed -u 's/^/[python] /') 2>&1 &
python=$!

failed=0
checks=("backend:$backend" "python:$python")
if [[ "$mode" == full ]]; then checks+=("browser:$browser"); fi
for check in "${checks[@]}"; do
  if ! wait "${check#*:}"; then
    echo "${check%%:*} validation failed."
    failed=1
  fi
done
exit "$failed"
