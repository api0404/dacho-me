# PostgreSQL migration handoff

Updated: 2026-12-08. Application baseline: `51463a15c35fc86c348ae0f2cc9cc93c8428c153`. Architecture: [brief](../postgresql-migration.md); [roadmap](../postgresql-migration-roadmap.md).

## Current status

Repository-side Phase 1 audit/design has been prepared in this chat and committed as documentation. The repository tree, direct schema files and indexed writer paths were inspected; accessible Notion schema metadata was compared with code. This is not a completed production audit or executed migration. No application storage code has changed and no production data was touched. CI docs-only filtering is a separate requested code change.

| Package | Status | Deliverable / remaining work |
| --- | --- | --- |
| 1.1 Inventory | Repository scope prepared; live reconciliation pending | [inventory.md](inventory.md), table/store/writer paths and blockers. Run short local grep reconciliation, then authorized read-only live preflight. |
| 1.2 Target schema/mapping | Draft prepared; finalization pending | [schema.md](schema.md), [source-mapping.md](source-mapping.md), [decisions.md](decisions.md). Confirm actual live fields and Better Auth compatibility; finalize DDL. |
| 2.1–2.2 Foundation | Not started | PostgreSQL driver/Better Auth compatibility spike, pool, migrations and dev/CI integration. |
| 3.1–5.3 Domain migrations | Not started | Follow roadmap with per-domain import transforms and parity tests. |
| 6.x Adapter | Not started / conditional | Verify LLM workflow requirements; implement only needed projection/commands. |
| 7.x Import and cutover | Not started / approval required | [verification.md](verification.md), [cutover.md](cutover.md). |
| 8.1 Cleanup | Not started / approval required | After stable production cutover and observation window. |
| Analytics | Deferred | No analytical implementation until consolidation stable. |

## Codex: next smallest action

Do not repeat the broad exploratory audit. Read AGENTS.md, the architecture brief, roadmap, this handoff and relevant migration docs. Check actual branch/HEAD and reconcile the inventory with local grep and any commits since the baseline. Record discrepancies rather than rewriting the entire audit.

Create or use the planned migration branch (`migration/postgresql`), not production main, after checking for an existing branch. Start a focused 2.1/2.2 compatibility spike in a local/test PostgreSQL environment while arranging the remaining read-only production metadata checks. Choose supported pg/Better Auth adapter, prove auth schema/type/session compatibility with sanitized fixtures, define versioned migration runner and test isolation. Final DDL and historical imports require the remaining source reconciliation. Do not deploy or mutate production.

Suggested prompt:

```text
Read AGENTS.md, docs/postgresql-migration.md, docs/postgresql-migration-roadmap.md
and docs/migration/progress.md. The repository audit, mapping and schema draft
already exist under docs/migration/. Reconcile them against current HEAD with
a focused local check; do not repeat unrelated discovery.

Continue on migration/postgresql. Start the PostgreSQL foundation and Better
Auth compatibility spike (2.1/2.2), using a real isolated PG database and
sanitized fixtures. Preserve existing behavior. Document exact adapter choices,
migration conventions, test results and unresolved live checks. Commit a
coherent checkpoint and update progress.md and verification.md.

Do not deploy, modify production databases, delete legacy state or implement
analytics. Do not claim production completeness from repository inspection.
```

## Blockers to final import / cutover

- No direct live VPS/SQLite metadata, row counts, archive inventory or file manifests in this audit.
- Actual per-account Notion bindings and all rows, former source references, duplicate/archived records and ambiguous writes need read-only reconciliation.
- Better Auth PG adapter type/date/boolean compatibility and existing session behavior not runtime-tested.
- Exact production PostgreSQL version, configuration, backup/restore and recovery objectives undecided.
- LLM native MCP versus Notion adapter need remains time-dependent.
- No implementation or migration tests run; see verification.md.

Update this file after each bounded package or coherent session batch. Record actual commits, verified tests, blockers and next action. Retain all 25 roadmap checkpoints, not 25 forced sessions.
