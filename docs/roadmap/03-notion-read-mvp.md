# 03 — Notion adapter: read-only MVP

**Status:** Candidate implementation; hosted and external verification pending  
**Priority:** P1  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 01–02 regression verification and 02A operational backup release gate. Capability spike may run earlier using disposable data. Larger production feature releases must wait for the backup gate.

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

- Status: Candidate implementation; not shipped
- Implementation commit: —
- Verification evidence: —
- Decisions / remaining work: Real Notion capability spike, remote pilot, full R6/R7 test parity, operational backup gate and review remain open.

## Candidate implementation (2026-12-10)

Implemented the opt-in PostgreSQL-backed manual-export vertical slice and initial catalog in a release-disabled candidate. The official Notion data-source API contract was reviewed; actual disposable workspace/assistant capability and real export remain unverified. The server requires `DACHO_NOTION_ADAPTER_ENABLED=true` before connecting or exporting; do not enable it until 02A and the external pilot are complete. No production data was exported. New tests are committed for CI, not reported as passing until execution evidence exists.

## Implementation follow-up

Added persisted scheduling and retry state, per-account PostgreSQL advisory lock, token rotation, fixed/rolling range changes, conservative remote cleanup and repair, opt-in Places daily coverage, and a separately gated Command Inbox with strict allowlisted JSON inputs, canonical domain services and PostgreSQL write receipts. Commands require both `DACHO_NOTION_COMMANDS_ENABLED=true` and explicit account consent. The inbox must be private: anyone with its edit permission can submit commands under the connected account. Destructive commands are not supported. No production activation or data export. GitHub CI and the disposable Notion client/workspace pilot remain required, as do the backup gate and full R6/R7 parity audit. Remote unknown outcomes require review; no automatic deletion of external user content. The first implementation CI failure (shared date controls and migration count assertion) is addressed in this follow-up; rerun validation before release.
