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

## Release and recovery

The first release preserves the original directories as
`/opt/.dacho-me.pre-releases` and `/var/www/.dacho.me.pre-releases`. Later releases
keep the previous directories in `/srv/dacho-releases`; the live paths are
symlinks. A failed server or HTTPS check restores the earlier paths. Use the
release workflow for future app releases.

Run releases serially through the workflow. Before deleting old release
directories, check that they are neither active nor needed for rollback.
Release rollback restores application files. Apply checksummed database migrations with the migration role before promotion. The server verifies the packaged migration history at startup. Once PostgreSQL is authoritative, the promoter accepts PostgreSQL-compatible releases and rejects SQLite-era packages. See the [database backup and recovery runbook](recovery.md) and the [completed storage cutover](../../docs/migration/progress.md).

For releases that add migrations, compare the live `identity.schema_migrations`
history with the candidate before dispatching production promotion. Take and
verify the appropriate backup, apply the migrations, and verify any new
runtime grants. Migration 0022 needs schema `USAGE` and table
`SELECT, INSERT, UPDATE, DELETE` for the runtime role in `journal`.
