# iOS Widgets — Scriptable integration

Status: Nutrition MVP implementation candidate; device acceptance pending. PostgreSQL is authoritative. Historical proposed SQLite/Notion details below are superseded by the implementation checkpoint in roadmap/10-ios-widgets-mvp.md.

Nutrition setup: Settings → Integrations → iOS Widgets. Create a 90-day Nutrition-only token, import the downloadable script, configure it in Scriptable, then select it in a small or medium Home Screen widget. No local nutrition cache is used in this initial pilot.

## Goal

Expose selected dacho.me data as native iOS Home Screen widgets without maintaining a Swift application, requiring an Apple Developer membership or relying on a PWA to provide WidgetKit extensions. Scriptable is the initial client; the same read API may later serve other clients. Preserve the existing web app and all existing data sources.

## Product experience

Add **Settings → Connected services → iOS Widgets** (`/more?settings=widgets`) using the existing settings navigation, lazy-loaded detail view, account grants, and English UI labels. Show a catalog of available widgets with descriptions, supported sizes, previews, version, download and setup instructions. Show only modules the account can access.

Offer self-contained, ready-to-import Scriptable scripts, generated from shared source code at build time (no Node.js runtime dependencies on iOS). Provide a tested Scriptable export format if supported by the installed app, with plain .js download and copyable source as fallback. Verify the Files/share-sheet import flow on a real iPhone; do not assume tapping a web download installs a widget. Never embed credentials or personal data in downloadable scripts.

Setup: install Scriptable, import a script, run it once in the app, enter a widget token through a secure input, preview, then add a Scriptable widget to the Home Screen and choose the script. Store credentials in Scriptable Keychain; subsequent scripts may reuse an explicitly selected account/device credential. Support a setup/reset action when run interactively. Widgets must never prompt for input in background execution. Tapping the widget opens the matching authenticated dacho.me route; test installed-PWA versus Safari behavior and document the limitation.

## Widget catalog

| Widget | Small | Medium / Large | Data source / destination |
| --- | --- | --- | --- |
| Nutrition | Calories, progress, remaining | Protein/carbs/fat progress, daily summary, optional recent food | Nutrition service; /nutrition#today |
| Body | Latest weight, 7-day trend | Sparkline, average, weight goal and gap, projected date if available | Weight + evaluated Goals; /weight |
| Gym Occupancy | Observed occupancy, age | Observed value, upcoming forecast, preferred visit window | Occupancy service; /training#occupancy |
| Training | Weekly completed sessions | Session history, program context, latest PR if already available | Training service; /training#sessions |
| Movement | Today's steps | Hourly trend, weekly average | Activity service; /training#movement |
| Goals | Selected goal progress | Milestone deadline, progress, remaining gap | Goals read service; /goals |
| Places | Time spent at selected zone or today's summary | Time distribution, recent visits, mobility totals | Places analytics; /places |
| Daily overview | Optional compact summary | Combined selected metrics from authorized modules | Existing Home read model; /home |

Start with Nutrition, Body and Gym Occupancy; expand after validating the API, import and refresh behavior. Do not infer the next workout or a PR where no authoritative data exists. Do not fabricate values from absent sources. Offer Lock Screen accessory formats only for families actually supported by the installed Scriptable/iOS versions; hide sensitive details by default and require explicit opt-in for sensitive widgets such as Places. Document that Home Screen and Lock Screen widgets can be visible to others. A medium/large layout must add useful context rather than merely scaling the small layout.

## Architecture and migration boundary

```text
Notion tracker sources / SQLite records / existing external integrations
                         |
             existing account-scoped domain services
                         |
              widget read-model adapters
                         |
             versioned HTTP JSON contract
                         |
              Scriptable scripts + cache
```

Implement in the current Fastify backend under a dedicated widgets domain, e.g. `server/src/domains/widgets/`; register explicit routes in the app host. Reuse existing domain calculations, permission checks, dates, source-selection rules and caches. No direct Notion requests from Scriptable, direct database access from clients, SQL-shaped DTOs, scraping HTML, or duplicate analytics. Adapter functions receive an authorized account ID, return minimal stable presentation-neutral DTOs, and handle unconfigured or unavailable sources. Existing integrations and SQLite are sufficient before the migration.

Keep widget credential storage behind a small repository interface; use the existing SQLite migration conventions now and include that table in the later PostgreSQL migration. Preserve token hashes, identifiers, grants and revocations during migration. Do not introduce a second tracker data store or new materialized views solely for this feature. When tracker storage moves to PostgreSQL, replace internal source implementations, not the widget contract. Add contract fixtures which pass against both storage paths once available.

## HTTP API (proposed)

