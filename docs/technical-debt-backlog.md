# Technical debt backlog

**Audit date:** 2026-12-07  
**Audited revision:** `759e72bdedc8170c8e1b6c19816532eafd7a59c3`  
**Status:** Open implementation backlog, not a claim that every item is a production defect.

This consolidates the Places redesign follow-up and the repository-wide technical debt audit. It supersedes neither the historical [technical debt rework](technical-debt-rework.md) nor the existing product documentation. The audit covered the complete Git tree (502 entries, including directories) and targeted source inspection, not an exhaustive line-by-line review, security assessment, production load test or VPS inspection.

## Working rules

- P0: verify before risky releases; potential data-loss or correctness blocker. P1: high-value near-term fix. P2: planned improvement. P3: opportunistic cleanup or research.
- IDs are stable. Work on one bounded item or closely related group at a time; update this file with status, commit, evidence and remaining limitations.
- Preserve existing records, API compatibility, account isolation, permissions, PWA behavior, accessibility, mobile layouts, user preferences and Notion as the durable source of truth.
- Do not silently enable external location requests for users who explicitly disabled them. Do not send private fixes or credentials to public providers.
- Measure before and after performance changes. Do not weaken tests, skip required checks, or claim production verification from mocked tests.
- Run relevant unit, integration and browser tests, typechecks and production builds. Validate on a physical iPhone when applicable. Deployment is separate.
- Keep architectural rewrites incremental. Avoid unrelated feature additions, unnecessary dependencies and arbitrary component-size targets.

## Prioritized queue

| ID | Priority | Status | Problem / work package | Size |
| --- | --- | --- | --- | --- |
| TD-001 | P0 | Verify | Backup and tested recovery of persistent data | S–M |
| TD-002 | P1 | Verify | Consolidate Places maps on Leaflet | M |
| TD-003 | P1 | Verify | Street map default and privacy-safe preference handling | S–M |
| TD-004 | P1 | Verify | Stale zone address after marker movement | S |
| TD-005 | P1 | Verify | CI dependency installation and caching | S–M |
| TD-006 | P1 | Verify | Parallelize independent browser tests | M |
| TD-007 | P1 | Open | Bound Notion queries and food catalog reads | M |
| TD-008 | P1 | Verify | Fetch Home data only for required cards | M |
| TD-009 | P1 | Open | Compact Home read contracts | M |
| TD-010 | P1 | Open | Deduplicate Places analytics and defer map queries | M |
| TD-011 | P1 | Open | Reduce Places map query and pagination cost | M |
| TD-012 | P1 | Verify | Verify recent Places changes end-to-end | S |
| TD-013 | P2 | Open | Reduce Goals reconciliation and polling overhead | M |
| TD-014 | P2 | Open | Server-side Training history and targeted references | M–L |
| TD-015 | P2 | Open | Bound Body/Weight reads and decouple target lookup | M |
| TD-016 | P2 | Open | Improve Places week/month views | M |
| TD-017 | P2 | Open | Extract Places views and shared lifecycle | M |
| TD-018 | P2 | Open | Dedicated OwnTracks onboarding | M |
| TD-019 | P2 | Verify | Interactive day timeline | M |
| TD-020 | P2 | Verify | Significant-mode visit inference and live freshness | M |
| TD-021 | P2 | Open | Incremental migration of Files UI to Vue | L |
| TD-022 | P2 | Open | Extract Nutrition, Training and Public Pages responsibilities | M–L |
| TD-023 | P2 | Open | Versioned SQLite migrations | M |
| TD-024 | P2 | Partial | Operational readiness and deployment checks | M |
| TD-025 | P2 | Investigate | Local Notion read model feasibility | L |
| TD-026 | P3 | Verify | Zone search, filtering sheet and fullscreen map | S–M |
| TD-027 | P3 | Investigate | Occupancy forecast and aggregation optimization | M |
| TD-028 | P3 | Verify | Duplicate oversized image assets | S |

