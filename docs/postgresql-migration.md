# PostgreSQL consolidation and future analytics

**Status:** Historical architecture / implementation brief; production cutover completed 2026-12-09. See [verified migration status](migration/progress.md) for outcomes. The optional [Notion adapter](notion-adapter-design.md) is a separate future feature.  
**Decision date:** 2026-12-08 (Europe/Vienna)  
**Scope:** Migrate all authoritative application data from SQLite and Notion to PostgreSQL, retire both legacy stores from the running system, and establish a foundation for later analytics.

## 1. Decision and priorities

PostgreSQL becomes the single authoritative database for dacho.me. The existing split between SQLite application state and Notion tracker records must disappear. The running application, workers, caches, and operational scripts use PostgreSQL as their only database. Legacy SQLite and Notion data are retained as protected backups. Preserve the existing web application, other external integrations, and native MCP endpoint through the transition.

Use PostgreSQL-native schemas and transaction boundaries. Preserve valuable user records, ownership, entity relationships, and the behavior of supported screens and workflows. Planned downtime and breaking internal changes are acceptable. Remove obsolete APIs, source-setup flows, duplicate data access, and compatibility code. Normalize legacy representations where useful and keep source snapshots and import tooling outside the deployed release.

Priority order:

1. Inventory, backup, target schema, and migration tooling.
2. PostgreSQL-backed domain services and integrations.
3. Verified import with documented exceptions, safe cutover, and removal of SQLite and Notion runtime paths.
4. Only after consolidation is stable, design the analytical layer.

Do not introduce a separate warehouse, DuckDB, OLAP engine, generic analytics UI, or broad frontend refactor as a prerequisite. Do not make the schedule dependent on an LLM provider's future product capabilities or pricing.

## 2. Current architecture: starting points to verify

This brief is based on the repository as inspected on the decision date. Treat it as a design brief, not an exhaustive inventory or a claim that the live database has already been inspected. Re-read the current code, migrations, tests, and deployment configuration before implementation.

| Area | Existing source / entry points |
| --- | --- |
| Central SQLite | `server/src/shared/database.ts` initializes `media.sqlite` with WAL and foreign keys; `ownership-migration.ts` handles legacy ownership. |
| Identity and auth | `server/src/domains/identity/schema.ts`, Better Auth and API-key integration, invites, profiles, module grants, public pages and deletion. |
| SQLite domain data | Library, fitness media, Places, occupancy, integration settings, OAuth, booking/write receipts, sync runs, goals metadata, tracker settings and other domain-local DDL. |
| Notion tracker data | Nutrition catalog/entries/day logs/targets, Body/Weight, training plans/logs, hourly Activity and Goals; inspect each configured data source and actual properties. |
| Notion integration | `server/src/domains/integrations/notion/`, `notion-setup.ts`, `notion-activity.ts`, `connection-store.ts`, shared Notion helpers and domain-specific readers/writers. |
| Boostcamp | `worker/syncworkouts/`, `worker/boostcamp_site.py`, server Boostcamp routes/storage; the Python worker writes to Notion and uses local pending/confirmed SQLite state and a SQLite lock. |
| Places | `server/src/domains/places/schema.ts`, store and reconstruction logic; includes OwnTracks/Shortcut events, source linkage, geofences, zones, retention/deleted ranges, and a separate SQLite tile cache. |
| MCP | `server/src/hosts/integrations.ts`, integration tool registrations and domain MCP tools; see [MCP contracts](mcp-connector.md). |
| Files | Persistent uploads, temporary/resumable uploads, media associations, public/private sharing and lift shares; database metadata refers to files on disk. |
| Deployment | `.github/workflows/release.yml`, `infra/release/`, systemd, Nginx, and [production release runbook](../infra/release/README.md). Current rollback restores application files, not a changed database. |

Read [AGENTS.md](../AGENTS.md), [README](../README.md), [development guide](development.md), [Boostcamp runbook](../infra/boostcamp-runbook.md), and current Places documentation. Search all server/worker/infra code for SQLite, direct Notion calls, SQL initialization, data-source IDs, legacy tables, JSON/secret files, import cursors, and every write path. Some tables are created at module import time rather than in the central schema initializer.

### Inventory deliverable

Before writing migrations, produce a checked-in source-to-target mapping with, for every record type:

