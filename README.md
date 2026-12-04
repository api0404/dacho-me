# dacho.me

dacho.me is a personal site and a set of private tools. The frontend is a Vue and TypeScript single-page app built with Vite. The Fastify backend uses SQLite and Better Auth, with a Python subprocess for Boostcamp sync.

| Area | Where to find it |
| --- | --- |
| Public profiles and pages | `/` and `/{name}`. Manage your profile and public pages in `/account` and `/pages`. |
| Library | `/files` for uploads, collections, short links, sharing, and upload API keys. |
| Activity | `/training` retains its existing URLs for the combined activity overview, movement, program, sessions and exercises. |
| Goals | `/goals` manages Notion-backed milestones and body/training goals. |
| Nutrition and Weight | `/nutrition` and `/weight` use account-scoped Notion data sources. |
| Settings and administration | The header avatar opens account actions. `/more` hosts centralized Settings and integrations; `/account` links remain compatible. `/admin` manages invitations, module grants and sessions. |

`dacho.me` serves the public profile and published pages. `app.dacho.me` serves the authenticated workspace and PWA. Existing private paths on the public host redirect to the application. `f.dacho.me` delivers files under their existing access rules, and `s.dacho.me` resolves short links. Sign-in uses secure session cookies. Private tools enforce per-account access, and share links can have their own password and expiry rules.

## Repository layout

| Path | Responsibility |
| --- | --- |
| [client/src/features](client/src/features) | Vue screens for the site, account, library, training, nutrition, and weight. |
| [server/src/domains](server/src/domains) | Fastify routes and services grouped by feature. The shared Notion client and connection access are under [integrations/notion](server/src/domains/integrations/notion). |
| [server/src/hosts](server/src/hosts) | Routing for the main site, file delivery, short links, and MCP. |
| [worker](worker) | The Boostcamp importer in `syncworkouts/`. |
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

python3 -m venv local-data/boostcamp-venv
local-data/boostcamp-venv/bin/python -m pip install -r worker/boostcamp-requirements.txt
```

For a live Boostcamp worker in a local build, create its environment at `server/dist/worker/.boostcamp-venv` after building. The server build recreates `server/dist`. See the [Boostcamp runbook](infra/boostcamp-runbook.md) for integration details.

## Build and test

```bash
npm run check
npm run build
npm test
(cd worker && ../local-data/boostcamp-venv/bin/python -B -m unittest discover -s tests -p test_recent_workouts.py)
python3 infra/release/test_release.py
```

`npm test` builds and tests the backend and runs the client’s model tests. The extra commands cover the Boostcamp worker and release rollback. After `npm run build`, install Chromium with `cd client && npx playwright install chromium` and run `npm --prefix client run test:browser` from the repository root. The [GitHub workflow](.github/workflows/release.yml) runs these checks on Linux. Backend tests use temporary databases and mock external integrations.

## Release to production

Changes can be made through Codex and committed to GitHub. Pushes to `main` run checks. To publish a tested commit, ask Codex to **deploy live**, or run:

```bash
gh workflow run release.yml --ref main -f deploy=true
gh run watch
```

The workflow builds and tests that commit before sending it to the VPS. The VPS prepares a versioned release, restarts dacho.me, and checks the API and HTTPS site. If a health check fails, it restores the previous application release. Keep database migrations compatible with the previous release to support that rollback.

Secrets live in `/etc/dacho-me.env`. SQLite, uploads, and per-account Boostcamp sync state live under `/var/lib/dacho-me`. See the [release runbook](infra/release/README.md) for the one-time sudo bootstrap and recovery paths.

## Integrations

**Boostcamp and Notion.** Configure Notion under Settings → Notion, the training sources under Settings → Activity, and the Boostcamp connection and interval under Settings → Boostcamp. `Sync now` runs a manual check. When a run flags an issue, expand **Review sync issues** for the reason and the Notion row when available. See the [Boostcamp runbook](infra/boostcamp-runbook.md) for required Notion properties and sync behavior.

**GYMPOD occupancy.** In **Admin → Gym Occupancy**, save the credentials for one GYMPOD membership, choose a studio from the public directory, and enable collection if the membership can access its occupancy. Credentials and member sessions are encrypted in the existing SQLite database. The admin screen shows connection status and can reauthenticate. Share a studio with Activity users only where permitted. Each account can choose an available studio or hide its occupancy data on Home. Use **Settings → Activity → Preferred training times** to save weekly blocks in the preferred studio’s time zone. The suggested visit fits those blocks and uses available forecasts over the next week. Observations and forecasts are collected once per studio.

The scheduler polls every five minutes and records only the provider value marked current as an observation. Historical weekday profiles are archived separately as forecasts for future slots. The Home card uses a studio-specific average after two earlier observations for the same weekday and hour. The API reports chronological MAE, RMSE and signed bias where both forecasts and observations exist.

Set `GYMPOD_PUBLIC_FACILITY_GROUP` in the service environment if the public routing identifier changes. The optional CLI probe reads `GYMPOD_USERNAME` and `GYMPOD_PASSWORD` from its own environment and prints only occupancy and status.

**dacho.me MCP.** The Streamable HTTP endpoint is `https://app.dacho.me/mcp`. It uses OAuth authorization code with S256 PKCE and checks the enabled account modules. Use **Account → Connected apps** to revoke a connection. See the [tool catalog, scopes and data limits](docs/mcp-connector.md).