Sizes: S = small, M = medium, L = large; qualitative scope estimates, not delivery promises. Investigate/Verify items require evidence before an implementation decision. Items of equal priority are ordered by suggested execution sequence, subject to dependencies.

## P0 — Data protection

### TD-001 — Backup and tested recovery of persistent data

**Finding:** No dedicated backup automation was identified in the repository. This does not establish that the VPS lacks backups. Release rollback restores code, not persistent data. SQLite contains account records, Places measurements, upload metadata and integration state that cannot all be recovered from Notion.

**References:** [database.ts](../server/src/shared/database.ts), [release runbook](../infra/release/README.md), [promote.py](../infra/release/promote.py).

- [ ] Inspect existing VPS backup jobs, destinations, retention, permissions and recovery documentation without exposing secrets.
- [ ] Ensure consistent SQLite backups using an appropriate online backup method, and coordinated copies of referenced upload files, relevant worker state and required configuration/key material.
- [ ] Establish encrypted, access-controlled off-host retention and a documented recovery procedure; never commit credentials or production data.
- [ ] Restore to an isolated environment and verify representative account, file and Places records, integration credential recoverability and schema integrity.
- [ ] Record recovery results and agreed RPO/RTO; do not mark complete merely because a backup job exists.

## P1 — High-value fixes

### TD-002 — Consolidate Places maps on Leaflet

**Finding:** The zone editor uses Leaflet while Overview, History and Zones still use a custom SVG/Mercator renderer and gesture handling. The original redesign required one map engine.

**References:** [PlacesMap.vue](../client/src/features/places/PlacesMap.vue), [ZoneEditorMap.vue](../client/src/features/places/ZoneEditorMap.vue), [shared Leaflet foundation](../client/src/features/places/leaflet-map.ts), [street-tiles.ts](../client/src/features/places/street-tiles.ts).

- [x] Use a shared Leaflet foundation for read-only tracks, zone display and editing; remove obsolete renderer/projection code after verifying its consumers. (Implementation on main; CI and physical-device verification pending.)
- [ ] Preserve selection, zoom, panning, viewport requests, zone circles/colors, editing and keyboard/touch access.
- [ ] Reuse the authenticated tile proxy, attribution, privacy controls, and a usable grid fallback; no browser-side disclosure of private fixes.
- [ ] Verify dark/light themes, mobile/desktop layouts, resize, lifecycle cleanup and existing map/browser tests.

### TD-003 — Street map default and privacy-safe preference handling

**Finding:** The fallback setting, insert default and schema default are still off; the requested OSM-first UX was not implemented. Existing documentation explicitly describes the grid as the privacy-preserving default.

**References:** [Places store](../server/src/domains/places/store.ts), [Places schema](../server/src/domains/places/schema.ts), [Places documentation](places.md).

- [ ] Define the new-account default with clear disclosure of tile requests and an accessible opt-out; update settings, defaults and documentation consistently.
- [ ] Preserve existing explicit opt-outs. If old records cannot distinguish default from deliberate opt-out, do not silently migrate them to external requests.
- [ ] Tests cover new accounts, stored on/off settings, upgrades, tile proxy authorization, attribution and offline/grid fallback.

### TD-004 — Stale zone address after marker movement

**Finding:** Selecting a Photon result sets an address; dragging the marker updates coordinates without clearing or revalidating that address. The browser test currently asserts that the old address remains visible after dragging.

**References:** [PlacesZones.vue](../client/src/features/places/PlacesZones.vue), [ZoneEditorMap.vue](../client/src/features/places/ZoneEditorMap.vue), [places-smoke.mjs](../client/tests/places-smoke.mjs).

- [ ] Clear or explicitly mark the selected address stale when coordinates materially change via map, marker or manual entry.
- [ ] Preserve an address if coordinates are unchanged. Do not automatically reverse-geocode private coordinates through a third party.
- [ ] Update regression tests to verify correct persisted address/coordinate pairing and explicit re-selection.

### TD-005 — CI dependency installation and caching