- source location/table/data source, owner and actual grain;
- identifiers, types, nullability, units, timestamps, defaults, constraints, indexes, foreign keys and delete behavior;
- all reads/writes, imports, scheduled jobs, caches and external references;
- expected target table and field mapping, including historical and unknown fields;
- retention, privacy, encryption and backup requirements;
- migration verification method and treatment of unmapped, invalid or duplicate records.

Inspect production metadata through explicitly authorized read-only tooling. Enumerate SQLite tables, indexes, triggers, foreign keys, schema versions and row counts; enumerate all accounts' Notion source configurations, properties, relations, rows, pagination and archived/trash behavior. Inventory worker state and any durable data outside the main database. Do not access production secrets or private rows through Git; keep sensitive reports and snapshots outside the repository. Do not assume one account or one Notion schema.

Classify every source as authoritative, derived/rebuildable, ephemeral/cache or archived. Do not silently drop legacy Atlas data or other retained archives. Replace the Places SQLite tile cache while preserving its privacy and cache semantics. Keep SQLite source snapshots with the protected backups.

## 3. Target architecture

```mermaid
flowchart TD
    UI[Web app / PWA] --> API[HTTP routes and domain services]
    MCP[MCP clients] --> API
    SRC[Boostcamp / Apple Health / OwnTracks / GYMPOD] --> ING[Validated ingestion]
    ING --> API
    API --> PG[(PostgreSQL: authoritative data)]
    API --> FS[Private file storage]
    PG -. future .-> AN[Analytical views and semantic layer]
```

All business mutations pass through the same authorization, validation and domain services regardless of client. HTTP, MCP, and importers use the same PostgreSQL-backed domain services. No LLM receives unrestricted SQL or database credentials. No normal tracker operation may require Notion availability or configuration after cutover.

Keep the existing Fastify/TypeScript, Vue, Better Auth and Python integration architecture where practical. Do not replace working frameworks just to migrate storage. Choose and document a maintained PostgreSQL driver, migration mechanism and Better Auth adapter after verifying compatibility with the versions in the repository. Prefer a small typed data-access layer over a large ORM rewrite; an ORM is not mandated. Use a connection pool, explicit transactions on a single checked-out connection, parameterized SQL, typed results and predictable error mapping. Eliminate synchronous SQLite assumptions and module-import-time schema mutation. Initialize the application only after the database and required migration version are ready.

### 3.1 Proposed schema boundaries

Names below are illustrative. Refine them after inventory; preserve compatibility for Better Auth's required table/column layout and adapter conventions rather than forcing it into a proposed namespace.

| Namespace | Responsibilities / candidate tables |
| --- | --- |
| identity / core | users, auth-managed accounts/sessions/verification/API keys, invites, grants, profiles, public pages, account settings, integration credentials, deletion jobs |
| nutrition | foods, food profile revisions, consumption entries, day status, target history |
| body | weight observations, measurement sessions/values, fitness media links |
| training | stable exercises and aliases, programs, program versions, prescription entries, workout sessions, sets, source mappings |
| activity | hourly step observations, import checkpoints and source metadata |
| places | settings, devices, source links, zones, zone revisions if needed, raw events, waypoint state, deletion ranges, optional derived visits |
| occupancy | connections, studios, access grants, observations, forecast vintages, polling state |
| goals | goals, milestones, definitions/revisions, baselines, achievements, reconciliation state |
| library | file metadata, collections, membership, shares, short links, upload reservations, lift-share snapshots |
| sync | external object mappings, import runs/checkpoints, request receipts, outbox, projection state, optional command inbox and conflict records |

Use a normalized operational model with explicit ownership and relationships. Avoid creating a giant generic event/EAV table or storing every domain's state in unvalidated JSONB. JSONB is appropriate for source payloads, structured metadata and data with genuinely flexible shape. Do not split PostgreSQL into separate physical databases per module.

### 3.2 IDs, time, values and integrity

