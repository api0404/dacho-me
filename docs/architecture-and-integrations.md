# Architecture, integrations and operations

[Documentation index](README.md) · [Current status](current-status.md)

dacho.me is a personal site and a set of private tools. The frontend is a Vue and TypeScript single-page app built with Vite. The Fastify backend uses PostgreSQL and Better Auth, with native TypeScript provider adapters. PostgreSQL has been the sole authoritative application database since the [December 2026 cutover](migration/progress.md). File bytes remain on the filesystem.

| Area | Where to find it |
| --- | --- |
| Public profiles and pages | `/` and `/{name}`. Manage your profile and public pages in `/account` and `/pages`. |
| Home | `/home` provides configurable widget instances, visibility conditions, weekly comparisons and goals. See [Home widgets](home-widgets.md). |
| Library | `/files` for uploads, collections, short links, sharing, and upload API keys. |
| Activity | `/training` combines activity overview, movement, exercise analytics, workout programs and sessions, gym occupancy and fitness media. Sleep times come from iPhone Shortcuts and a morning check on Home. See [Sleep](sleep.md). |
| Places | `/places` provides private location history, maps, visit timelines, mobility summaries, configurable zones and device settings. |
| Unified Timeline | `/more?view=timeline` organizes source entries into a day feed, newest first. Records with times entirely inside one known visit appear under that visit. The detail row preserves time evidence and links back to the source. |
| Digital Activity | More → Digital Activity: opt-in desktop interval collection, categories, history and device controls. See [implementation](digital-activity-implementation.md). |
| Journal | More → Journal: private entries, references, reusable metrics and prompts. See [Journal](journal-design.md). |
| Analytics | More → Analytics: metric catalog, queries, correlations and discovery. See [semantic analytics](semantic-analytics.md). |
| Goals | `/goals` manages PostgreSQL-backed milestones and body/training goals. |
| Nutrition and Weight | `/nutrition` and `/weight` use account-scoped PostgreSQL records. |
| Settings and administration | The header avatar opens account actions. `/more` hosts centralized Settings and integrations; `/account` links remain compatible. `/admin` manages invitations, module grants and sessions. |

`dacho.me` serves the public profile and published pages. `app.dacho.me` serves the authenticated workspace and PWA. Existing private paths on the public host redirect to the application. `f.dacho.me` delivers files under their existing access rules, and `s.dacho.me` resolves short links. Sign-in uses secure session cookies. Private tools enforce per-account access, and share links can have their own password and expiry rules.

## Repository layout

| Path | Responsibility |
| --- | --- |
| [client/src/features](../client/src/features) | Vue screens for the public site, account, Home, library, Activity, Places, Goals, Nutrition and Body. |
| [server/src/domains](../server/src/domains) | Fastify routes and services grouped by feature. Domain services share PostgreSQL connection and transaction helpers in [shared/postgres.ts](../server/src/shared/postgres.ts). |
| [server/src/hosts](../server/src/hosts) | Routing for the main site, file delivery, short links, and MCP. |
| [server/migrations](../server/migrations) | Ordered, checksummed PostgreSQL schema migrations. |
| [infra](../infra) | Nginx configuration, systemd, and VPS release scripts. |

## Start developing

Use Node.js 22.14 or newer and install the two packages from the repository root.

```bash
npm --prefix server ci
npm --prefix client ci
npm run check
npm run build
```

See the [developer guide](development.md) for local servers, safe test data, and a test map by feature. Repository-specific instructions for coding agents are in [AGENTS.md](../AGENTS.md).

## Release to production

Changes can be made through Codex and committed to GitHub. Pushes to `main` run checks and prepare a release candidate; documentation-only changes are excluded from automatic checks. To publish a tested commit, run:

```bash
gh workflow run release.yml --ref main -f deploy=true
gh run watch
```

The workflow promotes the verified package for the selected commit. The VPS prepares a versioned release, restarts dacho.me, and checks the API and HTTPS site. A failed health check may restore a database-compatible previous application release, not a database snapshot. SQLite-era releases are rejected after the PostgreSQL authority switch. The upgraded VPS promoter automatically applies pending migrations with the separate migration role before promotion; the server independently verifies its packaged migration history at startup.

