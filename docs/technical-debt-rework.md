# Technical debt rework

Scope: preserve existing routes, permissions, records and visual design. No new framework or runtime dependency.

## Implementation order and acceptance

1. Route metadata: one client registry owns route matching, workspace membership, section and module requirements. Session recovery uses the same registry. Cover Goals and legacy/trailing-slash routes.
2. Goals: separate HTTP handlers, performance reads and calculation/persistence services. GET overview remains read-only. Reconcile baselines and achievement dates outside reads, retry failed persistence, keep failures visible, and preserve account isolation. Weight targets have an explicit owner.
3. Refresh: one domain dependency map owns cache invalidation; a shared Vue lifecycle helper refreshes active views and marks retained views dirty. Keep local form guards and date rollover behavior.
4. Files: remove ts-nocheck; type API records and DOM access. Extract presentation and resumable upload concerns without replacing the UI or removing upload capabilities. Clean up requests, listeners and object URLs.
5. Styles: remove structural first-section overrides in favor of explicit section classes. Preserve current spacing across pages.
6. Verification: unknown API requests fail in the Goals browser fixture; regressions cover expired sessions, read-only overview and failed persistence. Update the runbook and run typechecks, model/backend/browser/infra tests and production build.

## Boundaries

- Route registry: client navigation and access metadata, never backend authorization.
- API cache: request deduplication and short-lived snapshots, never page-specific form state.
- Record refresh: view lifecycle and freshness, never business calculations.
- Goals service: calculations and synchronization; routes: authentication, validation and response contracts.
- Notion remains the durable source of goal baselines and achievements.
- Files controller: connect UI events; upload service: transport; presentation: HTML formatting; types: API contract.

Deployment is separate from this refactor's implementation and verification.

## Completed implementation

- Route registry now drives matching, workspace membership, module/admin access, tab section ownership and session recovery. Legacy Account URLs also normalize trailing slashes.
- Goals routes are HTTP adapters. Commands validate/mutate; services read and evaluate; the scheduler persists progress independently and retries failures. Read requests do not change Notion or Body settings.
- Reusable Notion/date/request helpers were extracted from Nutrition. Training analytics and measurement adapters no longer depend on HTTP route modules.
- Home, Nutrition, Body, Activity/Movement, Goals and the Home Goals summary share freshness and lifecycle rules. One dependency map drives both API invalidation and retained-view invalidation; in-flight reads cannot clear newer invalidations.
- Files has no type-check suppression. Its typed controller delegates collections, short links, formatting, DOM contracts and upload transport. Temporary resume failures preserve the existing reservation; resume keys are account-scoped; storage failure does not block uploads.
- Removed the global first-section reset. Authentication/Nutrition explicitly mark flush sections; Body panels own their spacing; Goals no longer compensates for global selectors.
- Goals browser fixtures reject unknown API requests. Added regressions for session expiry, read-only overview, Notion persistence failure/recovery, scheduler retry/restart/races, record dependencies and failed upload resume.

## Local verification

- Production server and client builds; strict server/client typechecks.
- 64 backend tests, 19 client model tests, 6 Boostcamp worker tests, 15 release tests and 1 Shortcut test pass.
- Existing 19 Chromium browser scripts exercised. Layout regressions found during the refactor were corrected and the grid script passes at 320–1600px, including 37 routes/views at both 320px and 1280px.
- Goals screenshots inspected in mobile dark and desktop light appearance; its compact presentation is preserved.
- Local WebKit launch is unavailable because this VPS lacks its native shared libraries. The existing CI installs those dependencies and runs standalone and regular-browser WebKit PWA checks. Physical iPhone behavior is not claimed as locally verified.

No dependency additions, endpoint removals, new native wrapper, destructive data migration or production configuration change.