**Finding:** Full validation still installs OS/media packages, Chromium and WebKit dependencies repeatedly and installs Python requirements. A previously observed run spent roughly 4:30 in preparation/install steps. npm caching already exists.

**References:** [check.sh](../infra/release/check.sh), [release.yml](../.github/workflows/release.yml), [worker requirements](../worker/boostcamp-requirements.txt).

- [ ] Record cold/warm timing breakdowns for build, installation, backend, browser and Python checks.
- [ ] Consolidate native package installation. Cache browser downloads with pinned Playwright/OS/architecture keys and Python dependencies with requirements-based keys, or benchmark a compatible pinned CI image.
- [ ] Avoid redundant Chromium installation when the fast Training UI validation path and full checks both run; preserve the release eligibility rules.
- [ ] Demonstrate a measurable reduction in median validation time without missing browser engines, tools or validation coverage. Report cold-cache results separately.

### TD-006 — Parallelize independent browser tests

**Finding:** Browser scripts previously ran serially. Run #230 spent about 146 seconds in Chromium scripts alone; WebKit standalone and regular-browser runs were not reached after a Places timeout. The new bounded queue includes all Chromium scripts plus both WebKit PWA variants; individual runtimes and overall wall time are logged. CI uses an automatic two-to-four-worker limit (three on four CPUs), configurable via `DACHO_BROWSER_WORKERS`; local runs remain serial by default.

**References:** [browser runner](../client/tests/run-browser-tests.mjs), [check.sh](../infra/release/check.sh).

- [ ] Measure per-script runtime; verify shared mock servers, ports, storage, temp files and artifacts are isolated before parallelizing.
- [x] Use bounded concurrency appropriate for runner CPU/memory, preserving both Chromium and WebKit PWA coverage. Scheduler unit tests cover capacity, both engine variants and failure propagation; repeated CI verification remains pending.
- [x] Retain per-test logs, failures, exit codes and preview-server cleanup; report each script's duration. Repeated-run flake verification remains open.
- [ ] Compare wall time and resource usage against a baseline. No hard two-minute target without measurement.

### TD-007 — Bound Notion queries and food catalog reads

**Finding:** Food lookup by search or ID fetches the complete catalog and 30 days of usage; food list reads also retrieve the complete catalog. Weight reads filter dates after fetching all records. Training reads the entire log (see TD-014). The shared Notion client paginates at 100 and schedules requests 355 ms apart.

**References:** [nutrition queries](../server/src/domains/nutrition/queries.ts), [nutrition routes](../server/src/domains/nutrition/routes.ts), [Notion client](../server/src/domains/integrations/notion/client.ts), [weight routes](../server/src/domains/weight/routes.ts).

- [ ] Instrument request counts, returned rows and latency with representative large synthetic catalogs and histories.
- [ ] Push supported filters, explicit date ranges and ID lookups upstream where semantics permit; use bounded, account/source-scoped indexed or cached catalog search when fuzzy matching requires it.
- [ ] Preserve exact normalization, ranking, recent usage, permissions, archived-record handling, uncertainty and incomplete-day semantics.
- [ ] Define freshness/invalidation for both dacho.me writes and external Notion edits, with bounded caches and retry behavior.
- [ ] Tests demonstrate fewer upstream requests for selective reads, identical intended results and no cross-tenant leakage. Do not bypass the production rate limiter.

### TD-008 — Fetch Home data only for required cards

**Finding:** Home loads data according to module permissions, not enabled cards. Hidden cards can still trigger history and analytics requests. Shared dependencies (e.g. Goals) may legitimately require a source even when a related card is hidden.

**References:** [HomePage.vue](../client/src/features/home/HomePage.vue), [Home layout](../client/src/features/home/layout.ts), [Home model](../client/src/features/home/model.ts).

- [ ] Build an explicit dependency map from enabled cards and shared summaries to required reads, distinct from permission checks.
- [ ] Skip unnecessary requests; load newly enabled cards, invalidate properly on changes and preserve refresh/date rollover behavior.
- [ ] Browser fixtures verify disabled-card requests are absent unless a visible card genuinely needs them, including all-hidden and partial-grant cases.