Secrets live in `/etc/dacho-me.env`. The production PostgreSQL cluster uses a Unix socket without a TCP listener. Uploads and filesystem state live under `/var/lib/dacho-me`; Boostcamp state is in PostgreSQL. The runtime role is separate from the migration role. Legacy snapshots are kept in protected backups, not read by the application. See the [release runbook](../infra/release/README.md) for the one-time sudo bootstrap and recovery paths.

## Integrations

Current implementation and release status: [current status](current-status.md).

**Boostcamp.** Connect the provider in Settings → Integrations → Boostcamp and configure its sync interval. `Sync now` starts a manual run. The native TypeScript adapter retrieves and normalizes provider records; backend-owned PostgreSQL transactions persist workouts and sync state. Review provider and matching issues in the sync diagnostics. See the [Boostcamp runbook](../infra/boostcamp-runbook.md) and [program sync audit](boostcamp-program-sync-audit.md) for active plan versions. Notion is not required. Provider-independent physical activity and the shared integration lifecycle are implemented in [roadmap 13](roadmap/13-provider-adapters-and-physical-activity.md). The API-only Skiline candidate queues initial history discovery on connect, persists per-season progress, and refreshes the current season periodically; the historical upload route is retired. See current release evidence before assuming the candidate is live. The separate [optional Notion adapter](notion-adapter-design.md) is verified in production as a shared MCP Command Inbox. Periodic projections are retired from the released source; account-specific remote cleanup is a separate task. See the [retirement guide](notion-projection-retirement.md), [command reference](notion-command-reference.md) and [optional OAuth onboarding](notion-oauth.md).

**GYMPOD occupancy.** In **Admin → Gym Occupancy**, save the credentials for one GYMPOD membership, choose a studio from the public directory, and enable collection if the membership can access its occupancy. Credentials and member sessions are encrypted in PostgreSQL. The admin screen shows connection status and can reauthenticate. Share a studio with Activity users only where permitted. Each account can choose an available studio or hide its occupancy data on Home. Activity's studio selector does not change the Home preference. Set a preferred bedtime under **Settings → Activity**; visit recommendations consider the next three hours and reserve 90 minutes before bedtime.

Open **Activity → Gym occupancy** (`/training#occupancy`) in the app for three separate views:

| View | Purpose |
| --- | --- |
| Live occupancy | Current percentage, reading freshness, today's observed and predicted occupancy, and a suggested training time. |
| Occupancy history | Select a date to see hourly recorded averages, sample-weighted daily average, peak and quietest hours, sample counts and detailed readings. Tied quietest hours are reported together by count. |
| Forecast performance | Compare recorded occupancy with dacho.me and MySports forecasts at 55 or 175 minutes' lead. Switch between reconstructed and archived model forecasts. Advanced statistics include hourly errors, MAE, RMSE, signed bias and archived model versions. |

Collection and evaluation are independent of page visits:

- **Observations:** the scheduler polls once per studio every five minutes and saves only the current provider reading, deduplicated by poll slot.
- **Provider forecasts:** MySports weekly profiles are archived separately, with hourly snapshots near the target and daily deduplication beyond 36 hours. They act as a fallback until sufficient local coverage is available (six sufficiently covered days within a week).
- **Own model:** uses up to 12 weeks of completed hourly observations, prefers the same weekday and local hour, and falls back to weekday/weekend profiles with at least two prior days. Older readings receive less weight (0.8 per week). A fresh live reading adjusts the baseline, with the correction decaying with a one-hour half-life.
- **Original predictions:** each newly recorded valid poll saves available own-model predictions for the next six hourly targets in `occupancy.model_forecasts`. Each snapshot stores its issue time, target hour, percentage and model version. Duplicate polls do not overwrite snapshots. The schema is managed by versioned SQL migrations; bump `occupancyModelVersion` when changing the model or its parameters.
- **Evaluation:** reconstructed forecasts replay the current algorithm with data available at the historical cutoff. Archived forecasts are immutable original predictions; they are not backfilled. A completed hour needs at least eight readings to count toward error metrics. The reconstructed overview uses up to eight weeks of history; archived comparisons currently report the selected day. Provider comparisons use matching hours only. All errors are in percentage points. The configurable people display is a conversion using the chosen capacity, not a direct count. Manual headcounts are separate observations; see [headcounts](../server/src/domains/occupancy/headcounts.ts) and migrations 0029/0033.

