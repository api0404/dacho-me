# PostgreSQL migration roadmap

**Status:** Historical execution plan; PostgreSQL cutover completed 2026-12-09. Current follow-up work is tracked in the [post-cutover roadmap](roadmap/README.md).  
**Date:** 2026-12-08 (Europe/Vienna)  
**Architecture and acceptance criteria:** [postgresql-migration.md](postgresql-migration.md)  
**Scope:** Historical PostgreSQL consolidation and production cutover. See the [completed migration record](migration/progress.md). The optional [Notion adapter](notion-adapter-design.md) is deferred to a separate post-cutover feature; the analytical layer is also excluded.

This roadmap divides the migration into independently reviewable work packages so implementation can span many Codex sessions without repeatedly auditing the whole repository. It supplements the architecture brief; it does not replace its data-preservation, security, and cutover requirements.

## 1. Phase overview

| Phase | Scope |
| --- | --- |
| 1 | Inventory and architecture |
| 2 | PostgreSQL foundation |
| 3 | SQLite-backed application domains |
| 4 | Notion-backed tracker domains |
| 5 | External integrations and background jobs |
| 6 | Notion adapter packages skipped |
| 7 | Import rehearsal, verification and cutover |
| 8 | Legacy cleanup |

Planning estimate: keep all 25 work packages as acceptance checkpoints, not as mandatory separate sessions. A more practical initial estimate is 10–15 Codex sessions and 5–9 five-hour usage windows, with 80–180 changed files as a rough scope indicator. Optimistic: 6–8 sessions / 3–4 windows. Complications: 20–30 sessions / 10–18 windows. Around one to two full Plus weekly allowances may be plausible if most implementation uses an efficient coding model and the available allowance is dedicated to this project, but this is not a guaranteed quota or measured project cost. Actual consumption varies with model, reasoning effort, context, tool calls, shared usage and changing provider limits. Re-estimate after Phase 1 and each major phase, using observed usage and verified progress. Never reduce verification to meet an estimate.

## 2. Work packages

Each package owns a bounded implementation scope, corresponding source-to-target mapping, migration transform (where applicable), targeted tests and handoff. The final bulk import integrates these transforms; do not postpone designing them until Phase 7.

Effort labels are relative: M = medium, H = high, VH = very high. VH packages should be split into smaller reviewable commits/sessions if necessary. Dependencies below indicate required outputs, not permission to deploy individual packages to production.

