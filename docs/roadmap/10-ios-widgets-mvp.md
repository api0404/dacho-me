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
