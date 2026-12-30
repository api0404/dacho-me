# Production releases

The GitHub **Checks and release** workflow runs on pull requests and pushes to
`main` that include non-documentation changes. Documentation-only changes under
`docs/**`, root README.md / AGENTS.md, or Markdown under `infra/` do not start
automatic checks or builds. Mixed code and documentation changes still run checks.
A qualifying push to main runs the complete release gate (both builds, npm audits,
backend, PostgreSQL, Chromium/WebKit, infrastructure tests) before the
package can be deployed. PR checks use the conservative impact classifier: known isolated
frontend features run the client build, all model tests and relevant Chromium
smokes; provider-only changes run the backend and PostgreSQL suite without
browser jobs. Shared, mixed, sensitive, unknown and infrastructure changes use
the full suite. Superseded PR and main check jobs are cancelled; production
promotion is never cancelled in progress by CI concurrency.

The applications are built once. Separate runners install their tools during the
build, fetch it with `await-build.sh` and check it at the same time through
`check.sh`: `static` (lint, model tests), `backend`
(server, PostgreSQL, infrastructure) and `browser`, split into WebKit and two
Chromium shards of similar duration. The `check` job requires every planned group to succeed.

A full run of a pull request or a dispatched branch records the content of the
files it checked (the Git tree) as a `dacho-verified-<tree>` artifact for seven
days. If a push leaves main with exactly the same content, main skips the
repeated tests and only builds, audits and packages. The recorded run must have
succeeded, in this workflow and from this repository; forks never count. If main
moved in between, or the lookup fails, everything runs again. The package is
always built on main and never taken from a pull request.

The owner-authorized MCP adapter persists an exact-SHA approval on the server.
The release scheduler checks queued approvals every 15 seconds and dispatches
only after successful main CI. A changed main SHA, failed check, revoked
authorization or expired approval blocks dispatch. No GitHub runner waits for
another run. If a docs-only commit has no push check after a 60-second
registration grace period, or a successful package expires, the dispatched
workflow runs full validation. Manual dispatch while known checks are pending
fails fast; use MCP or dispatch after CI succeeds. A dispatch with an ambiguous
response is never retried automatically.

The first deployment of this queue implementation must be requested after main
checks finish, because the previously installed server still dispatches immediately.
The worker-free VPS receiver prerequisite remains unchanged.

```sh
gh workflow run release.yml --ref main -f deploy=true
gh run watch
```

Run the same command with `-f deploy=false` to validate package selection and
download without promoting it.

## One-time VPS setup

Generate an SSH key dedicated to this workflow. Put its private key in the
`DACHO_DEPLOY_KEY` Actions secret and the VPS's verified SSH host key in the
`DACHO_DEPLOY_KNOWN_HOST` Actions variable. The variable uses known_hosts format
with `vps.dacho.me` as the hostname.

Copy this directory and the new key's public half to the VPS, then run:

```sh
sudo bash bootstrap.sh deploy.pub
```

Bootstrap installs a forced SSH command for `dacho-deploy` and permits that
account to invoke only the root-owned release promoter through sudo. The
receiver installs Node dependencies as `dacho-deploy`. On a server that already uses an SSH allowlist, bootstrap adds
the deploy account, keeps all existing entries, validates the config, and
reloads SSH. Bootstrap leaves the live application running.

## Migration helper installation and upgrades

The production deploy key is restricted to package upload. It cannot replace root-owned helpers, and migration credentials must never be added to GitHub secrets or the app runtime. From the trusted, updated repository checkout on the VPS:

```sh
git pull --ff-only origin main
sudo bash infra/release/install-migrations.sh
```

The installer creates the non-login OS account `dacho-migrate` and creates `/etc/dacho-me-migrate.env` (root:root, 0600) if missing. It replaces each helper atomically and preserves the existing environment file, live service, and PostgreSQL grants. After upgrading, the workflow's SSH preflight should report **migration deployment helper protocol 4**. The promoter checks the packaged protocol before starting either PostgreSQL connection. Use a package built for the installed protocol when promoting. To recover to a previously deployed release, use its retained application files and the rollback procedure.