### TD-009 — Compact Home read contracts

**Finding:** Home currently loads 98 days of Nutrition, all weight measurements, complete Training analytics and 98–365 days of Activity history. Its small cards do not need all detail records.

**References:** [HomePage.vue](../client/src/features/home/HomePage.vue), [home model](../client/src/features/home/model.ts).

- [ ] Define bounded summary endpoints or extend existing contracts for actual Home requirements, selected dates, weekly summaries, trends, targets and next/latest workouts.
- [ ] Preserve known-zero vs missing, completion status, selected-day semantics, current/previous weight and correct trend calculation.
- [ ] Do not introduce a mega-endpoint that performs all work regardless of card configuration.
- [ ] Compare response bytes, Notion calls and load latency for large histories; verify parity with detail views.

### TD-010 — Deduplicate Places analytics and defer map queries

**Finding:** History and timeline endpoints independently call `readPlaces`; Overview computes today and week separately. Timeline pagination and workout comparison repeat analytics; the frontend fetches geometry even when the History map is collapsed.

**References:** [Places routes](../server/src/domains/places/routes.ts), [analytics](../server/src/domains/places/analytics.ts), [PlacesPage.vue](../client/src/features/places/PlacesPage.vue).

- [ ] Share normalized analytics results for equivalent account/filter/range queries via a bounded snapshot or combined endpoint.
- [ ] Define invalidation on ingestion, historical backfill, zone/category/device changes, retention/deletion, timezone and time-dependent open visits.
- [ ] Fetch History map geometry only when needed, handle cancellation and avoid stale results when switching ranges.
- [ ] Instrument and test analytics invocation counts, correctness after mutations and account isolation.

### TD-011 — Reduce Places map query and pagination cost

**Finding:** Geometry loads the entire date range before applying viewport filters in JavaScript. Timeline pagination slices results only after recomputation; raw measurements already have cursor-based pagination. Analytics reads up to 150,000 events synchronously.

**References:** [Places analytics](../server/src/domains/places/analytics.ts), [Places routes](../server/src/domains/places/routes.ts), [Places schema](../server/src/domains/places/schema.ts).

- [ ] Profile large synthetic month/range queries and pan/zoom interactions, including multi-device streams.
- [ ] Use SQL indexes/bounds or another justified bounded read strategy; preserve adjacent points needed for track segments and geographic edge cases.
- [ ] Paginate from stable derived results or cursor-based snapshots, preserving order and avoiding duplicates when new reports arrive.
- [ ] Measure rows read, CPU time, memory and event-loop impact. Retain safe limits and clear error states.

### TD-012 — Verify recent Places changes end-to-end

**Finding:** Recent direct commits implement the More menu, redundant zone-action removal, compact History, Social and automatic appearance. The audit did not establish that their CI or physical-device checks passed.

**References:** commits `45f0146`, `e8c03f9`, `3cf3102`, `8e6170d`, `759e72b`; [Places browser test](../client/tests/places-smoke.mjs).

- [ ] Verify latest full CI, resolve failures without weakening checks, and confirm any deployed revision explicitly.
- [ ] Test real iPhone PWA navigation, map dragging, category selection, colors, date filters, ongoing/closed visits, device setup and geofence sync.
- [ ] Check Social compatibility with previously custom categories, manual icon/color overrides and existing zone records.
- [ ] Verify no unintended navigation, data, permission or privacy regression.

## P2 — Planned improvements

### TD-013 — Reduce Goals reconciliation and polling overhead

**Finding:** The scheduler reconciles configured users every five minutes and after record changes. Reconciliation reads goals, milestones and performance, then queries goals again. Overview cache lasts five seconds; weight target lookup calls full goal overview.

**References:** [scheduler](../server/src/domains/goals/scheduler.ts), [service](../server/src/domains/goals/service.ts).

