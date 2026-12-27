# Verification plan and evidence

Status: partial rehearsal on PostgreSQL 16. The live application remains on its current sources. The full import, restore and cutover checks remain open.

## Audit evidence

- Baseline Git tree enumerated without truncation; source/schema and writer paths cross-checked through code searches and direct reads.
- Connected Notion schema metadata checked for food catalog, food entries, daily log, Weight, Body, plan/log, Activity, Goals, Milestones, AI Activity. A protected extract captures 19 accessible sources, including all 11 configured-owner sources. The remaining eight legacy bindings are documented in the protected extract.
- Main SQLite, worker SQLite, tile cache, external Notion sources, file storage and browser-local state identified. Production-only reconciliation remains open.
- CI documentation path-filter change is a separate commit. Its configuration can be inspected; GitHub workflow execution status is independent from this migration plan.

## Test matrix by package

Use existing tests first, then extend them with real PostgreSQL integration fixtures. Do not assume test names imply full coverage. Review each test's assertions. The current backend test environment uses SQLite; replace/adapt fixtures and include realistic Postgres schema and separate databases per test run.

| Domain | Existing tests / entry points | New acceptance tests |
| --- | --- | --- |
| PG foundation | server/scripts/build.mjs; server/src/app.ts | empty DB migration, upgrade from previous version, concurrent migration runner, rollback on failure, pool shutdown, transaction connection isolation, DB down/schema mismatch health |
| Identity/Auth | server/test/auth.test.mjs, module-migration.test.mjs, site-basics.test.mjs; client/tests/session-smoke.mjs, admin-modules-smoke.mjs | import password hash/account, fresh sign-in with the migrated account, existing API key, invite race and max uses, revocation/expiry, case-insensitive slug collisions, two-account isolation |
| Public pages/Library | server/test/site-basics.test.mjs, fitness-media.test.mjs; client/tests/files-smoke.mjs, files-actions-browser.mjs, public-site-browser.mjs, hosts-smoke.mjs, fitness-media-browser.mjs | file metadata/bytes and pending/completed upload retry parity, root slug and order, collections membership, password/expiry/share, concurrent visibility changes, old lift snapshot and token |
| Account export/deletion | server/test/account-deletion.test.mjs; client/tests/account-deletion-browser.mjs | all user-owned PG data, archives and disk cleanup; no other account deletion; stale retry cannot resurrect removed data; optional adapter failure visible |
| Nutrition | server/test/nutrition.test.mjs, mcp.test.mjs; client/tests/nutrition-model.test.mjs, nutrition-smoke.mjs | legacy manual day without entries, rollup vs stored totals, profile edits preserve historical macro snapshot, null/estimate/time/unit, target history, duplicate days, stale revisions, idempotency across restart |
| Weight/Body | server/test/weight.test.mjs, mcp.test.mjs; client/tests/weight-model.test.mjs, weight-smoke.mjs | individual readings, same-day median, date-only versus datetime, dynamic field names, optional weight metadata, old booking retry, media links and goal target precedence |
| Training/Boostcamp | server/test/training.test.mjs, boostcamp.test.mjs, fitness-media.test.mjs; client/tests/training-model.test.mjs, training-smoke.mjs, boostcamp-overview-smoke.mjs; worker/tests/test_durations.py, test_recent_workouts.py, test_set_matching.py | deterministic old session/series/set IDs, duplicate newest selection, unknown load mode, per-side and assist, duration units, inactive plan slots, late set reconcile, rotated refresh token, pending/confirmed state and crash retries |
| Activity | server/test/activity-model.test.mjs, activity-shortcut-download.test.mjs; infra/shortcuts/test_workflow.py | real zero vs absent, partial/current day, DST 23/25-hour days, timestamp high-water, lost response/duplicate batch, same source ownership, old Shortcut key/payload |
| Places | server/test/places.test.mjs, places-reconstruction.test.mjs; client/tests/places-smoke.mjs, places-appearance-model.test.mjs | raw source+fingerprint/ordering, linked source ownership, deleted range/replay/retention, sparse visits, geofence queue, device revocation, zone reclassification, tile opt-in |
| Occupancy | server/test/occupancy.test.mjs, occupancy-forecast.test.mjs | original poll and provider forecast keys, duplicate slot, scores for retained forecast series, source timezone, sharing/admin restriction, retry and single claim across processes |
| Goals | server/test/goals-model.test.mjs, goals-routes.test.mjs; client/tests/goals-model.test.mjs, goals-browser.mjs | baseline/achievement parity, read-only GET, scheduler reconciliation and retries, target ownership, archived definition history, milestone delete preview |
| MCP/Notion | server/test/mcp.test.mjs, notion-client.test.mjs, notion-setup.test.mjs, notion-activity.test.mjs; client/tests/notion-analysis-browser.mjs, notion-onboarding.mjs | OAuth replay/rotation, per-scope permission, no Notion dependency in canonical service, stale external projection, remote lost create response, duplicate commands and conflicting revisions, permission revocation and cleanup |
| Cross-module UI | server/test/home-routes.test.mjs; client/tests/home-model.test.mjs, records-model.test.mjs, grid-smoke.mjs, pwa-smoke.mjs, standalone-browser.mjs | fresh account with no Notion; existing routes and record refresh; pending browser booking after storage switch; no intentional UI redesign |
| Release | infra/release/test_candidate.py, test_release.py, test_site_config.py | exact artifact version, DB compatibility gate, migration locking, backup/restore rehearsal, before/after authority switch rollback behavior |