- `GET /api/widgets/v1/nutrition`
- `GET /api/widgets/v1/body`
- `GET /api/widgets/v1/occupancy`
- `GET /api/widgets/v1/training`
- `GET /api/widgets/v1/movement`
- `GET /api/widgets/v1/goals`
- `GET /api/widgets/v1/places`
- `GET /api/widgets/v1/overview` (optional; only authorized sections)

Use a fixed schema per endpoint, runtime validation and explicit units. Example Nutrition response (illustrative, not live data):

```json
{
  "schemaVersion": 1,
  "date": "2026-12-08",
  "timezone": "Europe/Vienna",
  "generatedAt": "2026-12-08T18:55:00Z",
  "observedAt": "2026-12-08T18:50:00Z",
  "status": "ok",
  "data": {
    "energy": { "consumed": 3240, "target": 4250, "unit": "kcal" },
    "protein": { "consumed": 154, "target": 180, "unit": "g" },
    "carbs": { "consumed": 390, "target": 579, "unit": "g" },
    "fat": { "consumed": 118, "target": 135, "unit": "g" }
  }
}
```

These example targets are illustrative, not a prescribed or internally balanced macro plan. Use actual account targets. Distinguish zero from null, observed from forecast, and last measurement from response-generation time. Use explicit status for unconfigured, empty, partial and temporarily unavailable sources; do not display fabricated zeros. Keep date boundaries consistent with existing domain semantics (including Activity source timezone). Limit time-series points and optional fields. Return 401 for invalid/revoked/expired tokens, 403 for denied scope/module, 429 with Retry-After for rate limits, and appropriate 5xx for service failures. Private responses must not be cached by shared proxies; use Cache-Control: private, no-store. Never put tokens in URLs.

## Authentication and account isolation

Use dedicated read-only, high-entropy opaque bearer tokens for widgets, not existing upload/API keys, Notion credentials, unrestricted MCP tokens or browser cookies. Browser-session-only management endpoints for creation/list/revoke/rotation; follow current origin/CSRF protections. Token creation shows the secret once. Store only a cryptographic digest (or keyed HMAC), token ID/prefix, owner ID, device label, scopes, created/expiry/revocation timestamps and rate-limited last-used metadata. Use secure randomness and constant-time secret verification where applicable. No raw secrets in logs or analytics. Require HTTPS.

Example scopes: `widgets:nutrition`, `widgets:body`, `widgets:occupancy`, `widgets:training`, `widgets:movement`, `widgets:goals`, `widgets:places`. Validate BOTH token scope and current account module grant on every call; apply any studio sharing restrictions, goal source permissions and account ownership. Overview must compose only authorized sections. No caller-supplied user IDs. Token principals must not be accepted by unrelated browser, admin, upload, OAuth or mutation routes. Revoke/delete on account deletion and support per-device expiry/rotation. A widget token cannot write tracker data.

## Script implementation

Suggested layout: `widgets/scriptable/src/` (shared API, cache, formatting, theme and renderer utilities plus widget entry points), build output self-contained .js scripts, documented install guide and contract fixtures. Reuse the repository's existing build/test conventions; do not ship a new web dependency unless required.

Use Scriptable ListWidget, Request, Keychain, config.widgetFamily, Color.dynamic and DrawContext as appropriate. Render supported families separately; use SF Symbols or simple native shapes. Set widget.url to a fixed allowlisted app.dacho.me route, never to a token-bearing URL. Follow the existing light/dark CSS tokens from `client/src/styles/base.css`: light bg #fff, panel #f7f8fa, text #191b20, muted #4f5662, line #d9dde3, success #26643d, training accent #285ba4; dark bg #0f1011, panel #151617, text #ececed, muted #9b9b9f, line #242528. Keep typography compact, tabular numbers, restrained charts, clear hierarchy and adequate contrast. Respect system appearance, tinted/accessory rendering, and widget size.

Use short request timeouts, bounded payloads and a small account/device-scoped local cache (not iCloud). Cache only minimal display DTOs, never credentials. Consider disabling Places caching or using a very short expiry for sensitive content. Clear cached data on reset, explicit 401/403 or account change; offline revocation cannot erase already displayed OS snapshots, so enforce short cache expiry and label old data. On network/temporary failure show last valid data with timestamp and stale indication within a bounded age; otherwise show a useful unavailable state. Respect 429 Retry-After; no retry loops in widget execution.

Use refreshAfterDate as an earliest desired refresh, NOT a guaranteed interval. Suggested starting preferences: Gym Occupancy 15–30 minutes, Nutrition/Movement 30–60 minutes, Body/Training/Goals 1–3 hours, Places 30–60 minutes. iOS controls scheduling, so even these are not guaranteed. The server's existing five-minute occupancy collection remains independent. Always label the observed timestamp and keep observed/forecast distinguishable. Never present a stale reading as live. Scripts should share the same small upstream caches and avoid per-widget heavyweight queries or forcing Boostcamp sync.