- Preserve existing externally visible IDs, share tokens, URLs and API identifiers. Do not assume all legacy IDs are UUIDs. If a new internal ID is required, retain a permanent mapping from legacy IDs, Notion page IDs and external provider IDs. Resolve existing API references through that mapping.
- Every user-owned row must have a proven owner (directly or through an enforced relationship). Use foreign keys and ownership-aware unique constraints; ensure cross-table references cannot connect different users. Occupancy studio data is intentionally shared only through explicit grants. Derive ownership from authenticated context, never untrusted payloads. Consider RLS as defense in depth after evaluating pooling/role behavior; it does not replace domain checks.
- Use timestamptz for actual instants and date for calendar-only values. Preserve source timezone, local-day semantics, original precision and distinct event/measurement, capture, ingestion and update times where present. Convert SQLite epoch milliseconds explicitly; never turn a date-only value into an invented midnight observation. Handle DST folds/gaps and non-Vienna Activity sources.
- Map SQLite integer booleans, affinities, JSON text, case-insensitive uniqueness, partial indexes, triggers, autoincrement sequences and timestamp formats deliberately. Audit invalid values SQLite might have allowed. Preserve exact existing values; select numeric/float types according to domain requirements and handle driver decoding explicitly.
- Preserve null versus zero, unknown versus estimated values, original units, amount conversions, load conventions, source/provenance, timestamps and precision. Preserve old nutrition snapshots when a food profile changes.
- Use constraints for invariants, appropriate indexes on owner/time and stable provider identifiers, and explicit upsert/conflict behavior. Keep calculated values recomputable when their source is retained; preserve authoritative historical snapshots when recalculation would change meaning.
- Keep secrets encrypted at rest as currently designed; preserve key derivation and encrypted payload compatibility or use an explicit secure re-encryption migration. Do not log raw tokens, passwords, credential hashes, location payloads or private records.
- Respect account deletion, file cleanup, Place retention and deleted ranges across imports, projections, derived tables and backups. Never reintroduce deleted data through a later import.

### 3.3 Domain-specific migration requirements

**Identity, auth, library and security**

Migrate the existing user/account IDs, password hashes, API-key material, verification state, grants, invitations, public profile slugs/pages, OAuth grants/tokens and revocations with their semantics intact. Verify Better Auth against a real PostgreSQL database by signing in with a migrated account and establishing a new session. A planned sign-in interruption is acceptable. Existing browser sessions may be omitted from the import. Keep host restrictions, cookies, PKCE, module checks, rate limits and public/private boundaries. Preserve file IDs, paths, metadata, share passwords/hashes, expiration/revocation, collections, resumable upload state, cleanup jobs and lift recording snapshots. Keep file bytes outside PostgreSQL; verify disk consistency and backup them with metadata. Port SQLite trigger-based security/deletion behavior to equivalent constraints or transactionally enforced logic with regression tests.

**Nutrition**

Import catalog identities and categories/brands, current and available historical profiles, original quantities and units, conversion parameters, stored macro/calorie snapshots, source/estimate flags, consumption time if known, day completeness, notes and target history. Do not infer missing micronutrients or timestamps. Resolve entries against stable food identities without recalculating historical snapshots from today's catalog. Preserve existing MCP food/entry IDs, revision semantics, correction behavior, per-item idempotency and partial-batch response contracts. Verify day totals, historical aggregations and target context before and after import.

**Body and goals**

Import every weight reading (not only daily summaries), measurement fields/units, measurement versus capture time, notes, targets and fitness media relationships. Keep existing daily median and period aggregation behavior. Preserve goals, baselines, revisions, deadlines, milestones, achieved dates and goal-to-body target ownership. Retain the read-only overview and independent reconciliation scheduler. Existing missing historical versions must remain unknown, not be manufactured. Introduce forward-looking version history for new edits where needed.

**Training and Boostcamp**

Import plan records and work sets, sessions, dates, source IDs, exercise names/aliases, set ordering, RIR, load conventions, notes and recorded duration. Keep stable exercise identity separate from display name; retain existing distinctions between equipment, assisted/weighted bodyweight and per-hand loads. Preserve the current omission of warm-up sets unless a separate change explicitly revises the contract. Import available plan versions; start storing real versions for future changes, without pretending older snapshots exist.

Refactor the Python worker so it retrieves and normalizes Boostcamp records but submits validated batches to the dacho.me backend (preferred) or another explicitly reviewed narrow ingestion interface. It must not continue writing canonical records to Notion. Keep provider credentials account-scoped, existing manual/scheduled run status and retry/reconciliation behavior, stable workout/set identifiers, pending/confirmed state and locking semantics. Prefer backend-owned PostgreSQL transactions, idempotent upserts, persisted checkpoints and per-account job locks over direct broad DB credentials in Python. Repeated imports must reconcile late sets and updates without duplicating records. Audit legacy local state and reconcile ambiguous pending entries against source and target before resuming.