| ID | Package | Effort | Dependencies | Exit deliverable |
| --- | --- | --- | --- | --- |
| 1.1 | Repository audit and data inventory | H | — | Complete inventory of authoritative, derived, cached and archived sources; readers/writers, jobs, schema, risks and unknowns. |
| 1.2 | Target schema and source-to-target mapping | H | 1.1 | Reviewed schema design, legacy identity mappings, migration and compatibility decisions, test matrix. |
| 2.1 | PostgreSQL driver, connection pool and configuration | M | 1.2 | Async typed access and explicit transaction boundaries; secure configuration and failure handling. |
| 2.2 | Migration runner, local database and CI | M | 2.1 | Versioned migrations, isolated real PostgreSQL tests, reproducible dev/CI setup and schema-version checks. |
| 3.1 | Better Auth, identity and sessions | H | 2.2 | Auth schema and import; fresh login with the existing account, existing IDs, grants, invites, profiles and account lifecycle parity. Existing browser session import is optional. |
| 3.2 | Library, Files and Sharing | H | 3.1 | Metadata, upload state, file IDs, sharing, collections, public links and cleanup parity; disk manifest checks. |
| 3.3 | Settings, OAuth and integration state | H | 3.1 | Account settings, encrypted connections, OAuth grants/tokens, API credentials, receipts, and auxiliary state migrated. |
| 3.4 | Places | H | 3.1, 3.3 | Raw reports, source links, zones, retention/deletions and geofence state migrated; reconstruction and privacy regression tests. |
| 3.5 | Gym Occupancy | M | 3.1, 3.3 | Studio access, observations, provider forecast vintages, encrypted state and deduplication parity. |
| 4.1 | Nutrition and food catalog | VH | 3.1, 3.3 | Foods, units, snapshots, entries, targets and completion state; historical calculations, booking and correction parity. |
| 4.2 | Weight and Body Measurements | M | 3.1, 3.2, 3.3 | Individual readings, measurement values and media relationships; median/period behavior and ID preservation. |
| 4.3 | Training and program data | VH | 3.1, 3.2, 3.3 | Stable exercise identities, plans, available versions, sessions, sets and media links; load convention and progression parity. |
| 4.4 | Activity | M | 3.1, 3.3 | Hourly observations, capture metadata, timezone/DST, backfills and completeness semantics. |
| 4.5 | Goals | H | 4.2, 4.3 | Goals, milestones, definitions, revisions, baseline/achievement data and target ownership; read-only overview and reconciliation parity. |
| 5.1 | Boostcamp worker | VH | 4.3, 3.3 | Backend-owned validated ingestion, durable PostgreSQL checkpoints and receipts, idempotency, job locking and late-set reconciliation. |
| 5.2 | External imports and schedulers | H | 3.4, 3.5, 4.4, 4.5, 5.1 | Verify Shortcut/OwnTracks/occupancy/Goals and all other writers against PostgreSQL; restart, retry and single-writer behavior. |
| 5.3 | MCP compatibility | H | 3.2, 3.3, 4.1–4.5, 5.1 | Existing endpoint, OAuth scopes, tool contracts, IDs, pagination, revision and retry semantics; no Notion requirement. |
| 6.1 (skipped) | Transactional outbox | M | 2.2, relevant domain write paths | Atomic mutation/event persistence, resumable worker, retry, revision ordering and reconciliation. |
| 6.2 (skipped) | Notion read projections | H | 6.1, projected domains | Optional account-scoped export, stable mappings, freshness, privacy, deletion, idempotent rebuild and failure recovery. |
| 6.3 (skipped) | Notion write commands (conditional) | H | 6.2, 5.3 | If needed: authorized command inbox, revision checks, idempotent receipts, explicit conflict handling, no multi-master sync. |
| 7.1 | Integrated historical import | VH | 3.1–5.3 | Resumable dry-run/import CLI, staged transforms, final reconciliation, private manifests and discrepancy reports. |
| 7.2 | Data parity and regression verification | VH | 7.1 | Full account/domain parity, real PostgreSQL tests, compatibility/security tests, restore and failure rehearsals. |
| 7.3 | Deployment and rollback infrastructure | H | 2.2, 7.1 | Tested release compatibility gates, worker freeze/resume, backup/restore and storage-aware rollback runbook. May begin earlier. |
| 7.4 | Production cutover | H | 7.2, 7.3, explicit approval | Verified final snapshot/import, switch, smoke checks, resume ingestion, monitor and record the authority boundary. |
| 8.1 | Legacy cleanup | M | 7.4, agreed observation window, explicit approval for destructive changes | Retire obsolete authoritative paths and jobs, archive snapshots per retention, update all documentation and run regression tests. |

Package boundaries can be refined during the audit. For example, identity may require a separate Better Auth adapter spike, Nutrition may split into catalog and entry mutations, and Training may split program modeling from workout import. Do not combine unrelated domains just to finish a session.

### Suggested session grouping

These are flexible execution batches, not mandatory session boundaries. Combine consecutive packages when dependencies are satisfied and context remains useful; split complex work when necessary. Maintain separate package acceptance checkpoints even when several are completed in one session.

| Session | Suggested scope |
| ---: | --- |
| 1 | Reconcile prepared inventory and schema; start focused compatibility spike if ready (1.1–1.2, 2.1) |
| 2 | PostgreSQL foundation (2.1–2.2) |
| 3 | Auth, identity, settings and OAuth (3.1, 3.3) |
| 4 | Library, files and sharing (3.2) |
| 5 | Places and occupancy (3.4–3.5) |
| 6 | Nutrition (4.1) |
| 7 | Weight and Body (4.2); prepare Goals, complete 4.5 only after Training is ready |
| 8 | Training and Boostcamp (4.3, 5.1); finish Goals (4.5) if ready |
| 9 | Activity, remaining Goals work, integrations and MCP (4.4, remaining 4.5, 5.2–5.3) |
| 10 | Legacy extraction reconciliation and native MCP workflow verification |
| 11 | Integrated historical import and parity (7.1, initial 7.2) |
| 12 | Remaining verification, release preparation and separately approved cutover (7.2–7.4); cleanup (8.1) only after the observation window and separate approval |

