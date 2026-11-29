# dacho.me

One application owns the main site, authentication, private tools, file management, and public delivery metadata. The browser application is a Vue 3 + TypeScript single-page application built by Vite; the backend uses Fastify 5 + strict TypeScript, compiled to native Node.js ESM, with SQLite and Better Auth.

## Architecture

Atlas's **morph** workspace reuses its profile landmarks, calibration, measurement
definitions and Harmony ranges. A private persistent Python worker handles only
deformation; see [setup, geometry contract and tests](worker/README.md).

- `client/src/features/site/` — Vue-rendered public root/vanity profiles, nutrition, and not-found surfaces.
- `client/src/features/account/` — sign-in, invite-only signup, recovery, profile/avatar and session management, plus a separate admin user/invite page.
- `client/src/features/library/` — the private file, collection, short-link, and API-key workspace.
- `client/src/features/atlas/` — the Vue-owned Atlas surface and browser workflow controller.
- `client/src/shared/` — route selection plus typed authentication, domain, and API contracts.
- `client/landmarking/geometry/`, `landmarks/`, and `export/` — framework-independent Atlas geometry, measurement, scoring, Canvas, compatibility, and export code.
- `client/landmarking/data/harmony/` — versioned demographic reference catalogs and profiles. A measurement may define multiple reference ranges.
- `client/landmarking/tests/` — Atlas domain and full browser workflow tests.
- `client/tests/` — browser route and surface smoke tests.
- `server/src/domains/identity/` — Better Auth, email delivery, sessions, profile images, invites, module grants, and account authorization.
- `server/src/domains/library/` — owned files, uploads, collections, links, sharing, and delivery rules.
- `server/src/domains/landmarks/` — owned Atlas projects and images.
- `server/src/domains/media/` — authenticated media normalization shared by Atlas and Library, including HEIC/HEIF conversion.
- `server/server.ts` — Fastify startup, scheduled cleanup, and graceful shutdown.
- `server/src/app.ts` — application factory, errors, and host plugins.
- `server/src/hosts/` — encapsulated Fastify plugins with host constraints for `dacho.me`, `f.dacho.me`, and `s.dacho.me`.
- `server/dist/` — generated ESM, the HEIC worker, source maps, and delivery templates; never edit directly.
- `server/src/shared/` — typed configuration/models, database bootstrap, validation schemas, streaming delivery, errors, and cryptography.
- `infra/` — Nginx, systemd, and deployment files.

Vue owns route selection, page composition, lifecycle, and application UI. Atlas calculation/export modules do not import Vue and retain the existing project schema, so saved projects remain compatible. The Vite build emits static assets only; there is no SSR runtime.

Host responsibilities are unchanged:

- `dacho.me` serves the Vite frontend and authenticated application APIs.
- `f.dacho.me` delivers files according to their resource visibility.
- `s.dacho.me` resolves public short links.

Fastify owns routing, parsing, validation, errors, and streamed responses. Domain services retain ownership, storage, quota, collection, and media rules. Authentication hooks run before upload bodies are consumed. Management JSON uses bounded parsing and runtime schemas; multipart and binary uploads retain bounded streaming to disk with backpressure. Downloads and ZIP archives stream through Fastify. HEIC decoding remains a size-limited worker operation; FFmpeg and ExifTool still process filesystem-backed media.

All database access, including Better Auth, uses one `better-sqlite3` connection with WAL and foreign keys enabled. The existing `media.sqlite` file, tables, ownership migration, project JSON, and stored files remain compatible; this transport migration requires no data export/import.

## Authentication and ownership

Better Auth is the only account and session authority. It stores server-side sessions and issues HttpOnly, Secure cookies. Email/password accounts require verification and a valid invite. Password reset, session listing/revocation, sign-out everywhere, profile details, and avatar upload are available on `/account`; user-owned API keys remain in Library.

The primary admin account owns `/`. Other users may claim one unique, case-insensitive `/{name}` address from `/account`; reserved application paths cannot be claimed. A public profile contains only its display name, bio, chosen social links, website, and avatar—never email, sessions, or module grants. The old homepage bio and social links are seeded once into the root owner's editable profile when the name matches the configured admin name. Public profile URLs render through the same static Vue build, backed by read-only Fastify profile endpoints. The avatar also has a public, profile-scoped delivery endpoint once a public profile is available.