**Activity**

Import all observed hourly steps, local date/time buckets, source/device, timezone, capture times, observed-hour counts and import checkpoints. Preserve complete/partial day semantics, legitimate zero steps, missing observations, historical backfills and DST days. Keep the existing Shortcut ingestion URL, authentication and payload contract.

**Places**

Import raw location and transition/stay evidence, stable IDs/fingerprints, both tracking sources and linked device relationships, original timestamps/accuracy, zones/categories, geofence sync state, settings, retention/deletion ranges and waypoint keys. Preserve device credentials and queued configuration updates. Do not replace raw events with reconstructed visits. Preserve the current interpretation of existing visits and zone edits; make later historical zone versioning an explicit design decision rather than retroactively inventing versions. Preserve deduplication and deterministic reconstruction from sparse evidence; never infer exact times for unknown intervals. Keep map privacy and optional external street-map behavior.

**Occupancy**

Import studio and connection metadata, encrypted credentials/session state, studio access grants, polling state and observations with their original timestamps. Keep provider forecasts separate from observations, including the forecast issue time and target slot where available. Do not backfill predictions as observations. Previously archived dacho.me model forecasts may be omitted. Record the resulting archive coverage gap and verify that collection of new model forecasts resumes after cutover. Preserve chronological evaluation and forecast selection behavior, retry/backoff and five-minute collection. Deduplicate and avoid multiple schedulers collecting the same studio.

**Integration receipts and auxiliary state**

Audit all booking tables, MCP write receipts, unconfirmed external operations, settings, sync histories/checkpoints, cached ownership links, public site state, and archived records. Explicitly decide which are migrated versus regenerated. Preserve committed idempotency receipts across cutover so a retried request cannot create a duplicate record.

## 4. Notion retirement

Use Notion credentials only for the historical extraction and final reconciliation. Native MCP remains the supported assistant interface. Remove Notion configuration, provisioning, scheduled jobs and application or worker calls at cutover. Retain the protected exports and the references to unavailable legacy sources. The site owner approved proceeding with accessible legacy records after the read-only export identified unavailable sources tied to other accounts.

## 5. Migration implementation and cutover plan

### A. Preparation and backups

- Create an implementation branch and record the baseline commit. Complete the source-to-target inventory, compatibility contract list and dependency/driver decision.
- Provision PostgreSQL with a dedicated database, least-privilege app/migration/backup roles, private connectivity and persistent storage. Use environment-based secret configuration, keep PostgreSQL off the public Internet, and document local/CI/production setup.
- Create consistent SQLite backups using its backup mechanism or a quiesced snapshot; do not copy only a live WAL database file. Export all configured Notion data with pagination, relevant metadata/relations, stable IDs and original values. Capture worker state and a coherent file-storage snapshot/manifest. Encrypt/restrict snapshots and record their version, counts/checksums and capture times. Do not put personal data in Git or CI artifacts.
- Test restoring both the legacy sources and PostgreSQL on a separate environment. Define recovery point, recovery time and retention expectations. Configure PostgreSQL backups and WAL/PITR if justified by recovery requirements; verify restore rather than just backup success.

### B. Schema, repositories and local infrastructure

- Add ordered, versioned PostgreSQL migrations with a migration ledger and a lock against concurrent runs. Separate migrations from normal app boot; use expand/contract changes when supporting existing application releases.
- Replace direct synchronous SQLite calls with async repository/service APIs and explicit transaction boundaries. Avoid maintaining two permanent domain implementations; temporary migration adapters are acceptable.
- Port Better Auth and domain SQL deliberately, including conflict handling, foreign key cascades, account deletion, triggers and ownership rules. Retain existing authorization checks, routes and response shapes.
- Provide reproducible local and CI PostgreSQL instances with isolated test databases. Update backend build/runtime configuration and dependency locks. Existing browser fixture tests should remain useful.
- Implement per-domain PostgreSQL operations and migrate the retained integrations.

### C. Repeatable historical import

