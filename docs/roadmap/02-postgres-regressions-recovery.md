# 02 — PostgreSQL regressions: privacy and recovery

**Status:** Privacy and isolated recovery verified locally. Off-host recovery pending.\
**Priority:** P0  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 01; use its shared PostgreSQL fixture.

## Objective

Close the remaining P0 release gates and verify recoverability before larger feature releases.

## Required context

- [Repository guide](../../AGENTS.md)
- [postgresql-regression-audit.md](../postgresql-regression-audit.md)
- [technical-debt-backlog.md](../technical-debt-backlog.md)
- [progress.md](../migration/progress.md)
- [cutover.md](../migration/cutover.md)
- [README.md](../../infra/release/README.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [x] R4: verify real account deletion authorization and cascade, owner protection, credential revocation, file cleanup and survival of unrelated tenants. Test direct, short-link, collection, preview and byte-range media access, metadata stripping, expiry and immutable lift shares.
- [x] R5: cover Places device credentials, wrong host/tenant, disabled module, rotation, revocation, range deletion, backfill, linked sources, geofences, export and tile-provider privacy. Prove old ingestion cannot resurrect deleted records.
- [x] Inspect actual backup setup and document consistent PostgreSQL dumps/backups, coordinated upload files and required key/config recovery, encrypted off-host retention, monitoring and restore procedure. Agree recovery targets before treating them as commitments.
- [x] Restore in isolation with authorization, representative accounts, records, files and integrations; document test date, limitations, and rollback compatibility. Do not copy production data into public Git or CI.
- [x] Re-triage TD-007/023/025 as legacy/superseded candidates and other technical debt against the native PG implementation. Schedule R6–R9 explicitly, not as silently completed.

## Acceptance criteria

- [x] All R1–R5 P0 audit contracts covered or explicitly retired with reviewed justification; full CI green.
- [x] Documented recurring backup and restore plan plus evidence of isolated recovery; any inaccessible infrastructure remains a named blocker.
- [x] Update audit and debt backlog with exact test paths, evidence and remaining P1/P2 items.

## Out of scope

Unrelated refactors and unapproved production changes. The migration dump restore is not proof of recurring backups.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [02A — recurring off-host backups](02a-off-host-backups.md), before package 03.

## Checkpoint

**Status** R4–R5 and the synthetic restore verified locally on 2026-12-10. Production recovery readiness remains open.

**Implementation commit** `77c141b705259bb9a5aa3e35a91e63a7201f8d00`

| Verification command | Result |
| --- | --- |
| `npm run check` and `npm run build` | Type checks and production builds passed. |
| `npm --prefix server run test:postgres` | All 25 named cases passed on disposable PostgreSQL 16.16. Package 02 adds 10 cases for [account deletion](../../server/test/postgres/account-deletion.pg.test.mjs), [Library privacy](../../server/test/postgres/library-privacy.pg.test.mjs), [Places](../../server/test/postgres/places.pg.test.mjs), and [restoration](../../server/test/postgres/restore.pg.test.mjs). |
| `npm --prefix server run check:postgres-auth` | The existing historical-import and migration smoke assertions passed. |
| `npm --prefix server run test:built` and `npm --prefix client test` | All 46 backend and 33 client tests passed. |
| `npm --prefix client run test:browser -- --all-engines` | All 21 jobs passed, including both WebKit PWA modes and the PostgreSQL-backed standalone fixture. |
| `python -B -m unittest discover -s tests -p 'test_*.py'` from `worker/` | All 4 worker tests passed with the pinned provider revision. |
| `python3 -B -m unittest discover -s infra/release -p 'test_*.py'` | All 15 release tests passed. |
| `python3 -B -m unittest discover -s infra/shortcuts -p 'test_*.py'` | The Shortcut test passed. |

The full release check already discovers these suites through `test:postgres`. All of its test suites passed locally. Hosted [CI run 48502695394](https://github.com/api0404/dacho-me/actions/runs/48502695394) passed for `8e0da4c8`.

The [recovery runbook](../../infra/release/recovery.md) records the verified cutover archive, disabled WAL archiving, and the proposed recurring capture and restore procedure. TD-001 and the operational portion of the P0 release gate await an approved off-host destination, recurring monitoring and retention, and a timed off-host restore against agreed RPO and RTO. The isolated test used synthetic data, so it establishes restore mechanics and application behavior. No production recovery target or deployment was scheduled. The operational work now has its own [package 02A](02a-off-host-backups.md); this separation does not waive the release gate.

The [audit](../postgresql-regression-audit.md#6-work-package-02-evidence) records the verified contracts and schedules R6–R9. The [debt backlog](../technical-debt-backlog.md#prioritized-queue) distinguishes retired Notion and SQLite work from remaining native PostgreSQL issues.
