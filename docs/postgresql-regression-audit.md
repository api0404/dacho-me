# Post-PostgreSQL regression test audit

**Date:** 2026-12-09  
**Status:** R1–R5 regression cases verified locally. Off-host recovery and R6–R9 remain open.\
**Baseline:** [pre-migration 6846fb1](https://github.com/api0404/dacho-me/tree/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c)  
**Reviewed:** [post-migration db8fed1](https://github.com/api0404/dacho-me/tree/db8fed1903f7b06c288fa94f69a90437c3991630) (includes deployed Boostcamp identity fix).  
**Evidence:** [baseline CI](https://github.com/api0404/dacho-me/actions/runs/48321161418), [post-fix CI](https://github.com/api0404/dacho-me/actions/runs/48392041330), [cutover verification](migration/progress.md).

## 1. Executive conclusion

The migration has a green full release suite and a meaningful real-PostgreSQL integration fixture, but lost substantial backend behavioral coverage. The most important loss is negative/security tests and complex mutation, retry and historical-identity cases. The new fixture is a good foundation, not a substitute for the complete previous contract suite. Mocked browser tests exercise UI behavior, not real server authorization, transactions or persistence. This is a static test-contract audit, not a coverage-instrumentation report or a demonstration of exploitable bugs. The original audit reviewed source and existing CI logs. The work package 01 evidence below records subsequent tests with synthetic data.

| Executed CI checks | Before | After |
| --- | ---: | ---: |
| Backend Node test cases | 114 | 46 |
| Frontend model tests | 35 | 33 |
| Playwright jobs | 23 | 21 |
| Python Boostcamp worker tests | 10 | 4 |
| Python release tests | 15 | 15 |
| Standalone real PostgreSQL integration script | — | Pass |

Both linked full runs passed. Counts are not code coverage and a script with many assertions cannot meaningfully be counted as one comparable unit test. Removed Notion-only functionality legitimately reduces the count. The backend Node suite lost 68 reported cases (59.6%); 14 test files and one helper were removed. Three surviving backend files (occupancy, weight, goals-model) lost scenarios. Two Notion browser jobs and a Python matching suite were removed. The new [509-line integration fixture](https://github.com/api0404/dacho-me/blob/db8fed1903f7b06c288fa94f69a90437c3991630/server/scripts/check-postgres-auth.mjs) tests migration replay, real Better Auth, owner CRUD, some MCP writes/retries, token replay, uploads, Places intake/delete and tracker reads. It must remain in CI.

## 2. Contract-level comparison at the cutover baseline

Priority: **P0** = data integrity/security regressions worth testing first; **P1** = important retained domain behavior; **P2** = secondary or lower-risk compatibility. A gap means absent or materially weaker direct assertions in the inspected suite, not proof the runtime is broken. Old file links refer to the exact baseline; inspect the current routes and intentional changes before porting any test.

| Priority | Legacy contract / source | Current evidence | Missing or weaker real-backend assertions |
| --- | --- | --- | --- |
| P0 | [Auth](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/auth.test.mjs), [module migration](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/module-migration.test.mjs) | Migrated hash/session/role/key, one grant check; mocked admin/session UI | Anonymous and cross-account resource requests; invite expiry, reuse and module defaults; session/API-key revocation; module changes; secure cookie flags; host and untrusted-origin rejection. Verify two actual accounts and a disabled-module account. |
| P0 | [MCP](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/mcp.test.mjs) | Owner consent, valid PKCE exchange, tools/list, selected calls, refresh replay invalidates access (fixture 439–492) | Wrong verifier/client/resource/redirect, code replay and expiry, consent account binding, origin isolation, wrong host, read-only scope rejecting writes, module removal and explicit revocation, actual SDK lifecycle, bounds and limits. Retest exact tool discovery after legitimate contract changes. |
| P0 | [Account deletion](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/account-deletion.test.mjs) | Mocked browser confirmation and owner protection, account export happy path | Actual password verification; owner protection; self/admin authorization; database cascade, sessions, API keys and OAuth revocation, file cleanup, scheduler state and cross-tenant survival. Test filesystem with isolated fixture directory. |
| P0 | [Fitness media](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/fitness-media.test.mjs), [Auth upload/sharing](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/auth.test.mjs#L611) | Imported attached-file sharing refusal, private media denial, upload receipt replay; mocked media UI | Cross-account association/read/write; direct and collection-mediated privacy; GPS metadata stripping; password/expiry/revocation; protected and range delivery; immutable lift share snapshot, opt-in PR/bodyweight stats, stale revision, parent/child deletion. Restore storage-level guard tests, not just UI refusals. |
| P0 | [Worker matching](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/worker/tests/test_set_matching.py), [Fitness late links](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/fitness-media.test.mjs#L170) | Native ingestion fixture 338–360 inserts two sets with the same provider ID, then repeats the identical payload; live cutover repaired 42 duplicates | Reimport an already migrated historical session and its original source-page/set IDs and associations; renamed exercise / normalized variant; duplicate provider IDs with changed positions, expansion and late completion; ambiguous match must not rewrite unrelated set; unchanged subsequent run, stable session/set IDs and linked media. |
| P0 | [Places](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/places.test.mjs) | One intake replay, overview count, full deletion and no resurrection; reconstruction unit suite; mocked Places UI | Wrong credentials, wrong host/insecure transport, revoked device, other tenant, disabled module; device rotation and linked sources; range deletion and backfill; secret-free exports and cache controls; geofence sync/removal confirmation; upstream tile request privacy and cooldown. |
| P1 | [Nutrition](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/nutrition.test.mjs) | Create food, repeated entry booking, totals, completion, MCP replay; mocked UI | Multiple tenants, unauthorized food/entry change, concurrent booking, changed intent and stale revision, edit/move/delete and aggregate reconciliation, historical nutrient/portion snapshots after catalog change, target history, null vs zero and day completeness, unit conversion and mixed batch successes/errors, time-window filtering and period comparisons. |
| P1 | [Goals routes](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/goals-routes.test.mjs) | Owner create + overview; retained evaluation models and mocked browser | Actual edit/delete, account/module checks, stale revision, retry, milestone reassignment/removal contract, persisted baseline and achieved date after later weaker performance, scheduler retry/concurrent change/restart. Adapt intentionally changed deletion semantics to current contract. |
| P1 | [Weight](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/weight.test.mjs) | Real repository replay, concurrency, stale revision, cross-account read/update, zero value; create HTTP + MCP | Route-level authorization, foreign record deletion, imported duplicate refusal, edit/delete through HTTP and MCP, date/unknown-time validation; retain existing repository and DST tests. |
| P1 | [Occupancy](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/occupancy.test.mjs#L124) | Forecast/model unit tests and admin/history smoke; production observed new rows | Admin-only credential updates, no secrets in responses, membership/share restrictions, private bedtime, observation/provider/model separation, original forecasts immutable across duplicate polls, 55/175 min as-of comparisons and export parity, actual collection job with simulated provider/session failures. No need to restore pre-cutover archived predictions, which were explicitly optional. |
| P1 | [Boostcamp routes](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/boostcamp.test.mjs), [Training](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/training.test.mjs) | Real ingestion and analytics read, worker normalization/duration tests; mocked training UI | Per-account credentials, schedule bounds and isolation, concurrent job claim, empty sync preserves last verified workout, bounded recent runs, late and partial data, duration conflict/unknown behavior, separate load conventions, missing RIR/order, stable IDs. |
| P1 | [Site basics](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/site-basics.test.mjs), [Auth](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/auth.test.mjs#L542) | Owner profile, public page, short link and account export; mocked UI | Tenant-scoped exports for every enabled native tracker, private defaults, verified email changes/session invalidation, support mail, deterministic pagination, HEAD not counting as a link visit, host separation. Replace Notion-shaped export assertions with native API contract. |
| P2 | [Library MCP](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/mcp.test.mjs#L417), [upload/media](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/auth.test.mjs#L580) | File metadata read, receipt, sharing guard, HEIC unit tests; mocked file UI | PDF page/text continuation and content scope, collection pagination and batch mutations, short-link confirmation, resumable interruption/owner recovery, malformed/oversized authenticated uploads, real video transcode, collection ZIP and admin expiry/size rules. Move privacy-critical assertions to P0. |

### Legitimately retired coverage

Do not restore the retired [Notion client](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/notion-client.test.mjs), [Notion provisioning](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/notion-setup.test.mjs), [Notion-specific activity](https://github.com/api0404/dacho-me/blob/6846fb1ad47af37b0723c4818c4a38d7a3bc9f5c/server/test/notion-activity.test.mjs) or their browser onboarding/analysis tests. Legacy Notion request recovery tokens, API retries, property IDs, trash/unlink repair and obsolete source configuration are not runtime contracts. The separate [Notion command adapter](notion-adapter-design.md) has its own tests; retired projection-specific tests are not runtime contracts. The legacy goals checklist import test belongs to offline migration verification if still supported, not normal runtime.

The old Python set matching implementation was removed legitimately, but its identity and ambiguity invariants survive in PostgreSQL ingestion and need new tests there. Preserve provider duration/normalization cases still relevant. Keep UI coverage and adapt fixtures that still claim Notion configuration is required; do not make real backend tests pass by mocking the server under test.

## 3. Specific high-risk findings and first test cases

### A. Reproduce the actual production duplicate-set failure

The [cutover report](migration/progress.md) documents 42 additional sets, reconciliation preserving all 347 original set IDs and both recordings, then a clean 203-set sync. The current [ingest code](https://github.com/api0404/dacho-me/blob/db8fed1903f7b06c288fa94f69a90437c3991630/server/src/domains/training/ingest.ts) searches by session, provider exercise ID, mode, per-side, provider set ID and position. The CI fixture does not start with imported historical sets or an associated recording. Use synthetic legacy records (no private workout dump):

1. Import a historical session with arbitrary original IDs and stable source-page IDs, variant labels different from the new provider label, and one attached private Library recording.
2. Run the same normalized provider payload twice: zero extra sets; original IDs, source IDs, exercise series and media association survive. Assert exact row count, not just uniqueness of generated IDs.
3. Add a late set and correct an existing value including RIR 0; assert only intended create/update, preserved unrelated IDs and correct derived progression.
4. Test shared provider IDs, reordered positions and ambiguous matches. Assert each incoming set claims at most one existing set and each existing set is matched at most once per workout; explicitly hold ambiguous cases instead of silently reassigning media. The current query operates set-by-set and needs this invariant verified, not assumed.
5. Exercise two accounts with identical provider identifiers and overlapping syncs. Verify no cross-account matches or duplicate writes.

Do not turn the production repair into a recurring deduplication job. Fix ingestion and protect the invariant at its write boundary.

### B. Real authorization matrix

Use at least owner A, owner B, and an account without relevant grants, with actual sign-in and scoped MCP access. For every sensitive resource test owner read/write success, anonymous denial, wrong account denial (including direct IDs), removed-module denial, and revoked credentials denial. Test actual Fastify injection or real HTTP plus PostgreSQL rows; a mocked browser success is not sufficient. For media, include the file host, direct URL, short link, collection, preview and byte range. Confirm failed mutations leave state unchanged.

### C. Atomic request receipts and fault boundaries

[postgres-receipt.ts](https://github.com/api0404/dacho-me/blob/db8fed1903f7b06c288fa94f69a90437c3991630/server/src/domains/integrations/postgres-receipt.ts) opens a PostgreSQL transaction for the receipt but calls a save callback without passing that transaction client. Review each caller to establish whether the canonical mutation participates in the same transaction or has independent idempotency. This is a static risk, not a demonstrated defect. Test simultaneous identical requests, different payload with reused key, failure between mutation and receipt finalization, and retry after lost HTTP response. Require either atomic mutation/receipt commit or a proven durable replay protocol; never simply delete receipt rows to make a test pass.

## 4. Implementation backlog

Add independent named tests, using existing real PostgreSQL fixture infrastructure rather than reintroducing SQLite. Suggested filenames are proposals, not existing files. Start with a shared disposable-database helper extracted from the current integration script. Keep the existing migration smoke script running. Each test must be discoverable and failures must fail full CI; do not catch and ignore unexpected errors. No production deployment until a changed behavior is deliberately reviewed and tested.

| Package | Scope / deliverable | Priority |
| --- | --- | --- |
| R1 | `training-ingest.pg.test.mjs`: migrated ID/recording regression and matching matrix, provider duplicate IDs and ambiguous growth | P0 |
| R2 | `auth-security.pg.test.mjs`: account/module/host/origin matrix, invite and key/session lifecycle | P0 |
| R3 | `mcp-security.pg.test.mjs`: OAuth negative paths, token lifecycle and scope isolation; receipt failure/replay cases | P0 |
| R4 | `library-privacy.pg.test.mjs`, `account-deletion.pg.test.mjs`: file and media privacy across access paths, actual cascade/revocation and disk cleanup | P0 |
| R5 | `places.pg.test.mjs`: device auth, tenant isolation, ranges and resurrection, linked sources and geofence lifecycle, provider request privacy | P0 |
| R6 | `nutrition.pg.test.mjs`: snapshots, CRUD, idempotency, mixed batches, history, completion and time filters | P1 |
| R7 | `goals-body.pg.test.mjs`, `boostcamp.pg.test.mjs`: persistence, scheduler/restart, worker claims, weight API and analytics contracts | P1 |
| R8 | `occupancy.pg.test.mjs`: immutable original snapshots, provider/observation separation, as-of comparison, ACLs and collection jobs | P1 |
| R9 | Native site/export and content/media-processing parity, remaining browser fixture cleanup | P1/P2 |

Run targeted real-database tests first, then full CI. Existing [release check](../infra/release/check.sh) executes the PostgreSQL fixture and Node/Playwright/Python suites. If separate PG tests are added, provide an explicit script and make it mandatory in full validation. Use deterministic synthetic fixtures, fixed times where needed, separate test accounts, fake upstreams, isolated upload/temp directories, and explicit cleanup. Never use live credentials or production backup data in CI. Prefer case-level reporting over a single 500-line pass message. Do not optimize the suite by removing meaningful checks or weakening assertions.

## 5. Work package 01 evidence

The named suites run against PostgreSQL 16 with a separate database per test file. The release backend job runs them alongside the [migration smoke test](../server/scripts/check-postgres-auth.mjs) and the existing backend tests. See [the checkpoint](roadmap/01-postgres-regressions-core.md#checkpoint) for the implementation commit and validation results.

| Finding | Evidence |
| --- | --- |
| R1 | [Training ingest](../server/test/postgres/training-ingest.pg.test.mjs) reimports historical IDs and source pages across tenants, preserves the original exercise series and linked recording through rename and correction, holds competing matches, and verifies stable progression and attachment counts after an out-of-order late set. Repeated and concurrent imports keep exact set and session counts. |
| R2 | [Auth security](../server/test/postgres/auth-security.pg.test.mjs) signs in real accounts, checks secure cookies and host and origin restrictions, tests tenant and module denial against stored state, and exercises invitation expiry, reuse, and grants, plus session and upload-key revocation. |
| R3 | [MCP security](../server/test/postgres/mcp-security.pg.test.mjs) tests PKCE, client and redirect binding, resource, consent, expiry, concurrent exchange, refresh replay, and revocation. The official SDK initializes and exercises scope-filtered discovery, tool calls, tenant ownership and input limits over Fastify's HTTP handlers. |
| R3 receipts | [Write receipts](../server/test/postgres/write-receipts.pg.test.mjs) test canonical rows after concurrent requests, changed intent with the same key, lost-response retries, and PostgreSQL exceptions raised during receipt finalization. |

Receipt callers share the transaction through the existing PostgreSQL connection helpers. The audit covered Body writes and corrections, nutrition food saves, logging, corrections and targets, Goals and milestone writes and removals, Fitness Media attachments via HTTP and MCP, and Library collections, short links and sharing. Nutrition's response balances are recalculated after item operations. Each successful item's result stays in its receipt.

Milestone batches now bind the full input, including assignments and new goals. The batch receipt commits with the mutation, and savepoints allow validation failures in one item to leave successful items intact. The original milestone-row receipt still preserves the milestone ID on a retry of an older request. Older receipts cannot reproduce historical per-item results that were never recorded.

## 6. Work package 02 evidence

| Finding | Evidence |
| --- | --- |
| R4 account deletion | [Account deletion](../server/test/postgres/account-deletion.pg.test.mjs) exercises real passwords, owner protection, admin and self-service boundaries, wrong confirmation, deletion during a scheduler lease, revocation of sessions, API keys, OAuth and OwnTracks credentials, database cascade and disk cleanup. An unrelated account retains its files, records, credentials and access. |
| R4 media privacy | [Library privacy](../server/test/postgres/library-privacy.pg.test.mjs) runs EXIF GPS removal through a real upload and checks direct, short-link, collection/ZIP, preview and byte-range authorization. It tests protected passwords, expiry and revocation, verifies database-level sharing guards, and verifies immutable lift details, opt-in stats, stale preview rejection and child removal. |
| R5 Places privacy | [Places](../server/test/postgres/places.pg.test.mjs) exercises device credentials, TLS/host checks, tenant and module isolation, rotation, revocation, offline backfill, linked-source reconstruction, account-wide range tombstones, geofence sync and removal acknowledgement, secret-free exports and the account-scoped upstream tile cache and cooldown. |
| Recovery | [Isolated restore](../server/test/postgres/restore.pg.test.mjs) restores a synthetic PostgreSQL dump and a matching file archive with checksums, then boots a fresh app process and verifies ownership, records, files, credentials and migration history. [Recovery runbook](../infra/release/recovery.md) records the current operational gap and proposed off-host plan. |

OwnTracks non-TLS testing covers the Fastify ingress contract. The production reverse proxy and an actual iPhone remain outside the synthetic tests. The upload metadata check uses a generated image, and the lift range check uses a synthetic byte payload. See the [package checkpoint](roadmap/02-postgres-regressions-recovery.md#checkpoint) for validation results.

### Scheduled R6–R9 follow-up

| Finding | When | Minimum scope |
| --- | --- | --- |
| R6 Nutrition | Before extending Nutrition writes in package 04 | Native snapshot and conversion parity, corrections, concurrent and mixed booking batches, completion, target history and time-window filters. Measure native catalog reads while touching this domain. |
| R7 Goals, Body, Boostcamp and Training | Before adding write flows or consumers in packages 04 and 08 | Goal reconciliation across restarts, persisted outcomes and revisions, Body corrections and import edge cases, Boostcamp claims and partial runs, Training duration/load semantics and analytics. |
| R8 Gym Occupancy | Before modifying forecast collection or exposing occupancy history to another module | Provider and model snapshot separation, immutability, memberships, as-of horizon parity and simulated failures. |
| R9 Site, account export and Library content | Before expanding Library content or public/export workflows | Native account export completeness, email and support routes, pagination and HEAD behavior, PDF continuation and non-privacy media processing. |

## 7. Exit criteria

- P0 cases are implemented and pass on real PostgreSQL, including the production duplicate-set reproduction.
- Every retained legacy contract in section 2 is either covered by a named new/existing assertion or explicitly retired with a reason; record the exact test path, case and CI run. P1/P2 gaps may be deferred with an explicit decision, not silently marked covered.
- Full CI passes without adding skips, weakening security checks or hiding retries; review elapsed time separately.
- New bug findings are fixed with targeted regression tests in the same patch. No production state changes as part of the audit.
- Native PostgreSQL remains the only runtime data store; no legacy adapter or schema compatibility layer restored just for testing.

This audit does not claim exhaustive branch coverage, absence of bugs, or independent verification of production data. The historical test count is context, not a target to inflate. Update this document with evidence as packages land.

## 2026-12-10 follow-up: Journal and projection retirement

[CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped. Three Journal PostgreSQL regressions cover tenant/module isolation and retained references, immutable scale/revision/replay semantics, and period/event deduplication. Retirement tests check dry run, repeatability and protected identities. Removed projection-only tests reflect the deleted runtime, not a restoration of full R6–R9 parity. Preserve the remaining regression backlog and backup gate. See [current status](current-status.md).
