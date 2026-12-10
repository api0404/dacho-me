# Optional Notion adapter

**Status:** Manual read-only candidate; not shipped. See [03](roadmap/03-notion-read-mvp.md) and [04](roadmap/04-notion-expansion-commands.md).  
**Prerequisite:** Completed [PostgreSQL migration](migration/progress.md).  
**Scope:** Optional LLM-facing projections, with a separately enabled command interface if needed.

## 1. Purpose and non-goals

PostgreSQL is the sole authoritative database. Native [MCP](mcp-connector.md) is the preferred direct interface wherever the selected LLM client supports the required tools and usage model. Notion may be useful for clients with a native Notion integration but limited custom MCP support. Re-evaluate the need for write access before implementing it; do not make the feature contingent on a particular provider plan or predicted product change.

This is not a revival of the legacy Notion tracker implementation. No tracker setup, reads, writes, startup, scheduler or calculation may depend on Notion. Do not reuse the previous Notion schema as an authoritative model. A disabled or unavailable adapter must not affect core operations. Do not implement generic two-master synchronization or give an LLM SQL credentials.

## 2. Boundaries

```mermaid
flowchart LR
    PG[(PostgreSQL)] --> Read[Domain read services / curated queries]
    Read --> MCP[Native MCP]
    Read --> Worker[Projection worker]
    Worker --> Notion[Notion managed data sources]
    Notion -. optional command inbox .-> Commands[Validated domain commands]
    Commands --> PG
```

The adapter owns only export configuration, mapping, delivery and optional inbound commands. Canonical mutation validation, authorization, units, relationships and business rules remain in existing domain services. Implement a separate integration namespace, with account-scoped configuration, encrypted credentials using the existing credential-sealing approach, and explicit module and export grants. No credentials in logs, exported pages or Git.

## 3. Projection catalog

Use typed, versioned projection definitions; build for useful assistant queries, not a generic mirror of every physical table. Proposed initial catalog:

| Projection | Grain | Representative fields | Default |
| --- | --- | --- | --- |
| Nutrition days | Local calendar day | Calories, protein, fat, carbs, targets as of day, logging status | Opt-in |
| Nutrition entries | Entry | Food, quantity and unit, consumed time if known, estimates, recorded nutrition snapshot | Opt-in |
| Foods | Food profile | Display name, portion units, current nutrient values | Opt-in |
| Body / weight | Measurement | Local date, optional observed time, values and units | Opt-in |
| Training sessions | Session | Date, program, duration, summary, stable session ID | Opt-in |
| Training sets | Set | Session, exercise, load convention, reps, RIR, order, stable set ID | Opt-in |
| Goals / milestones | Goal or milestone | Definition, deadline, baseline, progress and achievement | Opt-in |
| Movement | Local day | Steps, observed coverage, timezone | Opt-in |
| Places summaries | Day or zone/day | Duration, category, coverage and reconstruction flags | Off; separate explicit privacy consent |
| Digital activity / Journal | Future domain-specific grains | Define only after those domains exist | Off |

Do not export raw GPS, precise addresses, private files, share credentials, account/session metadata or sensitive notes by default. Allow time ranges, per-domain selection and restricted field sets. Computed and estimated values must retain provenance; missing must not become zero. Separate actual event time from capture, export and update times. Use stable canonical IDs, source revisions, schema version and last-synced timestamp. Keep historical values distinct from current catalog data. Use compact human-readable column names and a glossary; expose relations between managed sources where useful, but preserve plain stable IDs for clients that cannot follow relations.

## 4. Configuration and provisioning

Proposed Settings → Integrations → Notion adapter: connect an explicitly selected destination parent page; choose domains, date coverage and fields; preview counts and privacy implications; provision new managed data sources; show status, freshness, pending work, errors and last success. Existing legacy Notion pages are not automatically adopted or overwritten. Persist Notion database/data-source/property IDs as returned by the supported API version; check capabilities and exact API contracts at implementation time. Schema drift should pause the affected projection with a repair action, not silently recreate personal content.

Disconnect stops exports and revokes local credentials; offer an explicit separate cleanup action for managed copies. Explain that exported content exists in another service and may remain in its history/backups. Account deletion and grant revocation must cancel pending export and handle owned managed copies, with a visible status if remote removal cannot be confirmed.

## 5. Reliable delivery

Suggested PostgreSQL tables (names are illustrative, refine against current migrations):

- `integrations.notion_connections`: user, encrypted secret, destination, enabled state, settings.
- `integrations.notion_projections`: connection, kind, schema version, source/property IDs, filters, backfill state.
- `integrations.notion_objects`: connection, projection kind, canonical record key, remote page ID, source revision/hash, state; unique key per account/projection/record.
- `integrations.notion_jobs`: projection/record key, desired version, lease, attempts, next retry, sanitized error, completion.
- Optional `integrations.notion_commands`: command ID, connection, payload fingerprint, expected revision, result and status.