- **Claude:** Add a custom Web connector with the endpoint above and choose **Use Claude’s published identity**.
- **ChatGPT:** Use ChatGPT’s published OAuth identity with client authentication method `none`. Existing connections that use the predefined `dacho-chatgpt` client are also supported.

| Tool | Scope |
| --- | --- |
| `search_files`, `get_file` | `files:read` |
| `list_collections`, `get_collection` | `collections:read` |
| `create_short_link` | `links:write` |

The scopes in this table allow access to file metadata and links. File access rules still apply after following a short link. OAuth discovery is available at `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server`. The default callback is `https://chatgpt.com/connector_platform_oauth_redirect`. For the predefined client, set `MCP_CHATGPT_REDIRECT_URIS` to a comma-separated list of exact HTTPS URLs to override the callback.

**Nutrition MCP.** Reconnect the same endpoint and grant Nutrition read access for searches and analysis, and Nutrition write access to change food or entries. For clients without a scope field, choose the added Nutrition permissions on the consent screen. The account needs Nutrition access and its existing Notion configuration. No client-side Notion credentials are needed.

| Tool | Purpose |
| --- | --- |
| `search_nutrition_foods` | Search multiple terms or retrieve food IDs with nutrition values, recent use and known piece conversions. |
| `log_nutrition` | Log up to eight existing or new foods and report each result separately. |
| `get_nutrition` | Get a daily overview or up to 366 days of history with averages, protein contributors and optional entry details. |
| `correct_nutrition_entries` | Update or remove specific entries using their IDs and revisions. |
| `save_nutrition_food` | Create or deliberately update a food profile. Existing entries keep their recorded nutrition. |
| `set_nutrition_day_status` | Include an existing tracked day in completed-day averages or reopen it. |

Search for a product, then call `log_nutrition` with its food ID and a quantity such as `{ "value": 1, "unit": "l" }`. For an unknown meal, supply `newFood`, choose `source: "estimate"`, and describe assumptions in notes. Quantity estimates have a separate `estimated` flag. Pieces use a stored amount per piece or an explicitly supplied base amount per item. Retrieve a day with `get_nutrition` before using its entries' IDs and revisions to make corrections.

Use a distinct client-generated UUID per booking and reuse it with identical inputs when retrying, preferably with an explicit date. A batch can partially succeed. Retry unconfirmed items with the original ID so a lost response does not trigger a duplicate write. Dates use Europe/Vienna and missing macro values stay null.

## Internal responsibilities

- Client route metadata lives in `client/src/shared/page.ts`. Navigation, workspace access and expired-session recovery use this registry. Server authorization remains independent.
- `shared/records.ts` defines record dependencies; `api.ts` handles deduplication/cache invalidation; `useRecordRefresh.ts` handles active-view refresh and retained-view freshness. Screens retain their form guards and date selection logic.
- Goals HTTP routes delegate mutations to `goals/commands.ts` and read-only calculations to `goals/service.ts`. Reading the overview never writes to Notion or changes Body targets.
- The Goals scheduler persists calculated baselines and achievement dates, and leaves weight-target ownership in Goals. Body derives its target and milestone context from the same evaluated Goals records; the stored Body target is only a fallback when no weight goal exists. Successful tracking mutations and completed Boostcamp syncs mark it due; it checks every 10 seconds, rechecks unchanged sources every five minutes and retries failures after one minute. Existing Notion fields remain the durable source; startup checks all configured accounts, so retries survive restarts. Synchronization errors appear in the overview without preventing reads.
- Files uses a typed controller with separate collection/short-link adapters, presentation helpers, checked DOM contracts and resumable upload transport. Disposal aborts active uploads/listeners and releases preview URLs.

The refactor plan and verification notes are in [docs/technical-debt-rework.md](docs/technical-debt-rework.md).
