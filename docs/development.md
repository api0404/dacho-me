# Development guide

Use Node.js 22.14 or newer. CI uses Node.js 22.14.0 on Ubuntu 24.04. Install dependencies from the repository root.

```bash
npm --prefix server ci
npm --prefix client ci
```

## Choose a local setup

| What you need | How to run it |
| --- | --- |
| A frontend layout or authenticated UI flow | Use a browser test in `client/tests/`. The runner serves the built client on a loopback port and the tests mock account access, API responses, and external services. |
| A backend route or data change | Start from an existing test in `server/test/`. Tests can inject requests into Fastify with a host header and a temporary database. |
| Client hot reload or a standalone API process | Run the development servers below. For end-to-end authentication, use a local HTTPS proxy for the configured hosts. |

Create an empty local PostgreSQL database and set `DATABASE_URL` to a role that can create its schemas. From the repository root, configure the local upload directory and apply migrations before starting the API.

```bash
export BETTER_AUTH_SECRET="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
export UPLOAD_DIR="$PWD/local-data/uploads"
export EMAIL_TRANSPORT=test
export DATABASE_URL="postgresql://localhost/dacho_dev"
npm --prefix server run migrate:postgres
npm --prefix server run dev
```

The API listens on `127.0.0.1:8787`. Test it from a second terminal with `curl --fail -H 'Host: dacho.me' http://127.0.0.1:8787/health`. The app stores records in PostgreSQL and stages pending uploads alongside the uploads directory. Keep the same local `BETTER_AUTH_SECRET` when reusing local data with saved integration credentials. The test email transport keeps messages in process memory.

Run `npm --prefix client run dev` for Vite. Its proxy forwards API, auth, and integration paths to port 8787. Host-constrained routes, trusted origins, and secure auth cookies still apply. Use the mocked browser tests for workspace UI work without configured HTTPS hostnames.

The worker requirements pin runtime packages for Python 3.12 and pin the Boostcamp Git dependency to a commit. Run `python -m pip check` in the worker venv after installation. The Windows build has its own pinned Python environment and saves its resolved versions in the CI artifact. The scheduled [dependency review workflow](../.github/workflows/dependency-review.yml) checks the npm lockfiles and pinned PyPI dependencies.

To run the Boostcamp worker separately, create a Python environment with `python3 -m venv local-data/boostcamp-venv` and install `worker/boostcamp-requirements.txt`. A server started from the local build uses the worker environment at `server/dist/worker/.boostcamp-venv`. Create that environment after building because the build replaces `server/dist`. See the [Boostcamp runbook](../infra/boostcamp-runbook.md) for provider configuration and [the CI check script](../infra/release/check.sh) for Linux media and Python dependencies.

## Routes and data ownership

| Area | Source of truth |
| --- | --- |
| Public pages and SEO | `server/src/domains/identity/public-html.ts` and `public-profile-routes.ts` produce the initial response for `dacho.me`. Client pages live in `client/src/features/site/`. Check the [SEO runbook](../infra/PUBLIC-SEO.md) for redirects, canonical URLs, and indexing. |
| Workspace routes and PWA | `client/src/shared/page.ts` holds route metadata. `shared/navigation.ts` and `shared/mobile/` handle navigation and mobile state. PWA assets are in `client/public/`. Keep the five primary tabs and check [the PWA runbook](../infra/pwa-runbook.md) when changing launch, offline, or viewport behavior. |
| Host and permission checks | Nginx configs in `infra/nginx/` define public entry points. Fastify constraints in `server/src/hosts/` route requests to main, integrations, file delivery, and short links. Auth and shared permission helpers are in `server/src/domains/identity/`. |
| Tracking and goals | PostgreSQL stores tracker records and goals. Goals commands perform mutations, services evaluate progress, and the scheduler persists calculated baselines and achievement dates. Body derives its target from Goals when a relevant weight goal exists. |
| Fitness media | Body and Activity store associations in PostgreSQL and reuse Library file IDs and bytes. New files are private and permanent. A photo owner can enable Library sharing explicitly. Recording owners can publish a revocable lift link with a snapshot of the details they approve. Its public player uses the existing file host and leaves the Library file private. PostgreSQL foreign keys clean up associations when files or accounts are deleted, and sharing triggers continue to protect attached files if an application release rolls back. |
| Cross-page refresh | `client/src/shared/records.ts` defines record dependencies. `api.ts` deduplicates reads and invalidates caches. `useRecordRefresh.ts` refreshes active and retained views. |
| MCP | `server/src/hosts/integrations.ts` registers the endpoints. Tool contracts, OAuth, and the adapters to tracker services are in `server/src/domains/integrations/`. See the [connector reference](mcp-connector.md) for exposed tools and scopes. |
| Release workflow | `.github/workflows/release.yml` validates and packages releases. The [production runbook](../infra/release/README.md) covers promotion and rollback. |

