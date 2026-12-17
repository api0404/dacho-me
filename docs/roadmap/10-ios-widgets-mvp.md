# 10 — iOS widgets: Scriptable MVP

**Status:** Nutrition implementation candidate; device acceptance pending  
**Priority:** P2  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 02; can move earlier than Journal because it depends only on existing domains.

## Objective

Deliver glanceable Nutrition, Body and Gym Occupancy without a native Swift app.

## Required context

- [Repository guide](../../AGENTS.md)
- [ios-widgets-design.md](../ios-widgets-design.md)
- [mcp-connector.md](../mcp-connector.md)
- [progress.md](../migration/progress.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] Update the pre-cutover design to PostgreSQL; remove proposed SQLite token migration and obsolete Notion read-path assumptions. Confirm current Scriptable/iOS import and widget family support on device.
- [ ] Implement dedicated scoped widget credentials in PG, browser-only management, hashed tokens, revocation/rate limits, account/module checks and minimal versioned read DTOs. Reuse existing domain calculations.
- [ ] Build three Scriptable widgets and shared runtime, supported sizes, Keychain storage, theme, stale/offline states and deep links. No promise of exact refresh cadence.
- [ ] Add Settings catalog, previews, script downloads/manifest and setup instructions. Show data freshness and privacy implications of visible widgets.
- [ ] Cover R8 occupancy and touched R6/R7 contracts as needed; test API isolation and physical iPhone import, refresh behavior and revocation before expanding catalog.

## Acceptance criteria

- [ ] Nutrition, Body and Occupancy widgets work with canonical data, show stale/absent states, and use restricted revocable credentials.
- [ ] No direct DB/Notion access, duplicate analytics or public token URLs. Device-tested behavior and unsupported families documented.
- [ ] Expand Training, Movement, Goals, Places and daily summary only after MVP verification.

## Out of scope

Native Swift/WidgetKit app, guaranteed background refresh, mandatory sensitive Lock Screen widgets.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [11-unified-timeline](11-unified-timeline.md).

## Checkpoint

- Status: Nutrition implementation candidate; Body and Occupancy remain planned
- Implementation commit: —
- Verification evidence: —
- Decisions / remaining work: Nutrition uses PostgreSQL token hashes, a dedicated read-only endpoint, canonical daily balance, an authenticated script download, and small/medium Scriptable layouts. The first release intentionally shows an unavailable state on network failure instead of persisting sensitive nutrition data outside Keychain. Physical import, refresh, theme and deep link behavior remain unverified. Automated test execution must be recorded before release.

## Widget Studio (development channel)

Administrators can edit Nutrition source in Settings → Integrations → iOS Widgets → Widget Studio. Drafts are immutable snapshots with SHA-256 digests and optimistic channel revisions. Syntax validation compiles an async function body without executing it; never put tokens or secrets in source. Publishing an exact saved version updates only that account's opted-in development devices. Normal stable downloads remain bundled in the release. A separate Development loader requires device-token opt-in and explicit local consent; it fetches and verifies published source on each run, never executes cached remote code after failure or revocation, and shows an explicit failure state. Restore bundled stable by publishing a null versionId, or load and republish a prior immutable version. The hash detects corruption, not untrusted authorship.

Optional explicit admin-only OAuth and Notion permissions: `widgets:studio` (get_widget_studio, get_widget_version, validate_widget_source, save_widget_draft) and `widgets:publish` (publish_widget_development). Discover schemas, use exact expectedRevision and versionId, and obtain explicit approval before publication because code executes with local Scriptable privileges. Server never executes scripts. Legacy grants do not inherit these scopes. Physical Scriptable runtime acceptance remains open until tested.

## Widget library extension
The account-owned library contains the built-in Nutrition widget and named custom widgets with stable `custom-…` IDs. The library-first Settings view uses shared workspace components, a line-numbered JavaScript editor, validation, draft history, explicit publication and per-widget loader downloads. Existing Nutrition scripts and URLs remain compatible. Custom widgets start from a minimal Scriptable example; no new tracker data scopes are granted. A custom widget has no executable server-provided development script until a saved version is explicitly published. Publishing null disables its development source. The token must still be opted in and local consent is per widget.

MCP and the Notion command toolset share `list_widget_library` and `create_widget` under the existing explicit `widgets:studio` scope. The existing read, validate, save and publish tools accept the selected widget ID and retain optimistic revision checks. `widgets:publish` and explicit consent remain required for publication. PostgreSQL migration 0041 preserves existing history and adds account-owned custom channels. The candidate adds isolated custom-widget lifecycle and ID validation tests; CI and physical iPhone acceptance must be recorded separately.

Shared WidgetUI stylesheet candidate: native linear progress (Scriptable 1.8+), standard spacing and system typography, refresh control and state components. Stable downloads and starter scripts embed the shared source; MCP and browser validation/save resolve the marker into immutable self-contained versions. Physical device rendering still requires verification.

Three additional bundled widgets implemented as candidates: gym occupancy, next workout and body weight. Migration 0042 expands the catalog and independent credential scopes; existing Nutrition credentials retain their original scope. Tests cover token isolation, revoked module access, generated source and DTO states. CI/deployment/device acceptance tracked separately.
