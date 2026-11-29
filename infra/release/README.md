# Production releases

The GitHub **Checks and release** workflow runs on pull requests and pushes to
`main`. Deployment is opt-in and requires a manual run on `main`.

```sh
gh workflow run release.yml --ref main -f deploy=true
gh run watch
```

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
Release rollback restores application files. Database migrations must be
backward compatible and live in the existing persistent data directory.
