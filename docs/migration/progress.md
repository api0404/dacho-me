# PostgreSQL migration handoff

Updated: 2026-12-09. Application baseline: `51463a15c35fc86c348ae0f2cc9cc93c8428c153`. Architecture: [brief](../postgresql-migration.md); [roadmap](../postgresql-migration-roadmap.md).

## Current status

The live VPS preflight captured root-only online SQLite and Boostcamp snapshots. SQLite integrity passed with zero application foreign-key violations. The read-only Notion export captured all 11 configured-owner sources and 8 additional legacy sources. Eight other legacy bindings returned 404. The owner approved migrating accessible records and retaining unavailable references in the protected backup. The initial file backup matches all 14 referenced objects in the protected checksum manifest. Repeat the snapshot and storage checks during the final coordinated cutover.

The migration branch adds checksummed transactional migrations and explicit import mappings. Rehearsals imported identity, MCP OAuth, public pages, Library metadata, Places, occupancy, and Body settings from the live snapshot into isolated PostgreSQL 16 databases. The protected Notion export stages 27 source bindings. The Weight and Body transform preserved active rows, existing IDs, precision, and measurement field ordering without unresolved transform records in the staged export. Native PostgreSQL Body and Weight repository tests cover atomic retries, ownership, revision checks, and recorded zero values. These repositories are not wired into the production HTTP or MCP routes yet. The production app and workers still use their legacy storage paths.

| Package | Status | Deliverable / remaining work |
| --- | --- | --- |
| 1.1 Inventory | Initial live preflight taken; final reconciliation pending | [inventory.md](inventory.md), table/store/writer paths and blockers. Reconcile source history and pending writes against the final coordinated snapshot. |
| 1.2 Target schema/mapping | Draft prepared; finalization pending | [schema.md](schema.md), [source-mapping.md](source-mapping.md), [decisions.md](decisions.md). Initial DDL and import mappings for the imported domains verified. Finalize other domain DDL against the source snapshots. |
| 2.1–2.2 Foundation | Initial implementation verified | PostgreSQL 16, pg 8.23.0, transactional versioned migrations, and real-database auth rehearsal. Runtime integration and CI are pending. |
| 3.1–5.3 Domain migrations | Partial data import and native Body repository | Live-snapshot rehearsal passed for the implemented mappings. Wire the PostgreSQL runtime and complete the remaining databases, transformations and workers before cutover. |
| 6.x Adapter | Skipped | Retire Notion at runtime and verify native MCP workflows. |
| 7.x Import and cutover | Not started / approval required | [verification.md](verification.md), [cutover.md](cutover.md). |
| 8.1 Cleanup | Not started / approval required | After stable production cutover and observation window. |
| Analytics | Deferred | No analytical implementation until consolidation stable. |

## Next implementation work

Continue with the remaining SQLite-backed domain schemas and PostgreSQL repositories. Build tracker transforms from the protected Notion export, and move worker checkpoints and writes to PostgreSQL. Rehearse the full import and PostgreSQL-only runtime before stopping production writers.

## Blockers to final import / cutover

- The initial database and verified file backups are available in the protected snapshot. A final coordinated backup, restore rehearsal, and PostgreSQL-only runtime verification remain pending.
- Complete final Notion reconciliation and classify pending writes, retries, and archive coverage. Keep the approved unavailable-source exception in the report.
- PostgreSQL auth fixtures and live-snapshot row parity passed for the implemented SQLite mappings. Runtime PostgreSQL wiring is pending. A planned sign-in interruption and reauthentication are acceptable.
- Exact production PostgreSQL version, configuration, backup/restore and recovery objectives undecided.
- Verify native MCP against the PostgreSQL-backed endpoints.
- Full import, runtime parity and production cutover remain pending. See [verification](verification.md).

Update this file after each bounded package or coherent session batch. Record actual commits, verified tests, blockers and next action. Retain all 25 roadmap checkpoints, not 25 forced sessions.