- Build a versioned migration CLI with dry-run/report mode, source manifest, per-account/domain checkpoints, explicit mappings and deterministic transforms. Do not run migration from ordinary app startup. Prefer a staging schema or equivalent controlled import area for raw data and validation.
- Import identities and shared dimensions first, then dependent domain records, relations, permissions, receipts and worker state. Order by actual foreign-key dependencies, not by the illustrative namespace list.
- Preserve IDs or explicit mappings, reset sequences safely after importing integer IDs, validate ownership, and reconcile already-booked/pending operations. Use transactional batches, resumable progress and deterministic upsert semantics. A second run over the same snapshot must not create duplicates or change meaning.
- Quarantine invalid/ambiguous records with sanitized reason codes and a private report; no silent skip or guess. Preserve source snapshots so unresolved rows can be recovered. Resolve blockers before declaring completeness.
- Notion reads do not provide a global transactional snapshot. Record extraction boundaries and plan a final quiesced import/delta/reconciliation. Include concurrent direct Notion/LLM edits in the write-freeze plan.
- Reconcile derived values without overwriting canonical historical values. Keep a reproducible manifest/report of expected versus actual data.

### D. Rehearsal and parity

Run the import on an isolated PostgreSQL instance using an authorized protected snapshot or representative sanitized fixtures. Compare old and new implementations with the same inputs and fixed time where necessary. Validate row counts by account/domain/time range, stable IDs and mappings, canonical field-level hashes or normalized comparisons, null/zero handling, relationships, and business outputs. Counts alone are insufficient.

Exercise migration restart after failure, duplicate input, conflicting revisions, lost external responses, source unavailable, retrying old receipts, legacy missing fields and DST. Verify a fresh account can enable and use every tracker with no Notion connection. Verify real PostgreSQL behavior, not only mocked SQL or SQLite compatibility.

### E. Production cutover (requires explicit approval)

Use a planned maintenance window for the write freeze and authority switch. Temporary unavailability and a fresh sign-in are acceptable for the sole account.

1. Prepare and validate the exact release and target schema, take an initial bulk import and confirm backup/restore.
2. Enter maintenance/read-only mode for all legacy writers: HTTP, MCP, direct Notion/LLM workflows, imports, OwnTracks/Shortcuts, occupancy, Goals scheduler, Boostcamp worker, cleanup and other jobs. Drain in-flight operations. Plan retry or durable buffering of incoming device reports; not all devices/providers guarantee retries. Record any unavoidable observation gap explicitly.
3. Take consistent final SQLite/worker snapshots, final Notion reconciliation and file manifest; import final changes and verify parity and security gates. If inputs cannot be made stable, abort or define a proven replay protocol.
4. Switch configuration and the tested application release to PostgreSQL. Keep background writers disabled during smoke checks. Verify health, login, existing routes, share/short links, tracker reads and integrations. Use a separately identified test account or controlled transactional checks for writes.
5. Declare PostgreSQL authoritative, enable production writes, and resume the PostgreSQL-backed workers once. Monitor ingestion gaps, backlog, errors and duplicate detection.
6. Retain restricted legacy snapshots read-only through the agreed observation window. Never continue syncing canonical changes back into old authoritative tables as an undocumented fallback.

Do not deploy, freeze traffic, alter production schemas, or delete legacy data simply because this document exists. Obtain explicit approval for production cutover and separately for destructive cleanup.

### F. Rollback and cleanup

The existing release rollback restores application files only. After PostgreSQL has accepted new production writes, reverting to the old SQLite/Notion release would lose or fork data. Define and rehearse a storage-aware rollback strategy:

- Before opening production writes on PostgreSQL, rollback may restore the old release and unfreeze the untouched legacy sources after checking no canonical new writes exist.
- After opening writes, prefer forward fixes or a previous PostgreSQL-compatible release. An old SQLite/Notion release must never automatically restart as a writer. If a return to the legacy stack is ever necessary, freeze PostgreSQL writes and perform a separately approved, validated reverse/reconciliation migration including new records, revisions and deletes.
- Update the release promoter/health gates to enforce database compatibility. Do not automatically restore a stale database snapshot merely because an app release failed. Document rollback boundaries and keep backups.
- After an agreed observation period and explicit approval, remove obsolete SQLite and Notion code, legacy credentials, dependencies, caches, and sync jobs from the running release and host configuration. Archive migration tooling and legacy snapshots per retention policy, not indefinitely by accident.
- Update AGENTS.md, README, developer, MCP, integration, and release docs to reflect actual ownership. Do not leave contradictory instructions telling agents to write to Notion.