- [ ] Eliminate the redundant goals read where safe; preserve conflict handling for concurrent external edits.
- [ ] Separate lightweight target context from full performance evaluation and share relevant read snapshots.
- [ ] Coalesce change events and use justified periodic reconciliation for external Notion updates; keep retry/restart behavior, failure visibility and durable achievement/baseline semantics.
- [ ] Measure idle and mutation-triggered Notion requests; GET remains read-only and no user is starved by another user's failed sync.

### TD-014 — Server-side Training history and targeted references

**Finding:** `trainingAnalytics` loads all log pages and caches them for 90 seconds; the client slices already-loaded sessions and sets. Fitness Media and Places workout comparison also depend on training analytics.

**References:** [Training service](../server/src/domains/training/service.ts), [TrainingPage.vue](../client/src/features/training/TrainingPage.vue), [Fitness Media references](../server/src/domains/fitness-media/references.ts), [Places routes](../server/src/domains/places/routes.ts).

- [ ] Introduce bounded session/list/detail/exercise-reference reads or an indexed projection; distinguish full-history metrics from paged display.
- [ ] Preserve stable set/session IDs, exercise aliases, PRs, progression, goals, attachments, Boostcamp reconciliation and deep links.
- [ ] Avoid retrieving unrelated sessions for media validation or a specific date range.
- [ ] Test large histories, pagination, missing sources and external updates; measure upstream calls and payload size.

### TD-015 — Bound Body/Weight reads and decouple target lookup

**Finding:** Date-bounded weight reads query the full Notion source; Home and Body consume all measurements. Weight settings depend on complete Goals evaluation.

**References:** [weight routes](../server/src/domains/weight/routes.ts), [WeightPage.vue](../client/src/features/weight/WeightPage.vue), [Goals service](../server/src/domains/goals/service.ts).

- [ ] Use upstream date filters or bounded local projections with sufficient lookback for trend calculations.
- [ ] Add range-aware history/chart queries and targeted measurement reads.
- [ ] Coordinate lightweight target lookup with TD-013; retain Goals as owner of linked targets.
- [ ] Verify daily medians, seven-day mean, sparse observations, historical date ranges and measurement revision protections.

### TD-016 — Improve Places week/month views

**Finding:** Day/Week/Month navigation exists, but multi-day results are mostly a long timeline and text disclosures; no dedicated week/month visual summary.

**References:** [PlacesPage.vue](../client/src/features/places/PlacesPage.vue), [PlacesTimeline.vue](../client/src/features/places/PlacesTimeline.vue).

- [ ] Add compact per-day and category distributions with totals, visits, travel and missing coverage.
- [ ] Support drill-down to a day without losing filters; label partial current periods.
- [ ] Preserve timezone/DST correctness, responsive layouts and distinctions between observed, inferred and unknown time.

### TD-017 — Extract Places views and shared lifecycle

**Finding:** PlacesPage combines all four tab entry points, range/filter state, multiple request paths, timeline presentation and navigation in ~450 lines. Places uses custom refresh logic separate from the shared record-refresh framework; settings has its own device polling.

**References:** [PlacesPage.vue](../client/src/features/places/PlacesPage.vue), [PlacesSettings.vue](../client/src/features/places/PlacesSettings.vue), [useRecordRefresh.ts](../client/src/shared/useRecordRefresh.ts), [records.ts](../client/src/shared/records.ts).

- [ ] Extract cohesive Overview and History components, filter and data composables; leave Zones/Settings with their existing clear boundaries.
- [ ] Align lifecycle/invalidation with shared infrastructure where appropriate; preserve explicit privacy/no-store semantics and stop polling while inactive.
- [ ] Keep abort/race protection, date rollover, retained views, route hashes and loading/error states.
- [ ] No arbitrary line-count goal; tests establish behavior parity.

### TD-018 — Dedicated OwnTracks onboarding

**Finding:** Configuration download and connection checks work, but onboarding is an inline Settings section with a long instruction list rather than a dedicated guided flow.

**References:** [PlacesSettings.vue](../client/src/features/places/PlacesSettings.vue), [Places documentation](places.md).

