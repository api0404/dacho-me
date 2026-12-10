# 05 — Digital Activity: local collection and Windows bridge

**Status:** Windows package verified in CI; physical pilot open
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
- [x] Create sanitized synthetic fixtures; document versions and API evidence. Decide Python standard-library plus packaged executable vs .NET based on actual Windows constraints.
- [ ] Phase 1: implement outbound bridge against mock server, deterministic replaceable UTC partitions, durable local queue, revision and retry/catch-up after offline/sleep. Local SQLite is transport state only.
- [x] Use interactive enrollment, OS-protected credentials, local preview and explicit upload consent. Remove titles/full URLs and sensitive query/path information before transmission. Provide pause, resume, status, sync-now and uninstall.
- [ ] Package and smoke-test per-user scheduled autostart without elevation; test durable pause, no duplicate instances, logs without secrets and offline recovery.

## Acceptance criteria

- [ ] Known local sessions reconcile with ActivityWatch; partition semantics and privacy filtering have deterministic tests.
- [ ] Windows installation, restart/offline/catch-up and pause/uninstall work on actual device or explicitly remain unverified.
- [x] No live uploads before separate enrollment/consent and validated ingestion; local collection independent of server.

## Out of scope

Production schema, dashboard, background Codex-time inference, remote shell/updater and automatic incognito tracking.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [06-digital-activity-ingestion](06-digital-activity-ingestion.md).

## Checkpoint — 2026-12-10

- Bridge 1.0.1 in release `d9a2772` uses deterministic UTC-hour snapshots, a local SQLite transport queue and persistent revisions. Retries honor a server throttle across manual sync and restart. Responses and acknowledgments are validated before advancing the queue. The installer locates the packaged executable and registers a per-user Scheduled Task without elevation using the enrolling user's SID.
- Tested the Python and Rust ActivityWatch servers from the official v0.14.3 Linux distribution with synthetic window, AFK and browser events. Both exposed version and bucket metadata and returned long/cross-hour events on overlap queries. This used actual upstream servers and test events. [ActivityWatch v0.14.3](https://github.com/ActivityWatch/activitywatch/releases/tag/v0.14.3)
- `python -m unittest discover -s agents/digital-activity -v` passed on Windows CI, including a real user-scoped DPAPI round trip. CI also parsed both PowerShell scripts and ran the packaged executable. The downloaded ZIP passed archive integrity and SHA-256 checks and includes `dist/bridge.exe`, both scripts and an install guide. [Windows run 48545277315](https://github.com/api0404/dacho-me/actions/runs/48545277315), [Windows ZIP](https://github.com/api0404/dacho-me/actions/runs/48545277315/artifacts/16404628749), [bridge README](../../agents/digital-activity/README.md)
- The physical pilot remains open. On Desktop and Laptop, confirm installer and Scheduled Task registration, logon/restart/standby and offline catch-up, late-heartbeat and source-reset behavior, pause/uninstall, and agreement with known local ActivityWatch sessions. No owner device was enrolled during release verification.
- The bridge polls on a roughly five-minute bounded reconciliation cycle and selects one bucket per stream. Browser upload is opt-in and fails closed when incognito evidence is absent. Multi-browser collection and authenticated ActivityWatch server support are deferred. PyInstaller is pinned and its transitive dependencies are only partially locked.

### Direct Windows installation

Digital Activity links to a standalone Windows executable. The client previews selected local sources, generates a device secret and opens the browser for explicit approval. The browser compares a short code and never receives the device secret. The request expires after ten minutes and successful approval consumes it atomically. The client retains the credential via DPAPI and registers a per-user logon task. See the [Windows client guide](../../agents/digital-activity/README.md) for installation and artifact publication.

Release `268ad47` went live on 2026-12-10 with PostgreSQL migration 0020. A fresh protected backup passed a real isolated restore and migration rehearsal before promotion. Windows CI ran the packaged GUI and registered a disposable per-user Scheduled Task. Production Chromium verified sign-in, pairing approval and the actual EXE download against the Windows CI artifact by SHA-256. A temporary synthetic device verified status and first ingestion. A second approval was denied, and test records were removed. The executable is unsigned. Physical installation on the owner’s Desktop and Laptop remains open. [Windows CI](https://github.com/api0404/dacho-me/actions/runs/48549206283), [release validation](https://github.com/api0404/dacho-me/actions/runs/48549208069), [production deployment](https://github.com/api0404/dacho-me/actions/runs/48549682116)
