# 09 — Journal: context, reminders and MCP

**Status:** Implemented in released baseline; live and device acceptance remain separate  
**Priority:** P1  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 08; settled reference, metric and authorization contracts.

## Objective

Integrate optional reflection into existing routines with durable prompts and safe assistant access.

## Required context

- [Repository guide](../../AGENTS.md)
- [journal-design.md](../journal-design.md)
- [mcp-connector.md](../mcp-connector.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] Integrate entry creation and linked history into workout, nutrition/day/week contexts; configurable automatic empty inputs, suggested metrics and manual selection.
- [ ] Implement periodic and event-triggered reminder rules and durable occurrences with deterministic deduplication, explicit subject date/ID, timezone/DST and restart handling.
- [ ] Show optional pending Home prompts, dismissal, completion and disable behavior. Do not flood prompts from historical imports or create empty entries automatically.
- [ ] Expose scoped REST/MCP parity for entries, metrics and prompt lifecycle; apply current module authorization and idempotency/revision rules. Verify account export/deletion and reference removal.
- [ ] Document analytics-facing grains, ordinal scale assumptions, missingness and multi-reference join safeguards; defer full analytics engine.

## Acceptance criteria

- [ ] Repeated workout events/scheduler retries create at most one intended occurrence; week/date reference remains correct when answered later.
- [ ] User can ignore/dismiss prompts without blocking normal tracking; disabling works and historical backfills do not flood.
- [ ] Scoped real-PG REST/MCP and scheduler tests pass, including unauthorized references and missing ratings.

## Out of scope

Push notifications, snooze, rich text/attachments and generic semantic search unless separately approved.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [10-ios-widgets-mvp](10-ios-widgets-mvp.md).

## Checkpoint

> Historical implementation evidence from 2026-12-10; see the release checkpoint below.

- Status: Implemented on main; no production activation
- Implementation commit: `8ee7497`, `436a670`, `3a47e6c`, `cb5dc37` (migration 0022)
- Verification evidence: [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped.
- Decisions / remaining work: Daily and weekly rules (IANA timezone, one key per period), synchronous durable events in canonical source transactions, first explicit nutrition transition only, fully verified newly imported workouts within 24 hours, no bulk backfill. Prompts expire after 30 days or on rule disable. Journal MCP uses read/write/settings scopes; Notion requires a separately bound private source. Physical device and live client acceptance remain open.

## Current acceptance checkpoint (2026-12-10)

> Historical heading retained for stable links. This is the 2026-12-10 acceptance record, not today's release status.

All three Journal PostgreSQL regression cases and the responsive Journal browser test passed. Native/Notion live tool acceptance, physical device checks, exhaustive recurrence/DST/restart coverage and full production acceptance remain open. The two failing existing browser fixtures need updates, not a bypass of CI. The off-host backup gate remains open.


## Release checkpoint (2026-12-14)

Full validation [49280737930](https://github.com/api0404/dacho-me/actions/runs/49280737930) and deployment [49281878781](https://github.com/api0404/dacho-me/actions/runs/49281878781) passed for `185ab98`. This supersedes earlier release-blocked status for the overall release, not individual unverified acceptance items. See [current status](../current-status.md). No independent live account/device checks were performed in this documentation review.