- [ ] Create a clear first-device setup flow with installation, configuration import, permissions, first report and connection confirmation.
- [ ] Retain manual credential fallback, Significant default, optional Move mode, per-device identity and geofence sync.
- [ ] Keep password visibility temporary and private; handle cancellation, resume, failed reports and rotation without silently creating duplicate devices.
- [ ] Verify actual iOS import behavior and update runbook; no claims of success based solely on a sent sync command.

### TD-019 — Interactive day timeline

**Finding:** Day bar is static and aria-hidden, while individual visit rows expand. The original requirement was interactive timeline segments.

**References:** [PlacesTimeline.vue](../client/src/features/places/PlacesTimeline.vue), [PlacesPage.vue](../client/src/features/places/PlacesPage.vue).

- [ ] Make meaningful segments selectable via touch and keyboard with zone, start/end, duration and evidence status.
- [ ] Synchronize selection with visit rows/map when the data exists; keep a usable accessible text alternative.
- [ ] Preserve different treatments of unknown, unconfirmed continuation, movement and future time, including 23/25-hour DST days.

### TD-020 — Significant-mode visit inference and live freshness

**Implementation:** configurable GPS bridge limit, current-place freshness and matched geofence duration; separate reconstructed intervals and coverage; same-device contradictory fixes, matched transitions and deleted ranges block bridging. Direct evidence from overlapping devices takes priority. Synthetic tests include the 79-minute missing interval. CI and physical-device verification remain open.

**Finding:** Inferred visits require a four-minute dwell, allow 30-minute gaps, and expire open status after 30 minutes. Explicit enter/leave pairing permits up to 24 hours; trips have a 120-minute gap limit. Recent UI changes hide a short trailing unknown segment as likely ongoing without changing totals. This is not a validated solution for long stationary gaps.

**References:** [visits.ts](../server/src/domains/places/visits.ts), [analytics.ts](../server/src/domains/places/analytics.ts), [PlacesPage.vue](../client/src/features/places/PlacesPage.vue).

- [ ] Analyze a representative real-world tracking period (initially around two weeks, subject to sufficient coverage), with explicit ground truth where available; keep data private.
- [ ] Test sparse Significant reports, overnight stays, explicit leave, conflicting fixes, disabled zones, multi-device events, historical ranges and late/out-of-order reports.
- [ ] Compare candidate inference policies with baseline false positives, missed visits and duration error. Do not treat silence alone as confirmed presence.
- [ ] Ensure current status expires/refreshes appropriately while the page is open; preserve distinct confirmed, inferred and unconfirmed duration semantics.

### TD-021 — Incremental migration of Files UI to Vue

**Finding:** LibraryPage is ~321 lines plus a ~649-line imperative controller using innerHTML, querySelector and manual event listeners. The previous technical debt rework intentionally retained this rendering approach after extracting typed services.

**References:** [LibraryPage.vue](../client/src/features/library/LibraryPage.vue), [controller.ts](../client/src/features/library/controller.ts), [previous refactor](technical-debt-rework.md).

- [ ] Extract reactive file list, selection/bulk actions, upload queue, details, collections and sharing UI incrementally.
- [ ] Reuse working upload transport, resumable reservations, short links, ZIP delivery, previews and sharing policies; do not rewrite backend services merely for framework uniformity.
- [ ] Preserve pagination/search, focus, keyboard/mobile interactions, progress, cancellation, retry and object URL cleanup.
- [ ] Replace obsolete HTML rendering/listeners once each feature has equivalent behavior and tests. Verify escaped user content and account-scoped state.

### TD-022 — Extract Nutrition, Training and Public Pages responsibilities

**Finding:** NutritionTracker (~560 lines), TrainingPage (~516), PublicPagesEditor (~532), WeightPage (~378) and HomePage (~317) mix several responsibilities. Size is a signal, not proof of a defect.

**References:** [NutritionTracker](../client/src/features/nutrition/NutritionTracker.vue), [TrainingPage](../client/src/features/training/TrainingPage.vue), [PublicPagesEditor](../client/src/features/site/PublicPagesEditor.vue), [WeightPage](../client/src/features/weight/WeightPage.vue), [HomePage](../client/src/features/home/HomePage.vue).