## Parity report (private data stays outside Git)

- Record exact source snapshot, target migration version, code commit, extraction interval and timezone.
- Compare table/source counts per owner and time range; compare normalized field-level hashes or direct keyed values with documented conversions. Preserve all original source rows even if UI filters them.
- Validate PK uniqueness, foreign keys, cross-account isolation, sequence next values, source mapping completeness, deleted/archived behavior and missingness.
- Verify file bytes, posters, pending uploads and public image BLOB checksums against metadata; verify optional archived images.
- Compare representative old/new API results using fixed clock and same snapshots: nutrition per-day status and totals/targets, weight medians, body fields, training sessions/exercises/progress, Activity hourly completeness, Places reconstructed visits, occupancy forecast scores and Goals.
- Separate intentionally changed representation (e.g. boolean vs 0/1 internally) from API semantic change. Log every discrepancy with reason and approved resolution. No blanket tolerance for missing records.
- If old browser sessions are omitted, verify that a stale cookie leads to sign-in and the new session restores access to the existing account and grants. Record whether the historical dacho.me model forecast archive was imported. If omitted, report the archive coverage gap and verify that new forecasts are recorded normally.
- Run a second import and verify no duplicate or changed record. Interrupt midway and resume. Test lost response and old request retry after cutover.
- Exercise backup restoration in isolated environment and prove restored data passes parity checks.

## Rehearse completed import packages

Build the server and set `DACHO_TEST_POSTGRES_URL` to an isolated PostgreSQL server where the test role can create and drop a disposable database.

```sh
npm --prefix server run build
npm --prefix server run check:postgres-auth
```

For protected snapshot rehearsal, use a fresh isolated database and set `DATABASE_URL`, `DACHO_SQLITE_BACKUP`, and `DACHO_NOTION_BACKUP` without exposing their values.

```sh
npm --prefix server run migrate:postgres
npm --prefix server run import:postgres-sqlite
npm --prefix server run stage:postgres-notion
npm --prefix server run import:postgres-body
```

These commands apply the currently implemented packages. Keep rehearsal snapshots outside Git and drop the scratch database once the evidence is recorded.

## Required commands

Existing repository commands (adapt documented environment to PostgreSQL, preserve CI coverage):

```sh
npm --prefix server ci
npm --prefix client ci
npm run check
npm run build
npm test
npm --prefix client run test:browser -- --all-engines
python3 -B -m unittest discover -s infra/release -p 'test_*.py'
python3 -B -m unittest discover -s infra/shortcuts -p 'test_*.py'
# In worker with its configured Python venv:
python -B -m unittest discover -s tests -p 'test_*.py'
```

Do targeted tests during development; run full CI at phase boundaries and for shared/auth/schema/infra changes. Actual PostgreSQL instance must be used for transaction/locking/constraint/migration tests. No production secrets or records in fixtures. WebKit browser testing is not a physical iPhone test.

## Evidence log template

| Commit / package | Command or check | Result | Remaining gap |
| --- | --- | --- | --- |
| Repository audit | Git tree/search/direct schema reads; Notion schema metadata | Done within source/connector scope | Live DB and all configured source mappings unverified |
| 2.x and initial 3.x–4.x | PostgreSQL 16 fixture rehearsal and protected SQLite/Notion snapshot imports | Verified for implemented packages | Remaining domains, runtime wiring and final backup/restore pending |
| 7.x | Full parity, restore and release rehearsal | Not run | Explicit approval required before production cutover |

Use statuses pass, fail, not run, blocked. Record date, exact command and tested commit. Never claim a code review is a passed runtime test.
