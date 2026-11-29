# dacho.me

dacho.me is a personal site and a set of private tools. The frontend is a Vue and TypeScript single-page app built with Vite. The Fastify backend uses SQLite and Better Auth, with Python subprocesses for Boostcamp sync and Atlas image deformation.

| Area | Where to find it |
| --- | --- |
| Public profiles and pages | `/` and `/{name}`. Manage your profile and public pages in `/account` and `/pages`. |
| Library | `/files` for uploads, collections, short links, sharing, and upload API keys. |
| Training | `/training` for the program, workouts, and exercise history. `/training/settings` shows sync status, review details, and the plan data source. |
| Nutrition and Weight | `/nutrition` and `/weight` use account-scoped Notion data sources. |
| Account and administration | `/account` for settings and integrations. `/admin` for invitations, module grants, and session revocation. |

The main site serves the SPA and API. `f.dacho.me` delivers files under their existing access rules, and `s.dacho.me` resolves short links. Sign-in uses secure session cookies. Private tools enforce per-account access, and share links can have their own password and expiry rules.

## Repository layout

| Path | Responsibility |
| --- | --- |
| [client/src/features](client/src/features) | Vue screens for the site, account, library, training, nutrition, and weight. |
| [client/landmarking](client/landmarking) | Atlas geometry, measurements, reference profiles, and export code. The old `/landmarking` public route is retired. |
| [server/src/domains](server/src/domains) | Fastify routes and services grouped by feature. The shared Notion client and connection access are under [integrations/notion](server/src/domains/integrations/notion). |
| [server/src/hosts](server/src/hosts) | Routing for the main site, file delivery, short links, and MCP. |
| [worker](worker) | The Boostcamp importer in `syncworkouts/` and the Atlas morph engine. Each has its own Python requirements. |
| [infra](infra) | Nginx configuration, systemd, and VPS release scripts. |

## Local development

Use Node.js 22.14 or newer. For a production-like environment, use Ubuntu 24.04 or WSL with Python 3.12, FFmpeg, and ExifTool.

```bash
npm --prefix server ci
npm --prefix client ci

export BETTER_AUTH_SECRET="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
export UPLOAD_DIR="$PWD/local-data/uploads"
export EMAIL_TRANSPORT=test

npm --prefix server run dev
```

In a second terminal, run `npm --prefix client run dev`. Reuse the same local `BETTER_AUTH_SECRET` if you keep a local database with saved connections. Use separate local data and credentials from production.

The API listens on `127.0.0.1:8787`. For a direct smoke check, run `curl -H 'Host: dacho.me' http://127.0.0.1:8787/health`. Vite proxies API and auth requests to that port. Authenticated browser flows use the configured HTTPS origins and secure cookies, so those flows need a local HTTPS proxy for the relevant production hostnames.

### Python workers

```bash
python3 -m venv worker/.venv
worker/.venv/bin/python -m pip install -r worker/requirements.txt

python3 -m venv local-data/boostcamp-venv
local-data/boostcamp-venv/bin/python -m pip install -r worker/boostcamp-requirements.txt
```

Use the Atlas environment for morph tests. Set `MORPH_PYTHON` to its Python executable when needed. For a live Boostcamp worker in a local build, create its environment at `server/dist/worker/.boostcamp-venv` after building. The server build recreates `server/dist`. See the [Atlas worker notes](worker/README.md) and [Boostcamp runbook](infra/boostcamp-runbook.md) for integration details.

## Build and test

```bash
npm run check
npm run build
MORPH_PYTHON="$PWD/worker/.venv/bin/python" npm test
node --experimental-strip-types --test client/tests/weight-model.test.mjs
(cd worker && .venv/bin/python -B -m unittest discover -s tests -p test_engine.py)
(cd worker && ../local-data/boostcamp-venv/bin/python -B -m unittest discover -s tests -p test_recent_workouts.py)
python3 infra/release/test_release.py
```

`npm test` builds and tests the backend and runs the client’s Atlas unit suite. The extra commands cover the Weight model, both Python workers, and release rollback. The [GitHub workflow](.github/workflows/release.yml) runs these checks on Linux. Backend tests use temporary databases and mock external integrations.

## Release to production

Changes can be made through Codex and committed to GitHub. Pushes to `main` run checks. To publish a tested commit, ask Codex to **deploy live**, or run:

```bash
gh workflow run release.yml --ref main -f deploy=true
gh run watch
```

The workflow builds and tests that commit before sending it to the VPS. The VPS prepares a versioned release, restarts dacho.me, and checks the API and HTTPS site. If a health check fails, it restores the previous application release. Keep database migrations compatible with the previous release to support that rollback.

Secrets live in `/etc/dacho-me.env`. SQLite, uploads, and per-account Boostcamp sync state live under `/var/lib/dacho-me`. See the [release runbook](infra/release/README.md) for the one-time sudo bootstrap and recovery paths.

## Integrations

**Boostcamp and Notion.** Configure the Notion token in Account, set the Training log and plan in Training settings, then connect Boostcamp and choose a sync interval. `Sync now` runs a manual check. When a run flags an issue, expand **Review sync issues** for the reason and the Notion row when available. See the [Boostcamp runbook](infra/boostcamp-runbook.md) for required Notion properties and sync behavior.

**Library MCP.** The Streamable HTTP endpoint is `https://dacho.me/mcp`. It uses OAuth authorization code with S256 PKCE and the predefined public client `dacho-chatgpt`. Use client authentication method `none`. The account needs Files access. Use **Account → Connected apps** to revoke a connection.

| Tool | Scope |
| --- | --- |
| `search_files`, `get_file` | `files:read` |
| `list_collections`, `get_collection` | `collections:read` |
| `create_short_link` | `links:write` |

The tools return file metadata and links. File access rules still apply after following a short link. OAuth discovery is available at `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server`. The default callback is `https://chatgpt.com/connector_platform_oauth_redirect`. Set `MCP_CHATGPT_REDIRECT_URIS` to a comma-separated list of exact HTTPS URLs to override it.