Prefer a bounded durable dirty-key queue / transactional outbox for changed records. A domain write and its enqueue must commit together where incremental delivery depends on the event. Derived day aggregates also need invalidation when contributing entries, targets or timestamps change. Periodic reconciliation catches missed invalidation, remote drift and deletes; a rebuild must be resumable and scoped to managed data. Do not depend solely on an in-memory change event or a timestamp cursor. Start with one or two domains, a simple scheduled reconciliation pass, and measure throughput before expanding. Choose a configurable target freshness (proposed 5 minutes for active incremental projections) and a bounded slower reconciliation schedule.

Claim jobs using short PostgreSQL transactions and leases; never hold transactions across remote HTTP. Respect API limits, pagination, Retry-After, exponential backoff and jitter; cap concurrency per connection. Deduplicate work and order by desired revision; use deterministic remote identity, compare payload hash, and reconcile uncertain create outcomes before retrying. Do not promise exactly-once remote delivery. Deletions require explicit tombstones and retry handling, and stale jobs must not resurrect deleted records. Recheck account/module/connection authorization before remote writes. Report sync lag, queued counts, last successful run and actionable failures without logging private payloads.

## 6. Optional write path (separate phase)

Default is one-way PostgreSQL → Notion. A Notion workspace may allow users to edit projection rows; these edits are not canonical commands. Do not propagate arbitrary page edits or deletions back to the app. Reconciliation may restore managed properties; explain this in the workspace.

If LLMs actually need write access through Notion, create a separate managed Command Inbox. Proposed commands: log nutrition, correct nutrition entry, log weight/body reading, and later save goals. Use a typed action, explicit arguments, stable target ID, expected revision where applicable, request ID, submitted status and result/error. Authenticate the connection, verify the destination and current module/command grants, validate arguments via the same domain services as HTTP/MCP, and persist idempotent command receipts. Same request ID with different intent is a conflict. Untrusted Notion text is data, never code or instructions for the worker. No unrestricted update, delete, arbitrary SQL or automatic propagation of ambiguous edits.

Process only submitted commands, make outcome visible in Notion, and regenerate projections from committed PostgreSQL state. Require explicit user confirmation for destructive commands before enabling them; do not infer deletion from remote archive/trash events. Disabling write access must stop command processing independently of reads.

## 7. Implementation order and acceptance

1. Capability spike: test a disposable Notion workspace and actual supported LLM client; verify queryability, structured properties, identity, permissions and pagination. No production data.
2. Read-only adapter foundation: opt-in settings, credentials, provisioning, durable mapping/jobs and a small Nutrition/Weight projection. Add real PostgreSQL and mocked Notion tests.
3. Expand catalog with domain-specific projections and deletion/rebuild support; measure initial backfill and incremental freshness. Test physical end-to-end export with explicit authorization.
4. Conditional command inbox only if direct MCP does not meet the writing workflow. Test all permitted commands and conflict/error cases independently.
5. Documentation and operations: explain privacy, backup boundaries, disconnect, remote cleanup, retry and repair.

Acceptance: with no connection, revoked access, remote outage or malformed response, core routes and workers still work; repeated export and restart create no duplicate managed rows; concurrent change/delete/retry converges on PostgreSQL; all cross-account and disabled-module access is denied; schema changes and remote edits are handled without overwriting unrelated pages; projections agree with canonical domain totals, dates and units; optional commands use existing validation, revision and retry semantics. No restoration of legacy Notion/SQLite runtime paths.

This proposal is intentionally separate from the completed migration. Final API contracts, exact DDL, sync schedule, enabled domains and write scope remain implementation decisions subject to the spike and explicit opt-in.

## 8. Candidate implementation boundary

The candidate is deliberately release-disabled by default (`DACHO_NOTION_ADAPTER_ENABLED=true` required). Settings → Connected services → Notion offers connection, count/field preview, dedicated data-source provisioning and manual bounded sync. An integration token and parent page ID are required. No legacy tracker source is adopted. Only the selected projection is exported, with fixed date coverage (catalog/goals/milestones are account-wide). The first catalog includes nutrition days/entries/foods, weight/body, training sessions/sets, goals/milestones and movement. Notes, raw location and file contents are excluded. Numeric snapshots and date-only values are retained. The API version is 2025-09-03; verify against a disposable workspace before enabling.

Each manual run reconciles a bounded set (up to 2500 source rows, 20 remote mutations), using a dedicated source, per-connection namespace, durable page mappings and creation intents. An ambiguous create/provision, duplicate key, missing mapped row or schema change stops sync rather than retrying blindly. Disconnect removes local credentials and mappings, not remote copies; remove those in Notion. No scheduler, remote cleanup/repair UI, token rotation, range editing, incremental outbox, or multi-process lease is implemented yet. Do not treat this candidate as an operational adapter. The command inbox and Places export remain deferred pending explicit capability, privacy and regression verification. The backup gate remains open.
