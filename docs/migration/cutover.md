# Cutover and rollback runbook (draft)

This is the migration-specific operational checklist, not permission to deploy or mutate production. Final commands, timeouts, maintenance mechanism, PostgreSQL version/location, backup destination, RPO/RTO and restore evidence must be filled in after implementation and a protected rehearsal. Do not place real secrets or private data in Git.

## 1. Preconditions

- All applicable roadmap gates passed; exact release commit and PostgreSQL migration version identified.
- Production inventory and source-to-target mapping reconciled, including actual schema and all accounts, legacy archives, worker files and pending receipts.
- PostgreSQL provisioned privately; separate least-privilege app/migration/backup roles, secure configuration, backup/restore verified.
- Database-aware release promotion and rollback gate implemented. Existing infra/release/promote.py restores application symlinks, not DB state.
- Native MCP workflows tested with the legacy database endpoints disconnected.
- Write-freeze method tested for HTTP/MCP, direct Notion edits, background jobs and device ingestion. Explicit maintenance response or durable buffering with known retry characteristics; measure any unavoidable missing intervals.
- Explicit user approval of production cutover. Cleanup is separately approved after observation window.

## 2. Protected preflight and rehearsal

1. Determine deployed application version, actual SQLite location, WAL status, file and worker state directories, and configured Notion sources. Do not use the Git source tree as proof of the live schema.
2. Take consistent SQLite backup (backup API or quiesced snapshot including WAL semantics), scoped worker state, Notion exports with source/page IDs and schema metadata, plus storage manifest. Protect with encryption/access restrictions; never upload to Git or ordinary CI artifacts.
3. Restore/import into isolated PG, validate [verification matrix](verification.md) and record unresolved conflicts. Verify old app/backup restoration too.
4. Run repeatable dry-run and import, compare counts/fields/ownership, verify idempotence and interrupted restart. Resolve pending external writes.
5. Take initial bulk import into production target only under approved migration procedure, without opening it to application writes. Do not mix with stale target rows from a different rehearsal.

## 3. Coordinated authority switch

Schedule a maintenance window. If existing browser sessions are omitted, verify fresh sign-in with the migrated account and confirm that it retains its module grants during T3.

| Stage | Action | Go/no-go |
| --- | --- | --- |
| T0 | Record commit, source states, backup IDs, job states, target schema version and operator approval | All prerequisites met |
| T1 | Enter maintenance/write freeze; pause Boostcamp, occupancy, Goals scheduler, Library/disk cleanup, Places prune; stop direct Notion/LLM edits and external intake or use approved buffering | No legacy writer or in-flight mutation remains |
| T2 | Final consistent legacy snapshot and Notion delta/reconciliation; capture worker and file manifests; import final changes | Source stability verified, no unexplained data discrepancies |
| T3 | Configure exact tested PG release; keep background writers disabled; verify health/schema, login, owner isolation, tracker reads, files/shares/short links, OAuth and controlled test writes | No unauthorized canonical writes; smoke checks pass |
| T4 | Record PostgreSQL authority boundary, enable production writes; resume PostgreSQL-backed ingestion and jobs once | New writes committed only to PG; legacy writers stay disabled |
| T5 | Monitor errors, backlog, source coverage, duplicate bookings, worker scheduling and share/auth status; reconcile deferred device reports | All critical behavior and data integrity confirmed |
| T6 | Keep legacy snapshots read-only through agreed observation/retention; approve cleanup separately | No unresolved rollback need or unexplained data loss |

Notion lacks a globally atomic snapshot. Freeze direct writes and verify final source revisions/deletions/relations. If a source cannot be made stable, abort or use explicitly tested replay/reconciliation. For external device ingestion and occupancy, record the freeze interval; never promise zero lost observations without measured evidence.

## 4. Rollback boundary

**Before T4:** if no new canonical PG writes exist, restore the previous application/config, verify legacy sources unchanged, unfreeze exactly one legacy writer set. Do not delete the failed target until investigation and approval.

**After T4:** PostgreSQL owns all new writes. Do not allow application-only rollback to a legacy SQLite/Notion release. Prefer a previous PG-compatible release or forward fix; keep schema migrations expand/contract compatible with that release. A legacy return requires a separate approved reverse/reconciliation migration including new rows, updates, deletes, receipts, pending jobs and file metadata. Restoring a pre-cutover snapshot is not a lossless rollback.

If a deployment check fails after the authority switch, stop incompatible writers, retain PostgreSQL and backups, and use the tested storage-aware recovery path. Never silently reset a database because a health check failed.

## 5. Final report and cleanup

Record exact commit, backup/restore identifiers (private), cutover timestamps, authority boundary, smoke checks, parity report, observation gaps, worker status, remaining issues. Only after explicit approval and observation window, remove authoritative legacy SQLite/Notion code, obsolete credentials/jobs, staging data and migration-only adapters per retention. Verify account export/deletion and documentation. No production cutover or destructive cleanup has been performed by this audit.
