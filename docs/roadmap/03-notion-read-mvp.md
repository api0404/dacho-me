# 03 — Notion adapter: read-only MVP

**Status:** Superseded; projection runtime retired in released baseline. Remote cleanup remains separate.
**Priority:** P1  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 01–02 regression verification and 02A operational backup release gate. Capability spike may run earlier using disposable data. Larger production feature releases must wait for the backup gate.

> Historical package: the projection MVP was replaced by typed shared MCP reads in the Command Inbox. The original implementation notes below are retained as history, not instructions to restore projections. See [current adapter design](../notion-adapter-design.md) and [retirement](../notion-projection-retirement.md).

## Objective

Restore useful LLM access where native custom MCP does not meet the actual client workflow, without making Notion authoritative.

## Required context

- [Repository guide](../../AGENTS.md)
- [notion-adapter-design.md](../notion-adapter-design.md)
- [mcp-connector.md](../mcp-connector.md)
- [postgresql-migration.md](../postgresql-migration.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] Test actual intended LLM client and supported Notion API in a disposable workspace: querying rows/properties, pagination, permissions, IDs and data-source schema. Record evidence and stop or revise if native MCP is sufficient.
- [ ] Implement opt-in connection and provisioning, protected credentials, versioned projection definitions, remote identity mapping and durable job/reconciliation state in PostgreSQL.
- [ ] Start with Nutrition Days, Nutrition Entries, Foods and Body/Weight; prioritize a small Nutrition/Weight vertical slice before catalog expansion. Preserve stable IDs, snapshots, local day/time, uncertainty and missingness.
- [ ] Use scoped jobs, bounded batches, leases and backoff; handle uncertain remote creates, revocation, schema drift, deletes and repair/rebuild. Keep startup and tracker reads/writes independent of Notion.
- [ ] Provide minimal settings and sync status; test real PG and mocked Notion, then verify actual authorized export. Restore R6 nutrition and relevant R7 weight contracts where touched.

## Acceptance criteria

- [ ] A selected assistant can reliably retrieve intended rows and properties from managed sources; freshness is visible.
- [ ] Disable/disconnect or API failure does not impair canonical tracking; no unapproved private data exported.
- [ ] Retry, deletion, module revocation, tenant isolation and snapshot preservation are tested. Document actual API and client limitations.

## Out of scope

Two-way generic sync, legacy Notion runtime, arbitrary commands and raw GPS export.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [04-notion-expansion-commands](04-notion-expansion-commands.md).

## Checkpoint

- Status: Superseded by package 04; projection runtime removed in source
- Retirement implementation: `e286d53`, migration numbering finalized in `cb5dc37`
- Verification evidence: [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped.
- Decisions / remaining work: Release migration 0023, verify remaining tool field/filter parity, update live guides and explicitly clean retired remote databases. Do not revive the projection engine.

## Candidate implementation (2026-12-10)

Implemented the opt-in PostgreSQL-backed manual-export vertical slice and initial catalog in a release-disabled candidate. The official Notion data-source API contract was reviewed; actual disposable workspace/assistant capability and real export remain unverified. The server requires `DACHO_NOTION_ADAPTER_ENABLED=true` before connecting or exporting; do not enable it until 02A and the external pilot are complete. No production data was exported. New tests are committed for CI, not reported as passing until execution evidence exists.

## Implementation follow-up

Added persisted scheduling and retry state, per-account PostgreSQL advisory lock, token rotation, fixed/rolling range changes, conservative remote cleanup and repair, opt-in Places daily coverage, and a separately gated Command Inbox with strict allowlisted JSON inputs, canonical domain services and PostgreSQL write receipts. Commands require both `DACHO_NOTION_COMMANDS_ENABLED=true` and explicit account consent. The inbox must be private: anyone with its edit permission can submit commands under the connected account. Destructive commands are not supported. No production activation or data export. GitHub CI and the disposable Notion client/workspace pilot remain required, as do the backup gate and full R6/R7 parity audit. Remote unknown outcomes require review; no automatic deletion of external user content. The first implementation CI failure (shared date controls and migration count assertion) is addressed in this follow-up; rerun validation before release.

## Local review verification (2026-12-10)

- TypeScript and Vue type checks passed.
- Production build passed.
- Backend unit tests: 49/49.
- PostgreSQL integration tests: 32/32.
- PostgreSQL migration and authentication smoke passed.
- Client unit tests: 33/33.
- Worker tests: 4/4.
- Release infrastructure tests: 15/15.
- Shortcut tests: 1/1.
- Playwright: all 21 jobs passed; PostgreSQL-backed standalone fixture verified separately.

The review strengthened authorization, reconciliation identity checks,
scheduler concurrency, persistent rate-limit handling, command receipts
and regression coverage.

Remaining gates: hosted CI, real Notion API and assistant pilot,
remaining R6/R7 regression cases, and operational package 02A.
No production deployment or activation was performed.


## Release checkpoint (2026-12-14)

Full validation [49280737930](https://github.com/api0404/dacho-me/actions/runs/49280737930) and deployment [49281878781](https://github.com/api0404/dacho-me/actions/runs/49281878781) passed for `185ab98`. This supersedes earlier release-blocked status for the overall release, not individual unverified acceptance items. See [current status](../current-status.md). No independent live account/device checks were performed in this documentation review.
