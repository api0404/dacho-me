# 05 — Digital Activity: local collection and Windows bridge

**Status:** Planned  
**Priority:** P1  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** Local phase 0 can begin immediately; full feature releases follow 02. Notion completion is a sequencing preference, not a technical dependency.

## Objective

Start collecting otherwise unavailable historical desktop/laptop usage and prove a privacy-preserving bridge before backend/UI investment.

## Required context

- [Repository guide](../../AGENTS.md)
- [digital-activity-implementation.md](../digital-activity-implementation.md)
- [places.md](../places.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] Phase 0: install ActivityWatch on an explicitly enrolled own Windows machine; verify window/AFK/browser watcher behavior, long events, cross-hour retrieval, source resets and matching against local UI. Preserve local history for later authorized backfill.
- [ ] Create sanitized synthetic fixtures; document versions and API evidence. Decide Python standard-library plus packaged executable vs .NET based on actual Windows constraints.
- [ ] Phase 1: implement outbound bridge against mock server, deterministic replaceable UTC partitions, durable local queue, revision and retry/catch-up after offline/sleep. Local SQLite is transport state only.
- [ ] Use interactive enrollment, OS-protected credentials, local preview and explicit upload consent. Remove titles/full URLs and sensitive query/path information before transmission. Provide pause, resume, status, sync-now and uninstall.
- [ ] Package and smoke-test per-user scheduled autostart without elevation; test durable pause, no duplicate instances, logs without secrets and offline recovery.

## Acceptance criteria

- [ ] Known local sessions reconcile with ActivityWatch; partition semantics and privacy filtering have deterministic tests.
- [ ] Windows installation, restart/offline/catch-up and pause/uninstall work on actual device or explicitly remain unverified.
- [ ] No live uploads before separate enrollment/consent and validated ingestion; local collection independent of server.

## Out of scope

Production schema, dashboard, background Codex-time inference, remote shell/updater and automatic incognito tracking.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [06-digital-activity-ingestion](06-digital-activity-ingestion.md).

## Checkpoint

- Status: Planned
- Implementation commit: —
- Verification evidence: —
- Decisions / remaining work: —
