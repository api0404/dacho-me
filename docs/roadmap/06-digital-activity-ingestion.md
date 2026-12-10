# 06 — Digital Activity: PostgreSQL ingestion and device lifecycle

**Status:** Deployed and verified with synthetic production data; owner pilot open
**Priority:** P1  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 02, 05 validated protocol and privacy boundary.

## Objective

Persist canonical digital activity safely in a separate account-scoped domain.

## Required context

- [Repository guide](../../AGENTS.md)
- [digital-activity-implementation.md](../digital-activity-implementation.md)
- [postgresql-regression-audit.md](../postgresql-regression-audit.md)
- [places.md](../places.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [x] Phase 2: add versioned PG migrations, distinct module/grants, device enrollment and revocation, token hashes and explicit ingestion limits. Keep movement Activity domain unchanged.
- [x] Implement typed transactional partition replacement with deterministic stream identity, source generation, revision and coverage. Empty valid snapshots may replace rows; missing streams must not erase unrelated data.
- [x] Provide bounded read/export/delete and retention paths, tombstones preventing resurrection, status/freshness and per-device privacy settings. Reuse reviewed Places auth/lifecycle patterns without sharing tokens.
- [ ] Integrate bridge protocol; test lost acknowledgments, delayed revisions, overlap, long AFK events, source reset, device revoke/rotate, tenant and module denial, deletion concurrent with retry and restart.
- [ ] Run authorized pilot backfill only after safety checks; measure data volumes and ingestion cost before introducing rollups.

## Acceptance criteria

- [x] Canonical storage is PostgreSQL; identical/reordered retries do not duplicate or resurrect data.
- [x] Actual account/module/device isolation, bounded validation, export and deletion are tested against PG.
- [x] Coverage, unknown and observed zero remain distinct; no raw titles or full URLs stored.

## Out of scope

UI, cross-domain correlations, generic semantic engine and new server-side SQLite.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [07-digital-activity-analytics-ui](07-digital-activity-analytics-ui.md).

## Checkpoint — 2026-12-10

- Canonical snapshots, devices, category rules and retention state live in PostgreSQL. Writes replace a single device/stream/UTC-hour snapshot transactionally. Revision and payload digest resolve retries. Retention watermarks and deletion tombstones reject stale replay. Account export contains a device/settings/rules manifest. Sanitized events are available through the bounded range export. Deletion covers intersecting whole UTC hours and the UI discloses that granularity. Re-enrollment after loss of local state uses a new device.
- The dedicated bearer credential is hashed at rest and checked with the device and module grant. The browser API uses the private host, origin and account checks. Export omits token material and clips events to exact local-day boundaries, including half-hour offsets. Disposable PostgreSQL tests covered validation, cross-account and module denial, retry, deletion, retention, authorization and export. Run `npm --prefix server run test:postgres` with a disposable `DATABASE_URL`.
- On the VPS, a short write pause produced a root-only local backup of the PostgreSQL database, managed files, configuration and release reference. Verified checksums, compared extracted files, restored into a separate PostgreSQL instance, matched migration checksums and selected existing tracker row counts, then rehearsed migrations and runtime grants there. Recurring off-host backup [02A](02a-off-host-backups.md) remains open. The owner directed proceeding with the verified local restore for this release.
- The existing migration runner applied 0018 and 0019 in production. The runtime role has schema `USAGE` and table `SELECT`, `INSERT`, `UPDATE`, `DELETE` on the six Digital Activity tables. Schema `CREATE` is denied.
- Public HTTPS confirmed health, sign-in protection, and authenticated reads for Weight, Training, Movement Activity, Nutrition, Goals and Places. A temporary synthetic account verified sign-in, device enrollment and status, accepted and duplicate uploads, overview, export, deletion and replay rejection, revocation and account deletion. Account and device cleanup was verified in PostgreSQL. Owner-device backfill and volume measurement remain open. [Validated release](https://github.com/api0404/dacho-me/actions/runs/48545277357), [production deployment](https://github.com/api0404/dacho-me/actions/runs/48545865542)
