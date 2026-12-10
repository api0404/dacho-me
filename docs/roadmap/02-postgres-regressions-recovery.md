# 02 — PostgreSQL regressions: privacy and recovery

**Status:** Planned  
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

- [ ] R4: verify real account deletion authorization and cascade, owner protection, credential revocation, file cleanup and survival of unrelated tenants. Test direct, short-link, collection, preview and byte-range media access, metadata stripping, expiry and immutable lift shares.
- [ ] R5: cover Places device credentials, wrong host/tenant, disabled module, rotation, revocation, range deletion, backfill, linked sources, geofences, export and tile-provider privacy. Prove old ingestion cannot resurrect deleted records.
- [ ] Inspect actual backup setup and document consistent PostgreSQL dumps/backups, coordinated upload files and required key/config recovery, encrypted off-host retention, monitoring and restore procedure. Agree recovery targets before treating them as commitments.
- [ ] Restore in isolation with authorization, representative accounts, records, files and integrations; document test date, limitations, and rollback compatibility. Do not copy production data into public Git or CI.
- [ ] Re-triage TD-007/023/025 as legacy/superseded candidates and other technical debt against the native PG implementation. Schedule R6–R9 explicitly, not as silently completed.

## Acceptance criteria

- [ ] All R1–R5 P0 audit contracts covered or explicitly retired with reviewed justification; full CI green.
- [ ] Documented recurring backup and restore plan plus evidence of isolated recovery; any inaccessible infrastructure remains a named blocker.
- [ ] Update audit and debt backlog with exact test paths, evidence and remaining P1/P2 items.

## Out of scope

Unrelated refactors and unapproved production changes. The migration dump restore is not proof of recurring backups.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [03-notion-read-mvp](03-notion-read-mvp.md).

## Checkpoint

- Status: Planned
- Implementation commit: —
- Verification evidence: —
- Decisions / remaining work: —
