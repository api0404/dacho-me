# 01 — PostgreSQL regressions: core identity and authorization

**Status:** Planned  
**Priority:** P0  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** Completed PostgreSQL cutover.

## Objective

Restore real-backend regression coverage for R1–R3 before extending the production system.

## Required context

- [Repository guide](../../AGENTS.md)
- [postgresql-regression-audit.md](../postgresql-regression-audit.md)
- [progress.md](../migration/progress.md)
- [mcp-connector.md](../mcp-connector.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] Extract a reusable disposable PostgreSQL fixture from the existing integration script; retain the migration smoke test and register named tests in mandatory full CI.
- [ ] R1: reproduce migration-era Boostcamp duplicate-set repair with synthetic historical IDs and linked media. Exercise renamed exercises, duplicate provider IDs, ambiguous expansion, late sets and repeated imports across two tenants.
- [ ] R2: test actual sign-in, anonymous and wrong-tenant access, disabled modules, invite expiry/reuse, session and API-key revocation, secure cookies, host/origin restrictions.
- [ ] R3: exercise OAuth PKCE, wrong client/resource/redirect/verifier, expiry/replay, consent binding, refresh and revocation, scope enforcement, SDK lifecycle and tool bounds.
- [ ] Audit postgres-receipt callers: prove atomic mutation/receipt commit or durable replay. Reproduce concurrent requests, changed payload with reused key, lost response and injected failure between writes.

## Acceptance criteria

- [ ] Named real-PG assertions reproduce each R1–R3 contract; reimport preserves original IDs and linked recordings.
- [ ] Denied operations leave canonical state unchanged; replay cannot create extra mutations.
- [ ] Full CI runs new tests and existing smoke checks without weakened assertions; update R1–R3 evidence in audit.

## Out of scope

R4–R9, new modules, production repair scripts. Never access production records from tests.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [02-postgres-regressions-recovery](02-postgres-regressions-recovery.md).

## Checkpoint

- Status: Planned
- Implementation commit: —
- Verification evidence: —
- Decisions / remaining work: —
