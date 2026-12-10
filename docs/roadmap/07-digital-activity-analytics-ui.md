# 07 — Digital Activity: interval analytics and dashboard

**Status:** Deployed and verified with synthetic production data; two-device pilot open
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

- [x] Phase 3: implement foreground/AFK intersection, browser enrichment, multi-device union vs summed device time, timezone/DST and local-day aggregations; distinguish unknown coverage and inferred category.
- [x] Compute daily/weekly summaries, app/domain rankings, sessions/switches and per-device comparisons using bounded reads. Do not treat screen time as productive time.
- [ ] Phase 4: add dashboard and Settings using shared Vue components, day device lanes, weekly bars/heatmap, coverage/freshness, enrollment, privacy and deletion controls.
- [ ] Pilot Desktop then Laptop with explicit enrollment; reconcile several observed days and intentional overlap against ActivityWatch. Test mobile/desktop, accessibility and offline/no-watcher states.
- [ ] Expose minimal scoped read API/MCP if useful and documented; record actual contract and avoid generic cross-domain analysis for now.

## Acceptance criteria

- [x] Deterministic AFK/overlap/DST fixtures prevent double counting; coverage and source are explicit.
- [ ] Actual known sessions agree with local source within documented limits; both devices tested or limitation recorded.
- [x] Usable responsive UI, no invented values and appropriate account/module tests; preserve existing Movement and Training routes.

## Out of scope

Unified Timeline and generic analytics, productivity scoring, inferred autonomous agent execution time.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [08-journal-core](08-journal-core.md).

## Checkpoint — 2026-12-10

- Implemented foreground/AFK intersection, conflict-aware browser enrichment, unique active wall-clock time, separate summed device time, local-day/DST aggregation, inferred editable category rules, context switches, contiguous active stretches, rankings, day lanes and seven-day view. Missing device coverage is explicit. Rankings use summed device time. Domain time is a subset of app time. Exact hostname category rules take precedence over suffix rules.
- The private UI is available from More → Digital Activity. It includes device setup and lifecycle, consent, timezone/retention, category rules, and bounded export and deletion. The package uses the existing `/more` and `/api/` routing. A production smoke fixture verified the authenticated page, two minutes of active time in the overview and range export. The fixture was removed after the check.
- `npm run check`, `npm run build`, `npm --prefix server run test:built` (54 tests), `npm --prefix server run check:postgres-auth`, and `npm --prefix server run test:postgres` (34 tests) passed. The local browser smoke in `client/tests/digital-activity-browser.mjs` passed at 320, 390 and 1280 px. Screenshots at 390 and 1280 px were inspected. A separate Places assertion failed once locally and passed on isolated rerun. Hosted release checks passed on deployed commit `d9a2772`. [Hosted validation](https://github.com/api0404/dacho-me/actions/runs/48545277357), [deployment](https://github.com/api0404/dacho-me/actions/runs/48545865542)
- Actual Desktop and Laptop sessions, including intentional simultaneous use, still need comparison with the ActivityWatch UI. The UI shows observed device activity and does not infer productivity. Scoped MCP tools remain deferred.
