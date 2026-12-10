# 05 — Digital Activity: local collection and Windows bridge

**Status:** Implemented candidate; verification and pilot pending  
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

## Checkpoint — 2026-12-10

- Implemented: `agents/digital-activity/bridge.py`, local SQLite transport queue, user-scoped DPAPI, interactive enrollment/source selection/preview, optional domain upload, overlap probe, bounded reads, monotonic revisions, offline retry, durable pause/resume, token rotation, PowerShell install/uninstall and Windows executable CI workflow.
- Initial Windows packaging and unit-test run [48536985331](https://github.com/api0404/dacho-me/actions/runs/48536985331) passed for `c7382fb1`. Subsequent changes require the latest workflow result.
- Still required: verify installed ActivityWatch version(s), overlap behavior, actual local source completeness, DPAPI/task registration, restart/sleep/offline behavior and one-device pilot. No live upload was performed. PyInstaller is pinned; transitive build dependencies are not fully locked. Local browser enrichment deliberately fails closed when incognito evidence is absent. Poll/upload uses a roughly five-minute bounded reconciliation cycle rather than separate 60-second polling. One explicitly selected bucket per stream; multi-browser collection and authenticated AW server support are deferred.

Implementation: `445bb2b9`, `c7382fb1`, `7a559b40`, `d6e14d26`, `fa85fcbe` and current follow-up. Acceptance checkboxes remain open until evidence is recorded.