Set `DATABASE_URL` in the migration environment to the existing non-superuser PostgreSQL migration role's local socket URL. Authenticate the dedicated process using a password or a peer mapping. Percent-encode special characters in the URL. An optional `DACHO_MIGRATION_RUNTIME_ROLE` must match the discovered runtime role. Edit credentials with `sudoedit` and keep them out of shell arguments, GitHub secrets, and logs.

On the production VPS, `dacho-me.service` runs as `dacho`. Its `90-postgresql-cutover.conf` drop-in adds `/etc/dacho-me-postgresql.env` to the base environment. Both roles connect to `dacho_me` via `/var/run/postgresql` on port 5434. The promoter reads the running systemd main process's effective environment after overrides and passes only PostgreSQL settings to an isolated probe via stdin. A local socket or loopback TCP is supported for the runtime role. The migrator remains socket-only. The probe holds a short-lived, database-scoped advisory lock. The migration connection has to see that exact lock before checking the ledger or applying SQL. This verifies the live cluster and database even when runtime connects via TCP. A stopped service, missing effective `DATABASE_URL`, or a changed main process stops promotion.

The migration runner validates the existing ledger and checksums, refuses a missing or empty ledger, takes and list-verifies a private local PostgreSQL dump before pending migrations, and applies SQL in a transaction under the migration advisory lock. Standard runtime grants apply to new application relations and the named Journal/Notion rollout tables. The runtime keeps read-only ledger access and cannot create in affected schemas. Local database-only dumps are retained in `/var/lib/dacho-release-backups`. See [backup and recovery](recovery.md) for a coordinated restore. Migration failures leave the running release unchanged. For a release without pending migrations, a failed health check restores the previous application files. A pending migration uses the maintenance release procedure below.

For preflight failures, inspect systemd's service and drop-in inventory with `systemctl show dacho-me.service -p MainPID -p User -p Group -p EnvironmentFiles -p DropInPaths`. Check the live DB-backed health endpoint from the VPS with `curl --fail -H 'Host: dacho.me' http://127.0.0.1:8787/health`. The promotion log reports a missing effective URL, runtime authentication failure, target mismatch, incompatible helper, or the failed migration and SQLSTATE where available.

## Release and recovery

The first release preserves the original directories as
`/opt/.dacho-me.pre-releases` and `/var/www/.dacho.me.pre-releases`. Later releases
keep the previous directories in `/srv/dacho-releases`; the live paths are
symlinks. A failed server or HTTPS check restores the earlier paths. Use the
release workflow for future app releases.

Run releases serially through the workflow. Before deleting old release
directories, check that they are neither active nor needed for rollback.
Code-only rollback restores application files. Maintenance rollback restores the original database identity and the application files before admitting writes. The promoter applies checksummed database migrations with the separate migration role. The server independently verifies the packaged migration history at startup. Once PostgreSQL is authoritative, the promoter accepts PostgreSQL-compatible releases and rejects SQLite-era packages. See the [database backup and recovery runbook](recovery.md) and the [completed storage cutover](../../docs/migration/progress.md).

For releases that add migrations, the maintenance path below handles database isolation and rollback before traffic is released. Review any special filesystem changes, external writers or cross-database dependencies separately. Do not bypass the startup ledger guard.

## Maintenance releases (protocol 4)

Every pending migration is conservatively classified as a maintenance release. A code-only release uses the standard path. Applied migration files and checksums are unchanged. The root-owned promoter verifies the local admin connection against the live runtime advisory-lock witness and compares every applied migration checksum with the staged package. A mismatch stops promotion before maintenance.

One-time VPS upgrade (from the trusted main checkout):

```sh
git pull --ff-only origin main
sudo bash infra/release/install-migrations.sh
```

