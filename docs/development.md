# Development guide

Use Node.js 22.14 or newer. CI uses Node.js 22.14.0 on Ubuntu 24.04. Install dependencies from the repository root.

```bash
npm --prefix server ci
npm --prefix client ci
```

## Start the local workspace

Install Docker with Compose v2 and start the Docker engine. After installing the npm dependencies, run this from the repository root.

```bash
npm run dev
```

Open [localhost:5173/home](http://localhost:5173/home). Sign in with `dev@example.test` and `dacho-local-dev`. The first run downloads PostgreSQL 16, applies the repository migrations, and creates a verified local administrator with synthetic weight history and a Journal entry.

Vite reloads Vue changes in the browser. The Fastify process restarts when compiled TypeScript changes. Restart `npm run dev` after changing migrations, server templates or origin configuration. Vite uses port 5173, Fastify uses port 8787, and PostgreSQL listens on loopback port 55432.

Ctrl+C stops Vite and Fastify. PostgreSQL keeps running with its Docker volume so the next start can reuse your edits and test data. Use `docker compose -f compose.dev.yml stop` to stop it. The launcher stores uploads and its generated signing key under `local-data/dev/`.

Vite forwards browser requests to Fastify on the same origin and strips the `/api` prefix as Nginx does. Local sessions use host-only cookies and check mutation requests against the localhost origin. Email uses the in-memory test transport. Deployment origins come from [the shared origin configuration](../server/config/origins.json). Set `DACHO_APP_ORIGIN` and `DACHO_PUBLIC_ORIGIN` consistently at client build time and server startup if you change them. The file and short-link origin overrides are server-side.

The demo and synced workspaces enable the provider schedulers for Boostcamp, RENPHO, Skiline and MySports, plus the Notion adapter and Command Inbox. Sign in as the local test administrator to configure provider connections, including gym occupancy. Jobs use the connections saved in that workspace. For Notion OAuth or webhook settings, put development credentials in `local-data/dev/adapters.env` or `local-data/dev-sync/adapters.env` and restart the stack. The Notion OAuth callback for this stack is `http://localhost:5173/api/notion-adapter/oauth/callback`. See [Notion OAuth](notion-oauth.md) and [Notion webhooks](notion-webhooks.md) for the corresponding environment variables.

The 2026-12-18 Windows smoke check covered PostgreSQL startup and migration, Chromium sign-in and session persistence, seeded Body and Journal reads, an authenticated Body write, a rejected foreign-origin write, Vue hot reload and a Fastify restart after a TypeScript edit. The PostgreSQL auth security and migration checks and the `public-site-browser.mjs` and `hosts-smoke.mjs` browser jobs also passed locally.

## Sync your production tracker data

```bash
npm run dev:sync -- --ssh <operator-ssh-alias> --account <production-email>
npm run dev -- --synced
```

Use an authorized VPS SSH account with a verified host key, key authentication and permission to run PostgreSQL's `psql` as `postgres` through sudo. Run the command directly in a terminal to answer the VPS sudo password prompt. Automation without a terminal requires noninteractive sudo. The release receiver's deploy key has a forced command for package uploads. The sync runs a read-only PostgreSQL transaction against the VPS's `dacho_me` database on its local socket at port 5434.

The command streams one account's Body, Goals, Activity, Training and Nutrition records into `dacho_dev_sync`. It includes physical activity and Skiline history. The data remains identifiable. Use a private development machine. Production sign-in credentials, keys, sessions, provider connections, uploaded files, Journal, Places and public pages are outside the sync. The synced workspace uses the same local test login as the demo and its own database, signing key and upload directory.

Each successful sync replaces the synced account's records in the covered trackers, including local edits in those trackers. A failed transfer or import leaves the previous tracker snapshot in place. Use plain `npm run dev` for the separate synthetic workspace. Stop a running dev workspace before switching modes so the local ports are available.

The local sync rehearsal used two disposable PostgreSQL databases with synthetic accounts. It covered account filtering, dependent tracker rows, local credentials, a second refresh, rollback after an interrupted export and a real localhost sign-in in synced mode.

## Choose a targeted setup

| What you need | How to run it |
| --- | --- |
| A frontend layout or authenticated UI flow | Use a browser test in `client/tests/`. The runner serves the built client on a loopback port and the tests mock account access, API responses, and external services. |
| A backend route or data change | Start from an existing test in `server/test/`. Tests can inject requests into Fastify with a host header and a temporary database. |
| A standalone API or Vite process | Use `npm --prefix server run dev` with an explicitly configured disposable database and signing secret, or `npm --prefix client run dev` with a compatible API on port 8787. Use the root command for the integrated environment. |

Native provider adapters use Node.js without additional runtime packages. The Windows build has its own pinned Python environment and saves its resolved versions in the CI artifact. The scheduled [dependency review workflow](../.github/workflows/dependency-review.yml) checks the npm lockfiles and Windows build dependencies.

Boostcamp and RENPHO use native TypeScript provider adapters. No Python environment is required for application runtime or provider tests.

## Routes and data ownership

| Area | Source of truth |
| --- | --- |
| Public pages and SEO | `server/src/domains/identity/public-html.ts` and `public-profile-routes.ts` produce the initial response for `dacho.me`. Client pages live in `client/src/features/site/`. Check the [SEO runbook](../infra/PUBLIC-SEO.md) for redirects, canonical URLs, and indexing. |
| Workspace routes and PWA | `client/src/shared/page.ts` holds route metadata. `shared/navigation.ts` and `shared/mobile/` handle navigation and mobile state. PWA assets are in `client/public/`. Keep the five primary tabs and check [the PWA runbook](../infra/pwa-runbook.md) when changing launch, offline, or viewport behavior. |
| Host and permission checks | Nginx configs in `infra/nginx/` define public entry points. Fastify constraints in `server/src/hosts/` route requests to main, integrations, file delivery, and short links. Auth and shared permission helpers are in `server/src/domains/identity/`. |
| Tracking and goals | PostgreSQL stores tracker records and goals. Goals commands perform mutations, services evaluate progress, and the scheduler persists calculated baselines and achievement dates. Body derives its target from Goals when a relevant weight goal exists. |
| Places | `server/src/domains/places/store.ts` handles ingestion and retention. Device operations, zones, and waypoint synchronization live in `devices.ts`, `zones.ts`, and `waypoint-sync.ts` and share the account-scoped transaction helper in `transactions.ts`. |
| Fitness media | Body and Activity store associations in PostgreSQL and reuse Library file IDs and bytes. New files are private and permanent. A photo owner can enable Library sharing explicitly. Recording owners can publish a revocable lift link with a snapshot of the details they approve. Its public player uses the existing file host and leaves the Library file private. PostgreSQL foreign keys clean up associations when files or accounts are deleted, and sharing triggers continue to protect attached files if an application release rolls back. |
| Cross-page refresh | `client/src/shared/records.ts` defines record dependencies. `api.ts` deduplicates reads and invalidates caches. `useRecordRefresh.ts` refreshes active and retained views. |
| MCP | `server/src/hosts/integrations.ts` registers the endpoints. Tool contracts, OAuth, and the adapters to tracker services are in `server/src/domains/integrations/`. See the [connector reference](mcp-connector.md) for exposed tools and scopes. |
| Release workflow | `.github/workflows/release.yml` validates and packages releases. The [production runbook](../infra/release/README.md) covers promotion and rollback. |

Home loads widget data and handles record refreshes in `client/src/features/home/useHomeWidgetData.ts`. Digital Activity uses the same evidence, timeline, distribution, and device coverage components in Overview and History. Its page loads the data and owns navigation. `history-range.ts` holds the date range, `activity-model.ts` the category and timeline rules, and each section has its own component. `digital-page.css` is scoped separately by each of them.

## Server conventions

- **Shared helpers:** Parse input with `inputParser` from `server/src/shared/validation.ts` and count days with `shiftDay` from `calendar.ts`. Work out a user's day with `accountTimezone`. Recurring jobs use `startPoller`, and app-only routes use `requireAppHost`.
- **Database connections:** `inTransaction` holds a pooled connection until it returns. Receive request bodies and call other services before opening it. Work that outlives a transaction uses the pool again.
- **Rate limits:** The server only sees the local proxy as the peer. Use `clientAddress` or `accountOrAddress` from `server/src/shared/client-address.ts` as the key.
- **MCP scopes:** `server/src/domains/integrations/scopes.ts` has one rule per scope. A scope without a rule does not compile.
- **Notion Command Inbox:** Declare special handling with the tool through `withInboxPolicy`. Results leave out `notes` unless the tool sets `returnsOwnNotes`.
- **Profile names:** `shared-policies.test.mjs` fails if an application route is not reserved in `profile-slugs.ts`.

## Client conventions

Use the shared helpers before writing a local version:

| Need | Use |
| --- | --- |
| Calendar days, weeks, wall-clock times | `client/src/shared/calendar.ts` |
| Show numbers, days, times | `client/src/shared/format.ts`. Times follow the account calendar, not the device. Pass a zone only if the record has its own. |
| One request at a time with `busy`, `error` and `notice` | `useAction` |
| Text of a caught error | `errorMessage` |
| Copy or download | `clipboard.ts`, `download.ts` |
| Compare search text | `normalizeSearch` |
| Text only for screen readers | the class `visually-hidden` |

**Search palette:** Each module registers its page, sections and German and English synonyms in its own `palette.ts`, and `client/src/features/palette/register.ts` lists the modules. When you add or rename a page or tab, update that file. Permissions come from `page.ts` and `settings.ts`. `client/src/shared/palette.ts` holds ranking, dates and recent pages without any UI. Only page ids and visit counts are stored, per account on the device. `openPalette()` has to run directly in the tap handler, because iPhone Safari opens the keyboard only for a synchronous `focus()`.

Foods in the palette come from `GET /nutrition/foods`, which adds `uses` (30 days) and `portions` (usual amounts from 90 days). `client/src/features/nutrition/log-amount.ts` reads amounts and decides what needs a confirmation. Keep three rules: never preselect between equally good foods or between pieces and grams, never log from a text field, and never assume a piece size. `POST /nutrition/entries` accepts `amountPerPiece` only for a food that has none, and saves it with that food. Retries reuse the `bookingId`.

A typed weight is read by `parseWeight` in `client/src/shared/palette.ts`. It needs a word or a unit, because a bare number could be a date. `client/src/features/weight/log-weight.ts` compares it with the newest entry before it can be saved.

Render with Vue templates, which escape text. ESLint rejects `innerHTML` assignments and new `v-html` uses.

## Choose tests by change

The workspace gets its theme tokens from `client/src/styles/base.css` and uses `mobile.css` for compact spacing at the shell's mobile breakpoint. Common dashboard controls and the stat grid live in `dashboard.css`. Places and Digital Activity import their shared panel, form and list rules from `client/src/shared/tracker-layout.css`. Keep rules specific to a route or component with that feature.

Commands below run from the repository root. Browser tests use the production client build. Install Chromium once with `(cd client && npx playwright install --only-shell chromium)`. The browser runner accepts one or more exact script filenames, or runs the full suite with no arguments.

| Change | Useful checks |
| --- | --- |
| TypeScript, lint and build | `npm run check`, `npm run lint` and `npm run build`. Run `npx prettier --write src` in the package to fix formatting. |
| Backend integration or calculation | `npm --prefix server run build`, then `node --test server/test/nutrition.test.mjs` or the matching test in `server/test/` |
| Client calculations | `npm --prefix client test` |
| Feature UI | `npm --prefix client run build`, then `npm --prefix client run test:browser -- nutrition-smoke.mjs` or the matching script in `client/tests/` |
| Shared layout or PWA | `npm --prefix client run test:browser -- grid-smoke.mjs pwa-smoke.mjs`. With WebKit and host libraries installed, also run `PWA_ENGINE=webkit npm --prefix client run test:browser -- pwa-smoke.mjs`. Set `PWA_STANDALONE=false` for the regular mobile browser variant. |
| Search palette | `npm --prefix client test`, then `npm --prefix client run test:browser -- palette-browser.mjs palette-food-browser.mjs palette-weight-browser.mjs`. `PWA_ENGINE=webkit` works here too. |
| Public profile, routing, or SEO | `npm --prefix client run test:browser -- public-site-browser.mjs hosts-smoke.mjs`. Build both packages for tests that exercise Fastify and the client together. |
| Auth, MCP, or Boostcamp set identity | Build the server, set `DACHO_TEST_POSTGRES_URL` to a disposable PostgreSQL cluster using a role with `CREATEDB`, then run `npm --prefix server run test:postgres`. Run `npm --prefix server run check:postgres-auth` for the migration smoke test. |
| Account deletion, Library privacy, Places or recovery | Use the same disposable PostgreSQL setup. Run `npm --prefix server run test:postgres` for the release suite. The media fixture uses FFmpeg and ExifTool, and the recovery fixture uses PostgreSQL client tools, tar and sha256sum. See [the recovery runbook](../infra/release/recovery.md). |
| Boostcamp and RENPHO adapters | `cd server && node --import ./test/bootstrap.mjs --test test/provider-adapters.test.mjs` after building. |
| Release or site configuration | `python3 -B -m unittest discover -s infra/release -p 'test_*.py'` |

Rebuild the client before browser tests after a frontend change. If a browser test fails before it reaches the page, check the installed Playwright browser and its native libraries, the host header for direct API calls, and whether the preview is serving the expected build.

For layout changes, use representative screenshots with fixture data, including small widths and the themes affected. Browser emulation covers layout and interactions. Verify Safari system behavior such as keyboard, safe-area, and background/resume changes separately on an iPhone when applicable.

### Backend test environment
Run unit tests through `npm --prefix server run test:built` (or `npm --prefix server test` to build first). The Node test runner preloads `server/test/bootstrap.mjs`, which generates a synthetic signing secret before any application imports. For a single test, run `cd server && node --import ./test/bootstrap.mjs --test test/widgets.test.mjs`. Do not add signing-secret setup to individual unit tests or change production config validation. PostgreSQL integration tests continue to use their isolated disposable fixtures.

### CI impact policy
PR-only validation is classified by `infra/release/impact.py` from the actual checked merge parents. Unknown/mixed/shared/security/schema changes fall back to full validation. Every main candidate passes the entire release suite before packaging; a merge whose files are identical to a successful full run from this repository reuses that result and is only built, audited and packaged (see the [release runbook](../infra/release/README.md)). Locally, run the tests affected by a change and leave the full suite to GitHub. The scheduled dependency review still checks npm advisories; release checks perform their own explicit audit for full validation. Superseded check jobs cancel automatically; deployment jobs retain serial, non-cancelling promotion.