Admins use `/admin` to issue/revoke expiring, usage-limited invites, choose Files and Atlas access at invite creation, change a user's module grants, and revoke a user's sessions. New accounts inherit their invite's grants. Existing accounts retain both modules through a one-time schema migration; admins always have both. An absent grant record denies access rather than granting it. Fastify checks grants on every Files/Atlas management and upload route, including API-key uploads, and the file-delivery origin only treats an owner as authenticated for private media while Files access is enabled. Nginx additionally gates the private module pages. Public and explicitly shared file links keep their existing visibility rules.

All files, pending uploads, collections, short links, and Atlas projects have a `user_id`. Existing rows are assigned once to the configured admin account during migration. Obsolete device identity records and ownership columns are removed rather than retained as fallback authentication. The initial migrated admin uses password reset by email to establish a credential.

Public file and collection URLs continue to follow each resource's visibility. Private resources require the owner's active Better Auth session. Protected shares use a separate resource-scoped viewer grant after password verification.

## Local development

Use Node.js 22.14+ and install FFmpeg and ExifTool for media processing. Configure `BETTER_AUTH_SECRET` (at least 32 characters), `UPLOAD_DIR` (for example a directory under `local-data/`), and the existing admin/Mailgun settings before starting the API. Backend tests create isolated temporary databases and files.

Run the API and Vite development server in separate terminals:

```bash
npm --prefix server install
npm --prefix server run dev
```

```bash
npm --prefix client install
npm --prefix client run dev
```

The server development command compiles once, then watches TypeScript and restarts the compiled server on changes. Vite proxies `/api` and `/auth` to port 8787; host routing expects the production host names. Authentication retains Secure cookies and trusted HTTPS origins, so authenticated local browser workflows require a local HTTPS proxy using those names. Direct API checks can set `Host: dacho.me`, `f.dacho.me`, or `s.dacho.me` as appropriate. Direct visits to `/`, `/{name}`, `/nutrition`, `/sign-in`, `/account`, `/admin`, `/files`, and `/landmarking/:slug` are resolved by the same frontend entry point.

## Build and verify

```bash
npm run build
npm run check
npm test
```

`npm --prefix server run build` cleans and compiles `server/dist/` and copies its templates. `npm --prefix server start` runs that production artifact. Backend tests cover authentication, ownership, Atlas persistence, streamed uploads/downloads, byte ranges and HEAD, ZIPs, protected shares, host isolation, short links, and FFmpeg/ExifTool processing.

For browser workflows, start the production preview and then run the browser suite:

```bash
npm --prefix client run preview -- --port 8097
npm --prefix client run test:browser
```

The browser suite expects Playwright Chromium to be installed. `FRONTEND_TEST_URL` and `LANDMARKING_TEST_URL` can point the two smoke tests at another local build.

## Production deploy

```bash
sudo bash /home/niki/apps/dacho-me/infra/deploy.sh
```

Deployment installs dependencies from both lockfiles and builds the TypeScript server and Vite frontend before replacing installed assets. It installs `server/dist/` with production dependencies under `/opt/dacho-me`, copies `client/dist/` into `/var/www/dacho.me`, and restarts systemd with `dist/server.js`. Nginx retains private-page authentication gates and proxies the same API and delivery paths to Fastify on `127.0.0.1:8787`. The separate `f.dacho.me` delivery origin and its response policy are unchanged.

The deploy script prompts for the admin email and missing Mailgun API settings, writes them to root-only `/etc/dacho-me.env`, moves existing media data once to `/var/lib/dacho-me`, installs the server under `/opt/dacho-me`, and starts `dacho-me.service`. Configure a least-privilege Mailgun domain sending key, verified sending domain, From address, and the domain's US or EU region.

## ChatGPT Library plugin (MCP)

The backend exposes a stateless Streamable HTTP MCP endpoint at
`https://dacho.me/mcp`, using the official TypeScript MCP SDK. Its first version
provides these tools:

