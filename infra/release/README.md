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

## One-time migration deployment upgrade (existing VPS)

The production deploy key is restricted to package upload. It cannot replace root-owned helpers, and migration credentials must never be added to GitHub secrets or the app runtime. From the trusted, updated repository checkout on the VPS:

```sh
git pull --ff-only origin main
sudo bash infra/release/install-migrations.sh
```

The installer creates the non-login OS account `dacho-migrate`, installs the upgraded receiver/promoter, and creates `/etc/dacho-me-migrate.env` (root:root, 0600) if missing. Supply only the **existing non-superuser PostgreSQL migration role's** socket URL; the runtime role and database target are discovered using the actual application service environment. The URL must use the same local cluster/database as the app and support authentication for the dedicated migration process; use an appropriately configured password or peer mapping, never a superuser or the runtime role. Percent-encode special characters in the URL. If the file exists, review it with sudoedit; it must contain DATABASE_URL. An optional DACHO_MIGRATION_RUNTIME_ROLE must match the discovered runtime role. Do not paste credentials into chat or logs. The installer does not change the live service or PostgreSQL grants.

Every production workflow now probes the upgraded helper before uploading. The promoter runs the packaged migration runner as the dedicated OS user in a restricted transient systemd service, before changing either live symlink. It compares the migration target (database, local socket, port and runtime role) with a read-only probe using the real app environment, validates the existing ledger and checksums, refuses a missing or empty production ledger, takes and list-verifies a private local PostgreSQL dump before pending migrations, applies pending SQL in a transaction under the existing advisory lock, and grants standard runtime access only to newly created application relations plus the named Journal/Notion rollout tables. The migration ledger remains read-only and the runtime cannot create in affected schemas. Backups are retained in `/var/lib/dacho-release-backups`; monitor disk space and arrange independent off-host backups. This database-only pre-migration dump is not a full coordinated application recovery point or restore rehearsal. Migration failures leave the running release unchanged. After a successful migration, an application health failure rolls back only application files; keep schema changes backward-compatible.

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
