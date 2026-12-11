# Production releases

The GitHub **Checks and release** workflow runs on pull requests and pushes to
`main` that include non-documentation changes. Documentation-only changes under
`docs/**`, root README.md / AGENTS.md, or Markdown under `infra/` do not start
automatic checks or builds. Mixed code and documentation changes still run checks.
A qualifying push to `main` publishes a release package after its required checks
pass. Start production promotion manually on `main`. The workflow downloads the
package from the push run for that exact commit and waits if its checks are
still in progress. If a successful push package has expired, the manual run
rebuilds and runs full validation. A docs-only main commit has no automatic
package; an explicit manual workflow can build and fully validate that exact
commit if requested. A failed push run must be resolved first. If branch rules
later require this workflow as a status check, review the path filters because
skipped workflows may leave required checks pending.

Training overview template and CSS changes can publish their package after the
client and server builds and Training browser smoke test pass. The workflow
compares them with the most recent successful full check of an ancestor on
`main`. Training logic, shared code, tests, workflow changes, and changes whose
scope cannot be verified require the full suite before packaging. The full suite
still runs after packaging a Training UI change.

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
receiver installs Node and Python dependencies as `dacho-deploy`. On a server that already uses an SSH allowlist, bootstrap adds
the deploy account, keeps all existing entries, validates the config, and
reloads SSH. Bootstrap leaves the live application running.

## Migration helper installation and upgrades

The production deploy key is restricted to package upload. It cannot replace root-owned helpers, and migration credentials must never be added to GitHub secrets or the app runtime. From the trusted, updated repository checkout on the VPS:

```sh
git pull --ff-only origin main
sudo bash infra/release/install-migrations.sh
```

The installer creates the non-login OS account `dacho-migrate` and creates `/etc/dacho-me-migrate.env` (root:root, 0600) if missing. It replaces each helper atomically and preserves the existing environment file, live service, and PostgreSQL grants. After upgrading, the workflow's SSH preflight should report **migration deployment helper protocol 2**. The promoter checks the packaged protocol before starting either PostgreSQL connection. Use a package built for the installed protocol when promoting. To recover to a previously deployed release, use its retained application files and the rollback procedure.

Set `DATABASE_URL` in the migration environment to the existing non-superuser PostgreSQL migration role's local socket URL. Authenticate the dedicated process using a password or a peer mapping. Percent-encode special characters in the URL. An optional `DACHO_MIGRATION_RUNTIME_ROLE` must match the discovered runtime role. Edit credentials with `sudoedit` and keep them out of shell arguments, GitHub secrets, and logs.

On the production VPS, `dacho-me.service` runs as `dacho`. Its `90-postgresql-cutover.conf` drop-in adds `/etc/dacho-me-postgresql.env` to the base environment. Both roles connect to `dacho_me` via `/var/run/postgresql` on port 5434. The promoter reads the running systemd main process's effective environment after overrides and passes only PostgreSQL settings to an isolated probe via stdin. A local socket or loopback TCP is supported for the runtime role. The migrator remains socket-only. The probe holds a short-lived, database-scoped advisory lock. The migration connection has to see that exact lock before checking the ledger or applying SQL. This verifies the live cluster and database even when runtime connects via TCP. A stopped service, missing effective `DATABASE_URL`, or a changed main process stops promotion.

The migration runner validates the existing ledger and checksums, refuses a missing or empty ledger, takes and list-verifies a private local PostgreSQL dump before pending migrations, and applies SQL in a transaction under the migration advisory lock. Standard runtime grants apply to new application relations and the named Journal/Notion rollout tables. The runtime keeps read-only ledger access and cannot create in affected schemas. Local database-only dumps are retained in `/var/lib/dacho-release-backups`. See [backup and recovery](recovery.md) for a coordinated restore. Migration failures leave the running release unchanged. A failed application health check restores the previous application files and keeps the migrated schema.

For preflight failures, inspect systemd's service and drop-in inventory with `systemctl show dacho-me.service -p MainPID -p User -p Group -p EnvironmentFiles -p DropInPaths`. Check the live DB-backed health endpoint from the VPS with `curl --fail -H 'Host: dacho.me' http://127.0.0.1:8787/health`. The promotion log reports a missing effective URL, runtime authentication failure, target mismatch, incompatible helper, or the failed migration and SQLSTATE where available.

## Release and recovery

The first release preserves the original directories as
`/opt/.dacho-me.pre-releases` and `/var/www/.dacho.me.pre-releases`. Later releases
keep the previous directories in `/srv/dacho-releases`; the live paths are
symlinks. A failed server or HTTPS check restores the earlier paths. Use the
release workflow for future app releases.

Run releases serially through the workflow. Before deleting old release
directories, check that they are neither active nor needed for rollback.
Release rollback restores application files. The upgraded promoter applies checksummed database migrations with the separate migration role before switching application files. The server independently verifies the packaged migration history at startup. Once PostgreSQL is authoritative, the promoter accepts PostgreSQL-compatible releases and rejects SQLite-era packages. See the [database backup and recovery runbook](recovery.md) and the [completed storage cutover](../../docs/migration/progress.md).

For releases that add migrations, review backward compatibility and any special privilege or recovery requirements before dispatch. Ordinary migrations and runtime grants are automated; do not bypass the startup ledger guard. Destructive schema changes require a separate reviewed recovery plan.
