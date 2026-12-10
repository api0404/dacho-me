# 01 — PostgreSQL regressions: core identity and authorization

**Status:** Implemented and verified locally\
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

- [x] Extract a reusable disposable PostgreSQL fixture from the existing integration script; retain the migration smoke test and register named tests in mandatory full CI.
- [x] R1: reproduce migration-era Boostcamp duplicate-set repair with synthetic historical IDs and linked media. Exercise renamed exercises, duplicate provider IDs, ambiguous expansion, late sets and repeated imports across two tenants.
- [x] R2: test actual sign-in, anonymous and wrong-tenant access, disabled modules, invite expiry/reuse, session and API-key revocation, secure cookies, host/origin restrictions.
- [x] R3: exercise OAuth PKCE, wrong client/resource/redirect/verifier, expiry/replay, consent binding, refresh and revocation, scope enforcement, SDK lifecycle and tool bounds.
- [x] Audit postgres-receipt callers: prove atomic mutation/receipt commit or durable replay. Reproduce concurrent requests, changed payload with reused key, lost response and injected failure between writes.

## Acceptance criteria

- [x] Named real-PG assertions reproduce each R1–R3 contract; reimport preserves original IDs and linked recordings.
- [x] Denied operations leave canonical state unchanged; replay cannot create extra mutations.
- [x] Full CI runs new tests and existing smoke checks without weakened assertions; update R1–R3 evidence in audit.

## Out of scope

R4–R9, new modules, production repair scripts. Never access production records from tests.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [02-postgres-regressions-recovery](02-postgres-regressions-recovery.md).

## Checkpoint

**Status** Implemented and verified locally on 2026-12-10.

**Implementation commit** `8d55185356e63ae2202298ad70287be3195ba010`

| Verification command | Result |
| --- | --- |
| `npm run check` and `npm run build` | Type checks and production builds passed. The server was rebuilt and rechecked after the final recording-resolution change. |
| `npm --prefix server run test:postgres` | All 15 named cases passed on disposable PostgreSQL 16.16 using synthetic data. See the [R1–R3 evidence and receipt caller audit](../postgresql-regression-audit.md#5-work-package-01-evidence). |
| `npm --prefix server run check:postgres-auth` | The existing historical-import and migration smoke assertions passed on the same disposable cluster. |
| `npm --prefix server run test:built` and `npm --prefix client test` | All 46 backend and 33 client tests passed. |
| `npm --prefix client run test:browser -- --all-engines` | All 21 Playwright jobs passed, including both WebKit PWA modes and the PostgreSQL-backed standalone fixture. The local run used isolated WebKit libraries. |
| `python -B -m unittest discover -s tests -p 'test_*.py'` from `worker/` | All 4 worker tests passed with the pinned provider revision. |
| `python3 -B -m unittest discover -s infra/release -p 'test_*.py'` | All 15 release tests passed. |
| `python3 -B -m unittest discover -s infra/shortcuts -p 'test_*.py'` | The Shortcut test passed. |

Boostcamp matches the whole incoming set list against the original rows, holds ambiguous updates for review, and preserves linked recordings when a late set reuses a provider ID. Browser requests with upload keys also obey the origin guard. New milestone batches replay the full response, while older receipts retain the original milestone ID and lack the historical per-item results.

The [full release check](../../infra/release/check.sh) now requires the named PostgreSQL suites and retains the smoke run. Its test suites passed locally. A hosted GitHub Actions run and production deployment are pending. Package 02 owns R4–R5 and the rest of the P0 release gate.
