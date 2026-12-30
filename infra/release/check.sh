#!/usr/bin/env bash
set -euo pipefail

# One group of release checks. The workflow runs the groups on separate runners
# against the same build, which it has already unpacked into both dist folders.
#   static    lint and formatting of both packages, client model tests
#   backend   server unit, migration and PostgreSQL tests, infrastructure tests
#   browser   all browser tests of one group: webkit, 1/2 or 2/2
group="${1:-}"
shard="${2:-}"

start_postgres() {
  if [[ -z "${DACHO_TEST_POSTGRES_URL:-}" && "${GITHUB_ACTIONS:-}" == true ]]; then
    local version cluster port
    read -r version cluster port < <(pg_lsclusters --no-header | awk 'NR==1 {print $1, $2, $3}')
    sudo pg_ctlcluster "$version" "$cluster" status >/dev/null ||
      sudo pg_ctlcluster "$version" "$cluster" start
    # The port is only certain once the cluster runs.
    port="$(pg_lsclusters --no-header | awk 'NR==1 {print $3}')"
    sudo -u postgres createuser --createdb "$(id -un)"
    sudo -u postgres psql --no-psqlrc --set ON_ERROR_STOP=1 -c "CREATE ROLE dacho_release_test_runtime LOGIN PASSWORD 'disposable-release-test'"
    export DACHO_TEST_RELEASE_RUNTIME_ROLE=dacho_release_test_runtime
    export DACHO_TEST_RELEASE_RUNTIME_PASSWORD=disposable-release-test
    export DACHO_TEST_POSTGRES_URL="postgresql://$(id -un)@localhost/postgres?host=%2Fvar%2Frun%2Fpostgresql&port=$port"
  fi
  # Some tests skip themselves without a database. A release may not skip them.
  test -n "${DACHO_TEST_POSTGRES_URL:-}" || { echo "DACHO_TEST_POSTGRES_URL is required" >&2; exit 1; }
}

# Runs every command to the end, so one run reports all failures.
parallel() {
  local failed=0 pids=() names=() command index
  for command in "$@"; do
    ( started=$SECONDS
      trap 'result=$?; echo "$command finished in $((SECONDS-started))s (exit $result)"' EXIT
      set -euo pipefail
      "$command" ) > >(sed -u "s/^/[$command] /") 2>&1 &
    pids+=("$!") names+=("$command")
  done
  for index in "${!pids[@]}"; do
    wait "${pids[$index]}" || { echo "${names[$index]} validation failed."; failed=1; }
  done
  return "$failed"
}

server_lint() { npm --prefix server run lint; }
client_lint() { npm --prefix client run lint; }
client_models() { npm --prefix client test; }
server_tests() {
  npm --prefix server run test:built
  npm --prefix server run check:postgres-auth
  npm --prefix server run test:postgres
}
infrastructure_tests() {
  python3 -B -m unittest discover -s infra/release -p 'test_*.py'
  python3 -B -m unittest discover -s infra/shortcuts -p 'test_*.py'
  python3 -B -m unittest discover -s infra/backup -p 'test_*.py'
}

case "$group" in
  static) parallel server_lint client_lint client_models ;;
  backend)
    start_postgres
    parallel server_tests infrastructure_tests ;;
  browser)
    test -n "$shard" || { echo "The browser group is missing" >&2; exit 1; }
    start_postgres
    cd client
    BROWSER_WORKERS="${BROWSER_WORKERS:-auto}" npm run test:browser -- --all-engines "--shard=$shard" ;;
  *) echo "Usage: check.sh static|backend|browser [shard]" >&2; exit 1 ;;
esac