For routine repository conversions, prefer a capable, usage-efficient coding model at moderate reasoning effort. Reserve the strongest available model or higher reasoning effort for architecture, difficult auth/data integrity problems, and final security or migration reviews. Select actual models according to availability and observed quality rather than hard-coding model names or future provider limits.

## 3. Dependency and branch strategy

```mermaid
flowchart TD
    A[1 Inventory and architecture] --> B[2 PostgreSQL foundation]
    B --> C[3 SQLite domains]
    B --> D[4 Notion domains]
    C --> D
    C --> E[5 Integrations]
    D --> E
    E --> G[7 Import rehearsal and cutover]
    G --> H[8 Legacy cleanup]
```

- Use a long-lived integration branch such as `migration/postgresql`, based on a recorded main commit. This document does not create that branch. Keep main deployable and production on its current storage until the approved cutover.
- Use small package branches/commits as appropriate, integrating into the migration branch after review. Do not deploy partially migrated application code against production data.
- Independent work can run in parallel only after shared schema/identity/transaction contracts are agreed. Avoid parallel edits to common access layers, migrations, auth, and integration interfaces without coordination.
- Port each domain with its import mapping and tests in the same package. Use PostgreSQL-native repositories. Keep legacy extraction and import code outside the final deployed release.
- Limit new persistence features on main during the migration. Regularly reconcile main changes, update the inventory and migration mapping, and rerun affected tests. Do not overwrite or lose unrelated production fixes.
- Skip Phase 6 for the migration. Native MCP provides the assistant interface. Retire the legacy runtime Notion and SQLite connections, including the tile cache. Any future Notion projection integration must follow the separate design and must not restore Notion as a data store.
- The production authority switch is one coordinated event. Once PostgreSQL accepts production writes, never restart an old SQLite/Notion writer as an automatic rollback.

## 4. Persistent migration context

The following documents already contain the repository-side Phase 1 audit, schema draft, source mapping, decisions, verification plan and handoff. Start with [migration/progress.md](migration/progress.md). Reconcile the existing evidence against the current branch and authorized live metadata; do not repeat broad discovery.

```text
docs/
  postgresql-migration.md
  postgresql-migration-roadmap.md
  migration/
    inventory.md
    schema.md
    source-mapping.md
    decisions.md
    progress.md
    verification.md
    cutover.md
```

| Document | Responsibility |
| --- | --- |
| inventory.md | Repository and authorized source inventory, ownership, writers, dependencies, data classifications, open questions. |
| schema.md | Reviewed target model, grains, relationships, constraints, indexes, ID and timestamp conventions. Executable migrations remain authoritative for implemented DDL. |
| source-mapping.md | Field-level source-to-target mappings, transforms, preserved legacy IDs, exceptions and migration test references. |
| decisions.md | Dated architecture decisions, alternatives, rationale, compatibility constraints and unresolved decisions. |
| progress.md | Package status, owner/session if useful, implementation commits, next action, blockers, dependencies, concise handoff. |
| verification.md | Commands run, result and commit tested, import parity summaries, failed/not-run checks and known gaps. |
| cutover.md | Reviewed deployment/freeze/import/smoke/resume sequence, recovery boundaries, backups, go/no-go gates and approvals. |

Keep these documents compact and current rather than duplicating the full architecture brief. Link to code, tests, and decisions instead of pasting large excerpts. Record only schema/metadata and sanitized verification evidence in Git; live records, credentials, detailed personal discrepancy data and backups stay in restricted storage outside the repository.

## 5. Codex session protocol

### Start a session

1. Read AGENTS.md, the architecture brief, this roadmap, progress.md, and only the inventory/schema/mapping/decision sections relevant to the selected package.
2. Check branch, HEAD, working tree, and dependencies. Read the actual relevant source and tests; do not trust stale summaries as proof of current behavior.
3. Choose one bounded package or a coherent batch of ready, related packages. State their acceptance criteria, intended files/interfaces and blockers before making broad changes. Review and record each package checkpoint independently.
4. Reuse recorded decisions instead of repeating global research. If code contradicts the records, resolve and document that conflict. Do not skip required source inspection to save tokens.