- [ ] Extract Nutrition Today/History/Catalog and booking lifecycle; Training Overview/Sessions/Exercises; Public Pages list/editor/item editor where boundaries are clear.
- [ ] Review Body and Home extraction opportunistically alongside TD-008/009/015.
- [ ] Preserve unsaved edits, idempotent writes, pending mutation guards, deep links, permissions, focus and appearance.
- [ ] Avoid duplicating business rules or creating trivial wrapper components just to reduce file length.

### TD-023 — Versioned SQLite migrations

**Finding:** Central database initialization calls several domain schema helpers; other modules create/alter tables at import time. No central ordered migration ledger was identified.

**References:** [database.ts](../server/src/shared/database.ts), [connection-store.ts](../server/src/domains/integrations/connection-store.ts), [Places schema](../server/src/domains/places/schema.ts), [training service](../server/src/domains/training/service.ts).

- [ ] Inventory current schema variants and legacy migrations; establish ordered, recorded, transactional migrations where supported.
- [ ] Support fresh installs and upgrades from real historical schemas; preserve IDs, ownership and foreign keys.
- [ ] Coordinate backup/recovery with TD-001; ensure application rollback compatibility or explicitly block incompatible rollback.
- [ ] Test interrupted/repeated migrations and upgrades with sanitized fixtures. No destructive migration without an explicit recovery plan.

### TD-024 — Operational readiness and deployment checks

**Finding:** The release promoter checks process HTTP health and the public homepage; `/health` returns only `{ ok: true }`. Existing deployment has versioned artifacts, restricted SSH and code rollback, but health does not prove private APIs or integrations work.

**References:** [app.ts](../server/src/app.ts), [promote.py](../infra/release/promote.py), [release runbook](../infra/release/README.md).

- [ ] Distinguish cheap liveness from bounded readiness checks (database, schema, storage, essential runtime dependencies).
- [ ] Add safe release verification for relevant application routes and assets; integration outages must not automatically trigger destructive rollback loops.
- [ ] Provide actionable operational status for schedulers and failures; no credentials, account names or private data in public health responses.
- [ ] Test failure/rollback paths and document scope: code rollback does not restore persistent data.

### TD-025 — Local Notion read model feasibility

**Finding:** Notion is both durable shared storage and the runtime read backend. As datasets grow, pagination and network limits become structural constraints. The repository already has SQLite, but a general synchronized Notion projection was not identified.

**Depends on:** TD-007, TD-008, TD-009, TD-013, TD-014, TD-015 and backup verification.

- [ ] Measure remaining bottlenecks after targeted queries/caches; write an architecture decision record before introducing a second persistent representation.
- [ ] Prototype a read-only, account/source-scoped projection for one bounded domain, with indexed queries, sync checkpoints, freshness and reconciliation.
- [ ] Handle external edits, archived/deleted records, reconnects, partial failures, permission changes and account deletion. Keep Notion authoritative; avoid uncontrolled dual writes.
- [ ] Compare correctness, latency, request counts, storage and maintenance costs. Proceed domain-by-domain only if evidence justifies it.

## P3 — Opportunistic / data-dependent

### TD-026 — Zone search, filter sheet and fullscreen map

**Finding:** Zone list lacks search; History filters are inline; no dedicated fullscreen map view was identified.

- [ ] Add useful zone search/category filtering for larger lists; retain quick access to Add zone.
- [ ] Move advanced History filters into an accessible shared sheet if it improves mobile use; retain applied filter visibility and cancel semantics.
- [ ] After TD-002, provide fullscreen map expansion with safe-area, close, focus and selection handling; avoid another renderer.

### TD-027 — Occupancy forecast and aggregation optimization

**Finding:** The current model uses weighted weekday/hour profiles (weekly retention 0.8), current-reading correction with one-hour half-life, and provider fallback during insufficient coverage. Reverse-engineering observations about an effective auto-checkout timer are not integrated. Overview reads up to 20 weeks of hourly aggregates and rebuilds the profile; accuracy is cached per hour.