| Tool | Scope | Behavior |
| --- | --- | --- |
| `search_files` | `files:read` | Search owned, unexpired files by literal filename substring, type, visibility, and upload date. |
| `get_file` | `files:read` | Read one owned file's metadata and existing links. |
| `list_collections` | `collections:read` | Browse owned collections with file counts. |
| `get_collection` | `collections:read` | Browse a collection's file metadata. |
| `create_short_link` | `links:write` | Create a public redirect using the existing URL, slug, and expiry validation. |

Search and collection pages default to 20 items, allow at most 50, and return
`nextOffset` for pagination. Dates in results are Unix milliseconds; search date
filters use ISO 8601 timestamps with a timezone. Search matches metadata only;
this version does not retrieve or summarize file contents. Private file links
still require the owner's browser session, and protected links retain their
password checks. Short-link creation does not change the target's visibility.
It is not idempotent: avoid retrying successful calls; a supplied custom slug
will conflict instead of creating another link.

### Connect ChatGPT

1. Deploy the server, frontend, and Nginx configuration together using the normal
   deployment procedure. The migration creates only new integration tables.
2. In ChatGPT's plugin/developer connection settings, add the MCP URL
   `https://dacho.me/mcp` and select OAuth with a **predefined public client**.
   Use client ID **`dacho-chatgpt`**, authentication method **`none`**, and no
   client secret. This server does not offer dynamic client registration or CIMD.
3. Confirm the callback URL shown by ChatGPT. The default exact allowlist entry
   is `https://chatgpt.com/connector_platform_oauth_redirect`. If ChatGPT shows a
   different production callback, set `MCP_CHATGPT_REDIRECT_URIS` in
   `/etc/dacho-me.env` to that exact HTTPS URL and restart the service. Multiple
   entries may be comma-separated; wildcards are not supported. Deployment
   preserves this optional setting.
4. Sign in to dacho.me and approve the listed permissions. Files access must be
   enabled on the account. Invoke the plugin and try “Find my screenshots” or
   “Create a short link to https://example.com”.

Discovery documents are available at
`/.well-known/oauth-protected-resource/mcp` (also at the root metadata path) and
`/.well-known/oauth-authorization-server`. Authorization uses `/oauth/authorize`,
token exchange uses `/oauth/token`, and token revocation uses `/oauth/revoke`.
The OAuth resource/audience is exactly `https://dacho.me/mcp`; clients must send
it on authorization and token requests. The flow requires authorization code +
S256 PKCE, returns issuer identification, and accepts form-encoded token
requests. Client credentials and implicit grants are not supported.

Access tokens last one hour. Rotating refresh tokens last for the connection's
30-day lifetime; reuse of a consumed refresh token revokes that connection.
Only token hashes are stored. Connections are independent of browser sessions:
use **Account → Connected apps → Manage connections** to revoke access, or visit
`/oauth/connections`. Removing Files access immediately blocks all MCP tools and
token refresh. Consent requests are single-use, expire after ten minutes, and
are bound to the approving browser session. Authorization codes expire after
one minute and are single-use. MCP never accepts browser cookies or upload API
keys as authorization. Existing browser routes keep their origin/session checks.

Nginx proxies `/mcp`, `/oauth/`, and the OAuth discovery paths separately from the
SPA. These endpoints have bounded bodies and a 120-request/minute/IP rate limit.
As with the existing authentication service, the trusted Nginx proxy overwrites
`X-Real-IP`; keep the backend bound to loopback. No OpenAI API key is required.

Run `npm --prefix server test` for the OAuth/tool integration tests alongside the
existing authentication and media tests. The tests use temporary databases and
never contact ChatGPT. A live account-linking smoke test in ChatGPT is still
required after deployment.

Protocol references: [OpenAI MCP server guide](https://developers.openai.com/plugins/build/mcp-server),
[OAuth authentication](https://developers.openai.com/plugins/build/auth), and
[plugin connection quickstart](https://developers.openai.com/plugins/quickstart).

Admin uploads on `/files` accept up to 10 GB per file and default to 48-hour expiry. Choose 7 days, 30 days, or Never at upload, or select files in the library and use Set expiry to extend retention. Non-admin upload limits and defaults are unchanged. The browser uses resumable 8 MB chunks; global storage quota and free-space safeguards still apply.
