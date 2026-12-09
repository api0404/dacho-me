# Migration decisions

Status: implementation defaults proposed from the repository audit. Decisions labelled pending require a focused implementation spike or production metadata. This avoids spending later Codex sessions repeating architectural exploration.

| ID | Status | Decision / rationale |
| --- | --- | --- |
| D01 | Accepted direction | PostgreSQL is the only authoritative application DB after cutover. Keep Notion and SQLite only in the protected backups. The application, workers, and caches use no legacy database. |
| D02 | Accepted direction | Keep Fastify, Vue/PWA, native MCP, and supported workflows. Remove obsolete endpoints and setup integrations and allow internal breaking changes for a clean PostgreSQL design. |
| D03 | Proposed | Use one PostgreSQL database with domain namespaces, explicit SQL, typed async repositories and a pool. Prefer pg; select exact dependency versions after local compatibility checks. Avoid ORM rewrite unless a concrete incompatibility justifies it. |
| D04 | Pending spike | Better Auth's supported PostgreSQL adapter and required tables/types/casing must be proven with installed version, existing hashes, account records, API-key plugin and invitation hooks. Keep existing auth IDs and secret. A planned sign-in interruption and fresh login are acceptable. Importing existing browser sessions is optional. |
| D05 | Accepted direction | Preserve opaque public IDs and source mappings, including Notion IDs, Boostcamp identity strings, old goal series and fitness references. Don't globally regenerate UUIDs. |
| D06 | Accepted direction | Migrate historical stored values, not just latest aggregates. Date-only versus timestamp, units, estimates, source provenance and unknown values are first-class. |
| D07 | Proposed | Body dynamic numeric fields map to field definitions + session + values; Nutrition stores historical entry snapshots and forward profile history. No generic all-domain EAV/event store. |
| D08 | Proposed | Start with mechanical namespace ports for already relational SQLite Places/Occupancy/Library and normalize Notion trackers. Keep column-level compatibility where it reduces risk. |
| D09 | Accepted direction | File bytes remain filesystem-backed, public image BLOBs can remain bytea. Verify metadata/bytes as a coherent snapshot. Preserve upload/resume receipts and disk-cleanup queue. |
| D10 | Accepted direction | Legacy Atlas archives remain exportable/deletable, if present. Don't restore retired module or discard existing archives. |
| D11 | Accepted direction | Boostcamp Python worker becomes provider retrieval/normalization, preferably existing private subprocess transport with backend-owned ingestion batches. PostgreSQL owns checkpoints/receipts. No broad DB credentials in worker. |
| D12 | Proposed | Use PG transactions, durable idempotency, row locks/leases for concurrent claims; process-local serialize is only an optimization. No long-running transaction spanning external HTTP. |
| D13 | Completed migration scope | Skip the Notion adapter during consolidation. Use the legacy Notion API only for extraction and reconciliation. A future optional projection adapter is a separate feature; see [design](../notion-adapter-design.md). |
| D14 | Accepted direction | Verify workflows through native MCP and retire Notion-specific assistant flows. |
| D15 | Accepted direction | Short coordinated write freeze and final reconciliation, not indefinite dual writes. After first PG production write, old legacy writer cannot be automatic rollback. |
| D16 | Accepted direction | Replace the Places SQLite tile cache before declaring migration complete. Preserve bounded retention, provider cache rules and account isolation. |
| D17 | Accepted direction | Keep raw Places events and original zone semantics. Historical zone/version changes are not inferred. No PostGIS requirement for initial migration. |
| D18 | Accepted direction | Preserve occupancy provider forecasts separately from observed samples and keep current shared flag/admin rules. Previously archived dacho.me model forecasts may be omitted from import and excluded from parity checks. |
| D19 | Accepted direction | Preserve goal and nutrition target histories, inactive training slots and old manual daily reports. Historical missing revisions remain unknown. |
| D20 | Accepted direction | Defer analytical layer until operational consolidation is stable. Ordinary SQL views first; no preselected warehouse/cube technology. |
| D21 | Pending | Production inventory and source bindings, exact field types, row counts, encrypted secret compatibility, pending operations, storage manifests and actual RPO/RTO. Must be verified read-only before final schema/import and cutover. |
| D22 | Accepted direction | Keep migrations and project documentation in Git, but no production records, private manifests, credentials or sensitive dumps. |
| D23 | Accepted direction | CI skips automatic docs-only pushes/PRs; mixed code and docs changes still validate. Explicit workflow_dispatch retains exact-commit build/verification behavior. |
| D24 | Approved exception | Preserve accessible legacy records. If historical Notion bindings for other accounts remain unavailable, retain the references and errors in the protected backup and record the coverage exception before cutover. |

## High-risk incompatibilities to resolve before implementation

- Better Auth driver dates/booleans and custom invite reservation behavior, fresh sign-in with the existing account and issuance of a new session.
- SQLite synchronous APIs and prepared statements initialized at module load; replace with async interfaces and ensure caller awaits.
- Existing SQLite triggers enforce fitness sharing even through alternate routes; port to PG constraints/transaction guards that survive concurrent transactions.
- Case-insensitive NOCASE semantics differ from PostgreSQL Unicode collation. Audit real slugs/categories; choose lower() index or equivalent explicit rule with collision detection.
- Public page order uses rowid; capture explicit ordering before import. Legacy bootstrap markers must survive.
- Notion creates/updates can succeed without response. Resolve receipts and pending states before switching authority.
- Training session and exercise IDs are computed from source data, and media stores multiple identity variants. Freeze identity contract and test exact mappings.
- Account deletion spans database, disk, workers, external projection copies. Coordinate with retention and avoid resurrecting deleted data.
- Release rollback restores files only. Define storage-aware gating before live cutover.

Keep decision IDs stable. Update status with actual commits/tests and new evidence; don't mark pending decisions resolved without verification.