## 6. Verification and acceptance criteria

A migration is complete only when evidence supports all of the following:

- Every authoritative legacy data source and writer is accounted for. All canonical persisted application and synchronization state is PostgreSQL-backed; any excluded cache/file/archive is explicitly justified.
- Migration reports establish per-account completeness and field/relationship parity, or a separately approved documented exception; no unexplained data loss, duplicates, orphan references or inferred history.
- Existing user authentication, module permissions, OAuth/MCP scopes, API keys, public profiles, links, private file access, fitness media and account deletion continue to work. Include cross-tenant negative tests and preserved revocation/expiry semantics.
- Every tracker works with Notion entirely disconnected. Boostcamp, Activity, Places and occupancy ingestion work after restart and retry without relying on Notion. Existing historical analytics, local dates, target ownership and missing-data semantics are preserved.
- The deployed application and worker packages have no active SQLite database, SQLite-backed cache, Notion runtime dependency, or Notion credentials. Keep legacy exports and migration-only tools with protected backups.
- HTTP and MCP response contracts, pagination, IDs, error semantics and write receipts remain compatible or have an explicit documented transition. No unintended UI redesign.
- PostgreSQL connection/config failures fail clearly; transaction, concurrency, migration and restoration tests pass. No secrets or private datasets in logs, source control or fixtures.
- Production backup/restore, maintenance cutover, rollback boundaries and worker restart behavior have been rehearsed and documented.
- Run the existing full typechecks, builds, server/client tests, relevant browser suites, Python worker and release tests. Add real PostgreSQL integration/migration tests and adapter fault-injection tests. Update CI and test documentation; report exact commands, outcomes, remaining gaps and production-only checks separately.

Suggested implementation checkpoints: inventory/design; PostgreSQL infrastructure; identity/library/integration state; tracker repositories/import; worker rewiring; parity/rehearsal; approved cutover; cleanup. Adjust ordering to actual dependencies. Keep each change reviewable and do not claim production migration success from unit tests alone.

## 7. Future analytical layer (intentionally open)

After PostgreSQL is the stable authoritative source, explore a personal data warehouse / OLAP-style semantic model. The first implementation can be ordinary SQL views within PostgreSQL. Do not commit to a separate database or precomputed cube yet.

Possible direction:

- Conformed dimensions such as account, date, time, life phase, source, food, exercise and place; domain-specific fact grains (consumption entry, working set, measurement, hourly steps, location event, visit interval, studio observation).
- Explicit metric definitions, aggregation rules, provenance, coverage and unknown values; aggregate facts to a compatible grain before joining (avoid fan-out and double counting). Preserve historical definitions where meaningful.
- Consistent daily/weekly/monthly views, later an analytics explorer and scoped generic MCP analytics over validated metric/dimension combinations.
- Consider materialized views, incremental aggregation, spatial extensions, DuckDB or a separate analytical store only if measured requirements justify them. Keep analytics rebuildable and isolated from canonical mutation paths.

Potential first use cases: nutrition vs. weight and movement, training progression and bodyweight, historical time budgets, life-phase comparisons, gym occupancy seasonality, and goal calibration. Validate data coverage and inferential limits; do not present correlations as causal effects.

The migration should preserve the inputs needed for these analyses (stable IDs, raw observations, times, revisions, source metadata, missingness and historical snapshots). It does not need to implement the analytics themselves. Revisit this section after consolidation.

## 8. Instructions for Codex

Treat this as a proposed architecture and staged implementation brief, not permission to deploy or a frozen schema. The repository-side audit, target schema draft, source mapping, decisions, test matrix and cutover plan are already prepared in [migration/](migration/progress.md). Begin with the handoff, reconcile changes against current HEAD and complete the explicitly unresolved live and adapter checks. Do not repeat the broad audit. Explain deviations from this brief with evidence. Implement in small verified increments, favoring preservation of current behavior and data integrity over broad refactoring. Keep the legacy sources intact until the approved cutover and make any removal explicit.

**Success is not a new dashboard. Success is that dacho.me owns its data in PostgreSQL, can run independently of Notion, and retains its full verified history and existing interfaces.**
