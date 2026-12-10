# 06 — Digital Activity: PostgreSQL ingestion and device lifecycle

**Status:** Implemented candidate; verification and pilot pending  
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

- [ ] Phase 2: add versioned PG migrations, distinct module/grants, device enrollment and revocation, token hashes and explicit ingestion limits. Keep movement Activity domain unchanged.
- [ ] Implement typed transactional partition replacement with deterministic stream identity, source generation, revision and coverage. Empty valid snapshots may replace rows; missing streams must not erase unrelated data.
- [ ] Provide bounded read/export/delete and retention paths, tombstones preventing resurrection, status/freshness and per-device privacy settings. Reuse reviewed Places auth/lifecycle patterns without sharing tokens.
- [ ] Integrate bridge protocol; test lost acknowledgments, delayed revisions, overlap, long AFK events, source reset, device revoke/rotate, tenant and module denial, deletion concurrent with retry and restart.
- [ ] Run authorized pilot backfill only after safety checks; measure data volumes and ingestion cost before introducing rollups.

## Acceptance criteria

- [ ] Canonical storage is PostgreSQL; identical/reordered retries do not duplicate or resurrect data.
- [ ] Actual account/module/device isolation, bounded validation, export and deletion are tested against PG.
- [ ] Coverage, unknown and observed zero remain distinct; no raw titles or full URLs stored.

## Out of scope

UI, cross-domain correlations, generic semantic engine and new server-side SQLite.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [07-digital-activity-analytics-ui](07-digital-activity-analytics-ui.md).

## Checkpoint — 2026-12-10

- Implemented migrations `0018-digital-activity.sql` and `0019-digital-activity-privacy.sql`, separate `digital_activity` grant, hashed device credentials, rotation/revocation, configurable browser consent, UTC-hour replaceable snapshots with revision/digest, typed validation, bounded ingestion, monotonic retention watermark and deletion tombstones, bounded export, account cascade and retention housekeeping.
- Browser access uses the existing private host and origin guards. Device API uses dedicated bearer credentials, TLS proxy boundary and explicit grant checks. No token hashes exported. Account export contains a device/settings/rules manifest; actual sanitized history uses the separate bounded range export, not an unbounded account payload.
- Deliberate limit: range deletion removes intersecting whole UTC-hour partitions up to the current hour and blocks their replay, disclosed in UI. Sub-hour delete is not supported. Re-enrollment after lost local state uses a new device rather than an implicit generation reset. Per-partition invalid input is rejected without replacing the prior snapshot.
- Real-PG tests: `server/test/postgres/digital-activity.pg.test.mjs`; synthetic unit tests and final CI pending. Production deployment requires both migrations, runtime role privileges for the new schema, and operational gate 02A.

Implementation: `445bb2b9`, `c7382fb1`, `7a559b40`, `d6e14d26`, `fa85fcbe` and current follow-up. Acceptance checkboxes remain open until evidence is recorded.