## Choose tests by change

Commands below run from the repository root. Browser tests use the production client build. Install Chromium once with `(cd client && npx playwright install --only-shell chromium)`. The browser runner accepts one or more exact script filenames, or runs the full suite with no arguments.

| Change | Useful checks |
| --- | --- |
| TypeScript and build | `npm run check` and `npm run build` |
| Backend integration or calculation | `npm --prefix server run build`, then `node --test server/test/nutrition.test.mjs` or the matching test in `server/test/` |
| Client calculations | `npm --prefix client test` |
| Feature UI | `npm --prefix client run build`, then `npm --prefix client run test:browser -- nutrition-smoke.mjs` or the matching script in `client/tests/` |
| Shared layout or PWA | `npm --prefix client run test:browser -- grid-smoke.mjs pwa-smoke.mjs`. With WebKit and host libraries installed, also run `PWA_ENGINE=webkit npm --prefix client run test:browser -- pwa-smoke.mjs`. Set `PWA_STANDALONE=false` for the regular mobile browser variant. |
| Public profile, routing, or SEO | `npm --prefix client run test:browser -- public-site-browser.mjs hosts-smoke.mjs`. Build both packages for tests that exercise Fastify and the client together. |
| Auth, MCP, or Boostcamp set identity | Build the server, set `DACHO_TEST_POSTGRES_URL` to a disposable PostgreSQL cluster using a role with `CREATEDB`, then run `npm --prefix server run test:postgres`. Run `npm --prefix server run check:postgres-auth` for the migration smoke test. |
| Account deletion, Library privacy, Places or recovery | Use the same disposable PostgreSQL setup. Run `npm --prefix server run test:postgres` for the release suite. The media fixture uses FFmpeg and ExifTool, and the recovery fixture uses PostgreSQL client tools, tar and sha256sum. See [the recovery runbook](../infra/release/recovery.md). |
| Boostcamp worker | With dependencies installed, run `(cd worker && ../local-data/boostcamp-venv/bin/python -B -m unittest discover -s tests -p 'test_*.py')`. |
| Release or site configuration | `python3 -B -m unittest discover -s infra/release -p 'test_*.py'` |

Rebuild the client before browser tests after a frontend change. If a browser test fails before it reaches the page, check the installed Playwright browser and its native libraries, the host header for direct API calls, and whether the preview is serving the expected build.

For layout changes, use representative screenshots with fixture data, including small widths and the themes affected. Browser emulation covers layout and interactions. Verify Safari system behavior such as keyboard, safe-area, and background/resume changes separately on an iPhone when applicable.

### Backend test environment
Run unit tests through `npm --prefix server run test:built` (or `npm --prefix server test` to build first). The Node test runner preloads `server/test/bootstrap.mjs`, which generates a synthetic signing secret before any application imports. For a single test, run `cd server && node --import ./test/bootstrap.mjs --test test/widgets.test.mjs`. Do not add signing-secret setup to individual unit tests or change production config validation. PostgreSQL integration tests continue to use their isolated disposable fixtures.
