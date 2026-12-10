# 09 — Journal: context, reminders and MCP

**Status:** Implemented candidate; validation and release gate pending  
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

- Status: Implemented candidate; no production activation
- Implementation commit: Journal implementation commit containing this checkpoint
- Verification evidence: Added named PostgreSQL and browser tests; see hosted CI for execution results.
- Decisions / remaining work: Daily and weekly rules (IANA timezone, one key per period), synchronous durable events in canonical source transactions, first explicit nutrition transition only, fully verified newly imported workouts within 24 hours, no bulk backfill. Prompts expire after 30 days or on rule disable. Journal MCP uses read/write/settings scopes; Notion requires a separately bound private source. Physical device and live client acceptance remain open.