### Implement and verify

- Prefer narrow changes, existing components and explicit contracts. Avoid unsolicited refactors, UI redesign, new features and analytics work.
- Use real PostgreSQL integration tests when behavior depends on PostgreSQL semantics. Add migration fixtures and negative authorization tests alongside domain changes.
- Run targeted checks during iteration; run full applicable gates at phase boundaries and after cross-cutting schema, auth, deployment or shared infrastructure changes. Do not replace required release checks with a claimed usage optimization.
- Do not use production credentials or modify production data. Cutover and destructive cleanup require explicit approval.

### End a session

Commit only a coherent, verified checkpoint. If interrupted or blocked, leave a safe checkpoint or clearly identify uncommitted changes. Update progress.md and verification.md, plus schema/mapping/decisions when affected.

A compact handoff entry should contain:

```text
Package: 4.1a
Status: in_progress | blocked | verified | complete
Baseline / implementation commits:
Scope completed:
Contracts and mappings changed:
Tests run and results:
Tests not run / remaining risks:
Dependencies / blockers:
Next smallest action:
```

Mark a package complete only when its exit deliverable and applicable acceptance tests are satisfied. Partial implementation is not completion; a local test pass is not production migration evidence.

## 6. Phase gates

| Gate | Required evidence |
| --- | --- |
| After 1 | Complete initial inventory and reviewed target model; unknowns explicitly assigned; implementation estimate revised. |
| After 2 | Reproducible real PostgreSQL development/CI environment; schema migrations and transaction/configuration checks pass. |
| After 3 | SQLite domain repositories and imports validated, including authentication, file ownership, Places and occupancy. |
| After 4 | Tracker data and calculations verified; historical transforms available; no domain-level dependency on Notion in the target implementation. |
| After 5 | All integrations, MCP and jobs verified on PostgreSQL, including restarts and idempotent retries. |
| After 5 | Verify LLM workflows through native MCP and confirm that the PostgreSQL release has no legacy database dependency. |
| Before 7.4 | Complete parity and security evidence; successful import and restore rehearsal; storage-aware rollback runbook; explicit cutover approval. |
| After 7.4 | PostgreSQL is the only canonical writer; production smoke checks and ingestion monitoring recorded. Legacy snapshots remain protected. |
| After 8 | Obsolete authoritative paths retired with approval; docs and tests reflect actual architecture; remaining exceptions documented. |

If any gate fails, stop the transition and resolve the blocker. Do not start the analytical implementation until consolidation and cutover are stable.

## 7. Suggested session prompts

First session:

```text
Read AGENTS.md, docs/postgresql-migration.md and
docs/postgresql-migration-roadmap.md.

Read docs/migration/progress.md and the prepared inventory, schema, source
mapping and decisions. Reconcile the repository audit with current HEAD.
Start the focused PostgreSQL foundation and Better Auth compatibility spike
(2.1/2.2) in an isolated test environment; finish pending Phase 1 checks before
finalizing dependent DDL. Update progress and verification evidence.
Do not repeat unrelated audits, deploy or modify production.
```

Subsequent sessions:

```text
Continue the PostgreSQL migration on the migration branch.
Read the architecture brief, roadmap, progress.md and relevant migration docs.
Select the next unblocked package or coherent batch of ready packages
(or continue incomplete work).
Implement only that scope, add migration mappings and tests, run relevant
verification, commit a coherent checkpoint and update the handoff documents.
Do not repeat unrelated audits, deploy, or start the analytical layer.
```

## 8. Usage and scope management

The aim is to reduce repeated context loading and rework, not to predict or circumvent provider limits. Keep sessions bounded by domain and dependency, store reusable knowledge in Git, use targeted test loops, and measure progress by accepted work packages rather than session count. Re-estimate remaining effort as implementation reveals complexity.

The future analytics/OLAP design remains in the architecture brief. Preserve its required raw observations, provenance, timestamps, stable identities and historical values during migration, but defer the analytical schema, semantic layer, cube explorer and additional engines until the operational PostgreSQL migration is complete.
