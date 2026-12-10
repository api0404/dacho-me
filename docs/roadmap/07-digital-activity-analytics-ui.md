# 07 — Digital Activity: interval analytics and dashboard

**Status:** Implemented candidate; verification and pilot pending  
**Priority:** P1  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 06; verified representative ingestion fixtures.

## Objective

Make desktop activity useful through correct observed-time semantics and a private, responsive interface.

## Required context

- [Repository guide](../../AGENTS.md)
- [digital-activity-implementation.md](../digital-activity-implementation.md)
- [application-refinement.md](../application-refinement.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] Phase 3: implement foreground/AFK intersection, browser enrichment, multi-device union vs summed device time, timezone/DST and local-day aggregations; distinguish unknown coverage and inferred category.
- [ ] Compute daily/weekly summaries, app/domain rankings, sessions/switches and per-device comparisons using bounded reads. Do not treat screen time as productive time.
- [ ] Phase 4: add dashboard and Settings using shared Vue components, day device lanes, weekly bars/heatmap, coverage/freshness, enrollment, privacy and deletion controls.
- [ ] Pilot Desktop then Laptop with explicit enrollment; reconcile several observed days and intentional overlap against ActivityWatch. Test mobile/desktop, accessibility and offline/no-watcher states.
- [ ] Expose minimal scoped read API/MCP if useful and documented; record actual contract and avoid generic cross-domain analysis for now.

## Acceptance criteria

- [ ] Deterministic AFK/overlap/DST fixtures prevent double counting; coverage and source are explicit.
- [ ] Actual known sessions agree with local source within documented limits; both devices tested or limitation recorded.
- [ ] Usable responsive UI, no invented values and appropriate account/module tests; preserve existing Movement and Training routes.

## Out of scope

Unified Timeline and generic analytics, productivity scoring, inferred autonomous agent execution time.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [08-journal-core](08-journal-core.md).

## Checkpoint — 2026-12-10

- Implemented AFK/window intersection, conflict-aware and browser-app-matched enrichment, efficient interval sweep, unique active wall-clock union and separate device sums, local-day/DST aggregation, inferred editable category rules, context switches, active stretches, rankings, day lanes and seven-day view, explicit unobserved device coverage.
- UI is accessible from More → Digital Activity (existing /more workspace route; no Nginx page-route change), with separate grant, device setup/rotation/revocation, browser consent, timezone/retention, category rules and selected-range export/delete.
- Added synthetic overlap/DST tests in `server/test/digital-activity.test.mjs`, real-PG ingestion/authorization/analytics fixtures and browser smoke `client/tests/digital-activity-browser.mjs`. Latest CI and physical-device verification pending.
- Ranking totals use summed active device-time (not union); browser domain time enriches app time, never added on top. Active stretches are contiguous observed active time; context switches are normalized app/domain changes within stretches. No inferred productivity score. Category default classifier is intentionally small. Timeline display bounded; raw history/export range bounded. MCP read tools are optional and deferred until actual pilot evidence. No live account has been enrolled.

Implementation: `445bb2b9`, `c7382fb1`, `7a559b40`, `d6e14d26`, `fa85fcbe` and current follow-up. Acceptance checkboxes remain open until evidence is recorded.