Provide manual refresh/preview when the script is opened interactively. Support versioned, reproducible downloads and a release manifest with script version and minimum API version; updates should be explicit re-imports initially. Avoid fetching/evaluating arbitrary remote JavaScript or silent self-updates. Validate downloaded scripts contain no tokens and serve safe content disposition.

## Implementation stages (Codex)

1. Audit existing domain read services, module grants, settings patterns, host routing, account deletion and current migration plan. Freeze v1 DTOs and fixtures. Confirm installed Scriptable version/import formats and supported families. No PostgreSQL prerequisite.
2. Implement token repository, SQLite migration, browser-only management and widget-only authentication, scopes, rate limiting, module checks, deletion and tests.
3. Implement Nutrition, Body and Gym Occupancy adapters and API contract tests; measure request cost and cache behavior. Keep the existing web app outputs unchanged.
4. Build shared Scriptable runtime, three widget scripts, small/medium/large layouts, setup, preview, cache and error states. Test actual iPhone import, Keychain reuse, system themes, deep links, offline and stale states.
5. Add Settings catalog, token management, downloadable scripts, setup guide, script manifest and previews. Then extend to Training, Movement, Goals, Places and optionally Daily overview.
6. Verify multi-tenant access, permission revocation, source failures, performance and migration compatibility. Deploy via existing release process only after checks pass.

## Acceptance criteria

- A user can download/import a script, authenticate once, and see their real data without copying source manually in the normal supported import flow.
- Scripts render usable layouts in supported sizes, handle missing data, respect light/dark appearance and show update time; no promise of realtime updates.
- No credentials in script downloads, URL parameters, logs, shared caches or widget text. Cross-account reads, disabled modules, expired/revoked tokens, and attempts to use widget tokens on write/admin endpoints fail.
- Browser token controls require an authenticated account; account deletion cleans up credentials.
- No duplicated tracker calculations; current Notion/SQLite operation remains functional. Stable DTOs and regression tests survive the PostgreSQL migration.
- Existing build/tests and mobile settings behavior remain intact; documentation-only commits should not trigger application builds under the existing CI policy.

## References

- Scriptable API: https://docs.scriptable.app/listwidget/ , https://docs.scriptable.app/request/ , https://docs.scriptable.app/keychain/ , https://docs.scriptable.app/config/
- Existing implementation: `client/src/features/settings/SettingsPage.vue`, `client/src/styles/base.css`, `server/src/hosts/main.ts`, `server/src/domains/identity/authorization.ts`, `docs/mcp-connector.md`, `docs/migration/`.

## Current library and development workflow
The admin-only Widget Studio library supports bundled Nutrition and custom scripts with named, stable `custom-…` IDs. Each widget has isolated immutable drafts and an explicit development publication. The per-widget Development loader is downloaded from Settings; local consent and server-side device opt-in are required, and no cached executable source is used after a fetch failure. Custom entries have no stable data adapter or additional token scope by default. See the [MVP checkpoint](roadmap/10-ios-widgets-mvp.md#widget-library-extension) for the current candidate contracts and verification boundaries.

## Shared stylesheet
`server/templates/widgets/WidgetUI.js` is the canonical JavaScript design system. Scriptable does not render CSS. Use WidgetUI.theme, space, text, base, header, hero, metric, progress, refresh and state. Use the current Scriptable native progress and interactive stack APIs (Scriptable 1.8 or newer); no legacy drawing fallback. The stable Nutrition download and custom starter are self-contained compositions. A draft beginning with `// @dacho-widget-ui` embeds the stylesheet when validated and saved; stored versions are immutable and existing standalone scripts are unaffected. The admin Studio and MCP tool `get_widget_stylesheet` expose the source and marker. No executable dependency is fetched separately at widget runtime. A stylesheet change affects newly composed versions, not already published snapshots.

## Additional bundled widgets
Gym Occupancy, Next Workout and Body Weight use their own read-only API scopes and data routes. Each requires a separate widget token and, for development loaders, explicit device opt-in. Gym uses the selected studio, fresh adaptive headcount and labeled provider/model forecasts; stale readings are not shown as current. Next Workout uses the exact provider day of the current imported Boostcamp week, not a calendar date. Body Weight uses the existing daily median, rolling trend, weekly-rate calculation and goal service. The scripts share WidgetUI and its common authenticated runtime. Small and medium layouts are supported; device verification remains pending.
