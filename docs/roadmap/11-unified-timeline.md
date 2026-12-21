# 11 — Unified Timeline: cross-domain read model

**Status:** Implemented at audited release 822120d; physical acceptance, calendar semantics and read-budget work remain open  
**Priority:** P1  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 06–09 for full Digital/Journal coverage; an existing-domain prototype may start earlier. Widgets and Notion not prerequisites.

## Objective

Present related observed events and intervals in one chronological view without duplicating authoritative records.

## Required context

- [Repository guide](../../AGENTS.md)
- [digital-activity-implementation.md](../digital-activity-implementation.md)
- [journal-design.md](../journal-design.md)
- [places.md](../places.md)
- [postgresql-migration.md](../postgresql-migration.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] First write a focused design/spec for event grains, stable references, interval vs instant vs date-only semantics, observed vs estimated vs planned, source coverage, timezone and permissions.
- [ ] Build account-scoped bounded read model over Places visits/travel, digital activity, timed nutrition, training and journal references. Use source IDs and explicit uncertain boundaries; never invent timestamps for date-only records.
- [ ] Implement daily lanes and compact week overview, filtering, details and source deep links. Avoid seven full day timelines stacked on mobile.
- [ ] Define missing-data and overlap presentation, query cost and cache invalidation; test DST, tenant/module removal, partial coverage and deleted/reconstructed references.
- [ ] Optionally evaluate calendar overlay as a separate read-only planned-event source with consent. Do not implement calendar synchronization until its direction and conflict semantics are decided.

## Acceptance criteria

- [ ] Events resolve to source records; deleting or updating source data changes the read model without duplicate canonical writes.
- [ ] Date-only and uncertain events are not falsely timestamped; simultaneous intervals remain meaningful and coverage is visible.
- [ ] Mobile and desktop views are bounded and readable; tests prove account isolation and no cross-source leakage.

## Out of scope

Authoritative universal event table, bidirectional Google Calendar sync, full generic query engine.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [12-semantic-analytics](12-semantic-analytics.md).

## Checkpoint

- Status: Implemented in audited release; remaining acceptance tracked in A07–A08.
- Reviewed implementation baseline: [822120d](https://github.com/api0404/dacho-me/commit/822120ddc169e0b625471576fad02d54af2ca1f7)
- Verification evidence: [Technical debt audit verification](../audits/technical-debt-2026-12-17/verification.md)
- Decisions / remaining work: Read-only source projections, account-local day bounds, per-source scopes, no database migration. Calendar deferred pending separate consent and synchronization design; optional device-specific Home widget added. Verify performance, browser and PostgreSQL isolation.

- Production feedback: dense foreground switches made the initial chart unbounded. Follow-up groups digital observations into daily activity windows (up to five-minute gaps, excluded from active duration), consolidates adjacent visits with evidence retained, exposes named trips and zone colors, and removes artificial interval collision width. Dense regression cases added; production visual acceptance remains pending.

- Food and journal entries use same-account-calendar-day creation timestamps when no explicit occurrence time exists; label them as logged time. Backdated entries retain their original date and unknown time. No source writes or summary date changes.

- Presentation: Hide lanes without meaningful timed records and empty summary metrics by default; keep date-only records in the history and retain the seven-day calendar grid. The show-empty-rows toggle reveals all selected sources. Source errors remain visible independently.

- Mobile follow-up: compact date and mode controls, two-column summary, a chronological source-marked history, and a collapsible daily axis below the summary. Desktop retains its expanded overview. Browser coverage exercises the collapse, history detail sheet, weekly navigation and viewport overflow at 320, 390, 800 and 1280 px. Prior main CI run [630](https://github.com/api0404/dacho-me/actions/runs/49921401075) passed after the unrelated PWA movement smoke-test correction. This mobile change still requires its own CI result and physical-device acceptance.

- Day feed follow-up: chronological sections with compact journey rows and inline event details. Group an entry only when its timestamp or full interval fits one known visit. Grouping represents overlap in time. Keep date-only entries in their own section and label creation-time fallbacks as logged. Time-of-day shortcuts and summary totals link to the feed. History navigation restores the expanded row and scroll position after opening a source. The weekly view and source URLs retain their existing contract.
  - Local verification: `npm run check`, `npm run build`, `node --experimental-strip-types --test client/tests/timeline-model.test.mjs`, and `npm --prefix client run test:browser -- timeline-browser.mjs grid-smoke.mjs navigation-smoke.mjs`. Timeline tests cover 320, 390, 800 and 1280 px in Chromium. Reviewed 390 and 1280 px screenshots. CI, deployment and physical device acceptance remain pending for this follow-up.
