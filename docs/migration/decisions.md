# Migration decisions

Status: implementation defaults proposed from the repository audit. Decisions labelled pending require a focused implementation spike or production metadata. This avoids spending later Codex sessions repeating architectural exploration.

| ID | Status | Decision / rationale |
| --- | --- | --- |
| D01 | Accepted direction | PostgreSQL is the only authoritative application DB after cutover. No canonical Notion or SQLite writer remains. |
| D02 | Accepted direction | Preserve Fastify, Vue/PWA, API, MCP, URLs and auth behavior; no concurrent product or UI redesign. |
| D03 | Proposed | Use one PostgreSQL database with domain namespaces, explicit SQL, typed async repositories and a pool. Prefer pg; select exact dependency versions after local compatibility checks. Avoid ORM rewrite unless a concrete incompatibility justifies it. |
| D04 | Pending spike | Better Auth's supported PostgreSQL adapter and required tables/types/casing must be proven with installed version, existing hashes, account records, session cookies, API-key plugin and invitation hooks. Keep existing auth IDs and secret; controlled reauth only if necessary. |
| D05 | Accepted direction | Preserve opaque public IDs and source mappings, including Notion IDs, Boostcamp identity strings, old goal series and fitness references. Don't globally regenerate UUIDs. |
| D06 | Accepted direction | Migrate historical stored values, not just latest aggregates. Date-only versus timestamp, units, estimates, source provenance and unknown values are first-class. |
| D07 | Proposed | Body dynamic numeric fields map to field definitions + session + values; Nutrition stores historical entry snapshots and forward profile history. No generic all-domain EAV/event store. |
| D08 | Proposed | Start with mechanical namespace ports for already relational SQLite Places/Occupancy/Library and normalize Notion trackers. Keep column-level compatibility where it reduces risk. |
| D09 | Accepted direction | File bytes remain filesystem-backed, public image BLOBs can remain bytea. Verify metadata/bytes as a coherent snapshot. Preserve upload/resume receipts and disk-cleanup queue. |
| D10 | Accepted direction | Legacy Atlas archives remain exportable/deletable, if present. Don't restore retired module or discard existing archives. |
| D11 | Accepted direction | Boostcamp Python worker becomes provider retrieval/normalization, preferably existing private subprocess transport with backend-owned ingestion batches. PostgreSQL owns checkpoints/receipts. No broad DB credentials in worker. |
| D12 | Proposed | Use PG transactions, durable idempotency, row locks/leases for concurrent claims; process-local serialize is only an optimization. No long-running transaction spanning external HTTP. |
| D13 | Accepted direction | Optional Notion projection-only adapter, disabled by default until enabled. Use per-account allowlist, transactional outbox, at-least-once delivery with remote reconciliation. Inbound commands only if needed at cutover. No symmetric multi-master or silent edits to canonical data. |
| D14 | Pending | Determine actual LLM native MCP read/write support and workflow needs at implementation/cutover. Keep optional adapter continuity if required; do not depend on product/usage changes. |
| D15 | Accepted direction | Short coordinated write freeze and final reconciliation, not indefinite dual writes. After first PG production write, old legacy writer cannot be automatic rollback. |
| D16 | Proposed | Disposable Places tile cache may remain temporarily isolated; no authoritative SQLite state. Prefer removing SQLite dependency after cache replacement. |
| D17 | Accepted direction | Keep raw Places events and original zone semantics. Historical zone/version changes are not inferred. No PostGIS requirement for initial migration. |
| D18 | Accepted direction | Preserve occupancy provider forecasts separately from observed samples and keep current shared flag/admin rules. No false per-user grants. |
| D19 | Accepted direction | Preserve goal and nutrition target histories, inactive training slots and old manual daily reports. Historical missing revisions remain unknown. |
| D20 | Accepted direction | Defer analytical layer until operational consolidation is stable. Ordinary SQL views first; no preselected warehouse/cube technology. |
| D21 | Pending | Production inventory and source bindings, exact field types, row counts, encrypted secret compatibility, pending operations, storage manifests and actual RPO/RTO. Must be verified read-only before final schema/import and cutover. |
| D22 | Accepted direction | Keep migrations and project documentation in Git, but no production records, private manifests, credentials or sensitive dumps. |
| D23 | Accepted direction | CI skips automatic docs-only pushes/PRs; mixed code and docs changes still validate. Explicit workflow_dispatch retains exact-commit build/verification behavior. |

## High-risk incompatibilities to resolve before implementation

- Better Auth driver dates/booleans and custom invite reservation behavior, compatibility with existing cookies/tokens.
- SQLite synchronous APIs and prepared statements initialized at module load; replace with async interfaces and ensure caller awaits.
- Existing SQLite triggers enforce fitness sharing even through alternate routes; port to PG constraints/transaction guards that survive concurrent transactions.
- Case-insensitive NOCASE semantics differ from PostgreSQL Unicode collation. Audit real slugs/categories; choose lower() index or equivalent explicit rule with collision detection.
- Public page order uses rowid; capture explicit ordering before import. Legacy bootstrap markers must survive.
- Notion creates/updates can succeed without response. Resolve receipts and pending states before switching authority.
- Training session and exercise IDs are computed from source data, and media stores multiple identity variants. Freeze identity contract and test exact mappings.
- Account deletion spans database, disk, workers, external projection copies. Coordinate with retention and avoid resurrecting deleted data.
- Release rollback restores files only. Define storage-aware gating before live cutover.

Keep decision IDs stable. Update status with actual commits/tests and new evidence; don't mark pending decisions resolved without verification.