Defaults use the documented dacho_me database and PostgreSQL socket port 5434. For a different deliberately configured installation, pass database name and port as positional arguments. The installer preserves migration credentials, verifies the local postgres OS account can connect, installs root-owned helpers and a persistent systemd maintenance condition, and does not restart the live service. No deploy credentials receive administrative database access. Current releases require protocol 4. The upgraded helper also accepts retained protocol-3 packages with a compatible ledger.

The promoter stops the service and drains jobs, temporarily sets the original database connection limit to zero, rejects remaining database clients, captures a private full PostgreSQL archive with ownership and ACLs, disables and renames the original database, and restores a candidate under the original name. Migrations run only on that candidate using the existing restricted migration role. The original database (including its original OID and schema) is kept intact. The candidate starts with a root-owned maintenance marker: non-health requests return 503 and background jobs wait. The promoter verifies the exact candidate ledger after migration and checks bounded database readiness, the HTTPS-proxied health endpoint in maintenance mode, the static manifest and the packaged backend and web commit identities before durably committing the cutover. After opening traffic it checks normal readiness, the public HTML shell and the signed-out response of the private account API. Release CI separately covers authenticated synthetic sessions. A failed post-opening probe records a post-check failure journal and requires operator investigation with the candidate database preserved.

Before the commit point, a failed migration, restore or candidate health check stops the candidate, quarantines its database, restores the original database name/connection limit and previous release links, and restarts the previous service. After the commit point, automatic database rollback is forbidden because new writes may have occurred. A process or machine crash leaves a persistent journal and startup condition; ordinary deployment refuses to proceed. An administrator may resume recovery on the VPS with:

```sh
sudo /usr/local/sbin/dacho-promote-release --recover
```

Recovery resumes the committed candidate or restores the pre-cutover original, according to the durable journal. Do not remove markers or rename databases manually without examining the journal. If recovery fails, preserve both databases and investigate. The maintenance path assumes the app service is the only regular writer; independent services, manual SQL and external writers must be paused. No file migration or destructive filesystem cleanup belongs in this release path. The local checkpoint is not an off-host backup.

### Checkpoint retention and disk headroom

The preflight requires space for twice the live database size plus a 1 GiB reserve on the more constrained filesystem used by PostgreSQL or the release control directory. The installer enables a daily `dacho-release-headroom.timer`. Its service fails and logs a diagnostic when below this threshold. Include failed units and the capacity report in host monitoring.

```sh
sudo /usr/local/sbin/dacho-promote-release --checkpoint-report
systemctl status dacho-release-headroom.service
```

The report lists recorded checkpoint and rollback sets for the configured cluster, their database/dump sizes and retention eligibility. The root-only cleanup operates under the release lock and requires an explicit eligible ID after operator review. It preserves the newest two complete successful sets and protects sets younger than 30 days. It refuses cleanup during an interrupted release and validates database identity and that the database is disabled. A failed candidate without a recorded database OID needs individual review. Journal files remain for incident history.

```sh
sudo /usr/local/sbin/dacho-promote-release --prune-checkpoint <reviewed-id>
```

Inspect the separate migration-runner dump directory `/var/lib/dacho-release-backups` and old application packages when budgeting disk. Those artifacts have their own operator-managed retention. For host loss follow [off-host recovery](recovery.md).


Normal deployment remains `gh workflow run release.yml --ref main -f deploy=true -f expected_sha="$(git rev-parse HEAD)"` or the existing owner-authorized deployment MCP command. The first protocol-4 deployment requires the installer and successful full CI. Production recovery remains unverified until rehearsed on the actual VPS.

### Native provider receiver cutover
The worker-free release requires the updated root-owned receiver. From the trusted current main checkout, run `sudo bash infra/release/install-migrations.sh` (protocol 4) before deployment. The workflow also probes `probe-native-providers` to distinguish an upgraded receiver from an older protocol-4 receiver still expecting Python dependencies. No application deployment key can install these root-owned helpers. Existing prepared releases retain their dependencies for rollback.