**References:** [forecast.ts](../server/src/domains/occupancy/forecast.ts), [storage.ts](../server/src/domains/occupancy/storage.ts), [occupancy_mechanisms.py](../server/scripts/occupancy_mechanisms.py).

- [ ] Profile query/model computation before adding caches or materialized aggregates; invalidate on backfill, new observations and timezone changes.
- [ ] Collect sufficient representative history and compare a timer-aware model with the current baseline using chronological out-of-sample evaluation.
- [ ] Report MAE, RMSE, bias, coverage and lead-time metrics; distinguish displayed provider occupancy from actual physical attendance.
- [ ] Do not assume the inferred effective timer is the true backend mechanism or deploy a more complex model without demonstrated improvement.
- [ ] Preserve observed/forecast separation, freshness, missing data and provider fallback behavior.

### TD-028 — Duplicate oversized image assets

**Finding:** `client/favicon-sun.png` and `client/sun.png` have identical Git blob hashes and are each 2,070,242 bytes. The service worker precaches the favicon.

- [ ] Trace HTML, build, public site, manifest and PWA references; consolidate where compatible.
- [ ] Generate appropriately sized/optimized favicon assets if visual quality is retained.
- [ ] Preserve stable public URLs or deliberate compatibility aliases, cache versioning and offline installation; measure packaged/transfer size improvement.

## Recently implemented — do not redo

These are present in the audited source; recent commits still require the verification in TD-012.

- Virtual Notion timing in mocked tests, production rate limits preserved, CI live validation logging (`797e4b5`).
- Photon address autocomplete, compact zone list, grouped Settings and Day/Week/Month navigation.
- More menu grouping and ordering (`45f0146`).
- Removal of redundant zone creation for known locations (`e8c03f9`).
- Compact History, expandable visit details, map toggle, and clearly unconfirmed continuation (`3cf3102`).
- Built-in Social category (`8e6170d`).
- Automatic category icons and perceptually distinct zone colors; live map preview (`759e72b`).

The earlier route registry, shared API cache/invalidation, read-only Goals overview, typed Files transport, shared Epley calculation, ZIP64 streaming, encrypted integration credentials, account deletion protections, private-data PWA cache policy and versioned release/rollback architecture should be retained, not indiscriminately rewritten.

## Small TD implementation batch

Implemented in the consolidated TD commit; verification remains open:
- TD-003: durable default cutoff preserves old accounts and explicit choices; new accounts default to street tiles.
- TD-004: clear stale address on coordinate edits; no reverse geocoding.
- TD-005: pinned Playwright and pip caches, combined browser OS dependency install for full validation. Full checks overlap native dependency installation with application builds, prefer npm's local cache and bundle Poppler once after native installation. Follow-up caches downloaded APT archives, saves dependency caches even after failed tests, and replaces the intermittently slow Azure Ubuntu mirror with a configurable archive mirror on CI only. Package authenticity and install checks remain enabled. Cold/warm measurements pending.
- TD-008: visible-card dependency map, including Quick actions and weekly shared dependencies. Compact server read contracts remain TD-009.
- TD-019: selectable day segments with keyboard access and evidence detail. Map/visit row cross-selection remains open.
- TD-026: zone search/category filter, History filter sheet, expanded Leaflet maps using the same instance.
- TD-028: one source artwork; generated 128px favicon, retained public asset paths and full-resolution social metadata.
- TD-024: bounded local database read in existing health endpoint; full readiness, scheduler and rollback verification remain open.
- TD-010: deferred map requests implemented in the Leaflet commit; analytics deduplication remains open.
- TD-016/017: initial period charts and extracted analysis/diagnostics components implemented; broader validation/refactoring remains open.

## Definition of done

For each item, record the implementation commit, relevant tests and results, performance evidence if applicable, remaining tradeoffs and production verification status. Keep unfinished or unverified work visible. Update related documentation. A code change alone does not close an operational verification item.
