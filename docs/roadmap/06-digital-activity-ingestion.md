# 06 — Digital Activity: PostgreSQL ingestion and device lifecycle

**Status:** Planned  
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

## Checkpoint

- Status: Planned
- Implementation commit: —
- Verification evidence: —
- Decisions / remaining work: —