The history export accepts a date range of up to 366 days and includes hourly observations and both supported lead times, independent of the UI selection. Exports of up to 31 days additionally include raw five-minute observations, provider forecast records and original model snapshots. The legacy top-level model fields remain reconstructed; use `comparisons`, `archivedForecasts`, `archivedScores` and `forecastSnapshots` to distinguish the datasets. For larger exports, raw records and full snapshots are omitted; split the range into smaller exports if needed.

Implementation: [occupancy storage](../server/src/domains/occupancy/storage.ts), [forecast algorithm](../server/src/domains/occupancy/forecast.ts), [API routes](../server/src/domains/occupancy/routes.ts), and [history and performance UI](../client/src/features/training/GymOccupancyHistory.vue).

Set `GYMPOD_PUBLIC_FACILITY_GROUP` in the service environment if the public routing identifier changes. The optional CLI probe reads `GYMPOD_USERNAME` and `GYMPOD_PASSWORD` from its own environment and prints only occupancy and status.

**dacho.me MCP.** The Streamable HTTP endpoint is `https://app.dacho.me/mcp`. It uses OAuth authorization code with S256 PKCE and checks the enabled account modules. Use **Account → Connected apps** to revoke a connection. See the [tool catalog, scopes and data limits](mcp-connector.md).

- **Claude:** Add a custom Web connector with the endpoint above and choose **Use Claude’s published identity**.
- **ChatGPT:** Use ChatGPT’s published OAuth identity with client authentication method `none`. Existing connections that use the predefined `dacho-chatgpt` client are also supported.

File access rules still apply after following a short link. OAuth discovery is available at `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server`. The default callback is `https://chatgpt.com/connector_platform_oauth_redirect`. For the predefined client, set `MCP_CHATGPT_REDIRECT_URIS` to a comma-separated list of exact HTTPS URLs to override the callback.

**Nutrition MCP.** Reconnect the same endpoint and grant Nutrition read access for searches and analysis, and Nutrition write access to change food or entries. For clients without a scope field, choose the added Nutrition permissions on the consent screen. The account needs Nutrition access. Neither the server nor the client requires Notion credentials.

Search for a product, then call `log_nutrition` with its food ID and a quantity such as `{ "value": 1, "unit": "l" }`. For an unknown meal, supply `newFood`, choose `source: "estimate"`, and describe assumptions in notes. Quantity estimates have a separate `estimated` flag. Pieces use a stored amount per piece or an explicitly supplied base amount per item. Retrieve a day with `get_nutrition` before using its entries' IDs and revisions to make corrections.

Use a distinct client-generated UUID per booking and reuse it with identical inputs when retrying, preferably with an explicit date. A batch can partially succeed. Retry unconfirmed items with the original ID so a lost response does not trigger a duplicate write. Use the current account/date contract from the tool schema and retain missing macro values as null.

## Internal responsibilities

- Places keeps location tracking and analysis separate from other personal modules. The workspace provides Overview, History, Zones and Settings; date, device, zone and category filters control historical analysis. Inferred and reconstructed visit times are distinguished from confirmed observations.

- Client route metadata lives in `client/src/shared/page.ts`. Navigation, workspace access and expired-session recovery use this registry. Server authorization remains independent.
- `shared/records.ts` defines record dependencies; `api.ts` handles deduplication/cache invalidation; `useRecordRefresh.ts` handles active-view refresh and retained-view freshness. Screens retain their form guards and date selection logic.
- Goals HTTP routes delegate mutations to `goals/commands.ts` and read-only calculations to `goals/service.ts`. Reading the overview does not persist goal changes or change Body targets.
- The Goals scheduler persists calculated baselines and achievement dates, and leaves weight-target ownership in Goals. Body derives its target and milestone context from the same evaluated Goals records; the stored Body target is only a fallback when no weight goal exists. Successful tracking mutations and completed Boostcamp syncs mark it due; it checks every 10 seconds, rechecks unchanged sources every five minutes and retries failures after one minute. PostgreSQL stores the durable goal records; startup schedules eligible accounts for reconciliation. Synchronization errors appear in the overview without preventing reads.
- Files uses a typed controller with separate collection/short-link adapters, presentation helpers, checked DOM contracts and resumable upload transport. Disposal aborts active uploads/listeners and releases preview URLs.

The [historical refactor plan](technical-debt-rework.md) is retained for context. Use the current source, [development guide](development.md) and [roadmap](roadmap/README.md) for new changes.
