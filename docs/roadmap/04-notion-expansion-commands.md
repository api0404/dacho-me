# 04 — Notion adapter: shared MCP commands and projection retirement

**Status:** Shared MCP transport and projection retirement in released baseline; remote cleanup and full field/filter parity remain separate.
**Priority:** P1  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 03 verified MVP; write phase conditional on actual client workflow.

> Current scope is the shared MCP registry and command-only transport. Earlier projection and flat-command milestones below are historical evidence, superseded by the unified toolset and retirement commits.

## Objective

Expand reliable assistant-facing projections and, only if needed, restore controlled daily logging through Notion.

## Required context

- [Repository guide](../../AGENTS.md)
- [notion-adapter-design.md](../notion-adapter-design.md)
- [mcp-connector.md](../mcp-connector.md)
- [postgresql-regression-audit.md](../postgresql-regression-audit.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] Add Training Sessions/Sets, Goals/Milestones and Movement projections; Places summaries separate explicit opt-in. Measure initial backfill, incremental lag, deletion and rebuild.
- [ ] Test target assistant's native MCP support and Notion write capabilities. Record go/no-go decision for commands; read-only expansion can ship without commands.
- [ ] If justified, provision separate Command Inbox with typed allowlisted log/correct nutrition, weight/body and later goal actions. Require explicit submission, scoped authorization, stable target IDs, expected revisions and idempotent request IDs.
- [ ] Dispatch through existing canonical domain services; expose result/error and refresh projections from committed data. Reject arbitrary remote edits, untrusted text instructions, changed intent and unauthorized/destructive actions.
- [ ] Complete touched R6/R7 and R3 receipt cases; document disconnect, remote cleanup, retries, repair and operational limits.

## Acceptance criteria

- [ ] Expanded projections remain opt-in, bounded and consistent with canonical records.
- [ ] Write phase is either explicitly deferred with reason or verified against the actual client, including replay, conflict, revocation and failure cases.
- [ ] No dual-master synchronization or dependency on external provider pricing/product predictions.

## Out of scope

Arbitrary SQL, generic page edits, raw private location data, unconditional bidirectional replication.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [05-digital-activity-bridge](05-digital-activity-bridge.md).

## Checkpoint

- Status: Unified transport productive; retirement release pending
- Implementation commits: `cd7ffe2`, `c41a029`, `e286d53`, `cb5dc37`
- Verification evidence: production deployment 48655243849 and [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped.
- Decisions / remaining work: finish browser fixture updates, full CI, backup gate, release, tool field/filter parity audit, live guide update and one-time cleanup. No projection recreation.

## Candidate implementation (2026-12-10)

Implemented the opt-in PostgreSQL-backed manual-export vertical slice and initial catalog in a release-disabled candidate. The official Notion data-source API contract was reviewed; actual disposable workspace/assistant capability and real export remain unverified. The server requires `DACHO_NOTION_ADAPTER_ENABLED=true` before connecting or exporting; do not enable it until 02A and the external pilot are complete. No production data was exported. New tests are committed for CI, not reported as passing until execution evidence exists.

## Implementation follow-up

Added persisted scheduling and retry state, per-account PostgreSQL advisory lock, token rotation, fixed/rolling range changes, conservative remote cleanup and repair, opt-in Places daily coverage, and a separately gated Command Inbox with strict allowlisted JSON inputs, canonical domain services and PostgreSQL write receipts. Commands require both `DACHO_NOTION_COMMANDS_ENABLED=true` and explicit account consent. The inbox must be private: anyone with its edit permission can submit commands under the connected account. Destructive commands are not supported. No production activation or data export. GitHub CI and the disposable Notion client/workspace pilot remain required, as do the backup gate and full R6/R7 parity audit. Remote unknown outcomes require review; no automatic deletion of external user content. The first implementation CI failure (shared date controls and migration count assertion) is addressed in this follow-up; rerun validation before release.

## Local review verification (2026-12-10)

- TypeScript and Vue type checks passed.
- Production build passed.
- Backend unit tests: 49/49.
- PostgreSQL integration tests: 32/32.
- PostgreSQL migration and authentication smoke passed.
- Client unit tests: 33/33.
- Worker tests: 4/4.
- Release infrastructure tests: 15/15.
- Shortcut tests: 1/1.
- Playwright: all 21 jobs passed; PostgreSQL-backed standalone fixture verified separately.

The review strengthened authorization, reconciliation identity checks,
scheduler concurrency, persistent rate-limit handling, command receipts
and regression coverage.

Remaining gates: hosted CI, real Notion API and assistant pilot,
remaining R6/R7 regression cases, and operational package 02A.
No production deployment or activation was performed.

## Batch setup follow-up (2026-12-10)

The settings UI now supports selecting multiple missing projections, previewing each record count and field set, and provisioning sequentially after explicit consent. Recommended bounded ranges are editable; account-wide sources have no rolling window and Places is excluded by default and requires separate consent. Initial automatic sync can be queued during provisioning, with a two-minute delay to reduce contention with the setup. The flow stops on the first failed provisioning request and refreshes persisted state; it never blindly retries uncertain remote creates. Existing projection controls and manual setup remain available. No schema migration is required. Added browser and PostgreSQL regression cases; execution and real Notion verification remain pending for this follow-up.

## Food creation follow-up (2026-12-10)

Added the strict `create_food` command with optional atomic initial nutrition booking, current nutrition grant checks, canonical profile validation, duplicate detection against PostgreSQL and persistent request receipts. Regression coverage includes denied grants, replay, changed intent, duplicate profiles, lost remote acknowledgement and rollback of invalid combined bookings. No schema migration. CI and external verification pending.

## Workflow parity follow-up (2026-12-10)

Added full food-profile corrections, shared MCP unit conversion, existing-food batch logging, entry replacement and notes, explicit single-record deletion, day completion, nutrition targets, partial body/weight edits, body notes, goal deletion and milestone creation/edit/assignment/deletion (linked goals must first be reassigned). Added a [command reference](../notion-command-reference.md). All writes retain canonical validation, module authorization and persistent receipts. Backfill performance is intentionally deferred. Regression coverage extended; hosted CI and external verification pending.

## Schema and projection expansion (2026-12-10)

Implemented allowlisted additive v2 schema upgrades with parent/source identity and legacy type validation; no database recreation. Added typical quantity/favorite, logged quantity semantics, nutrition completeness/confidence, goal progress/schedule metrics, and opt-in current training plan, hourly movement, zone/day Places summaries and observed hourly Gym Occupancy. Existing location coverage remains unchanged. Notes exports and forecast histories remain deferred. No PostgreSQL migration; test coverage extended, CI and real Notion API verification pending.

## Single-entry nutrition receipt (2026-12-10)

New `log_nutrition` receipts include the exact saved entry and the PostgreSQL day balance from the same transaction. The top-level ID is preserved. Receipts store the snapshot for exact replay. Historical ID-only receipts and other command results remain compatible. Notion receives the complete JSON in ordered rich-text segments within its size limits. No migration was needed.

Local type checks, production build, repository tests and all 35 PostgreSQL tests passed. Production release `58d4c6f` processed an actual Command Inbox booking. Its entry, totals, effective targets and remaining amounts matched PostgreSQL. Replaying the same request produced the same receipt and exactly one entry. A revision-checked Notion deletion removed the synthetic booking, confirmed in PostgreSQL. The existing Command Inbox reference and LLM guide were updated in Git and Notion. [Release validation](https://github.com/api0404/dacho-me/actions/runs/48641855386), [production deployment](https://github.com/api0404/dacho-me/actions/runs/48642376875)

## Command Inbox latency verification (2026-12-10)

Release `1e8bf19` separated the command worker from automatic projection execution and routed signed page events to the exact inbox row. The focused PostgreSQL regression held a projection open while the webhook-triggered command completed. All 36 PostgreSQL tests passed. Ten actual Notion connector submissions before and ten after verified the complete receipt path, with the maximum dropping from 24.44 s to 7.05 s. The median was 4.05 s before and 4.16 s after. The sub-three-second target remains open. Test bookings and the fictional coffee booking were removed. [Measurement protocol and full timings](../notion-webhooks.md#production-latency-measurement-2026-12-10)

## Unified MCP tracker transport (2026-12-10)

The earlier flat commands and their dispatcher were replaced with the native tracker MCP catalog, shared schema registrations and callbacks. The Notion envelope is now {action,requestId,input} for both reads and writes, with per-item native batch outcomes and full transport-level response snapshots. No compatibility adapter is retained; historical benchmark receipts are unaffected. Gym and Digital Activity now share the native registry with explicit OAuth scopes. Historical target resolution for write balances is shared. CI and production verification for this revision are pending.

Release `c41a029` fixed shared nutrition savepoints and advisory-lock ordering, aligned inbox validation with the native registrations, and applied account and module locks before both execution and replay. Targeted integration tests and hosted validation passed. On production, the Notion connector discovered schemas, found a food, and read a paginated training result. It also booked and deleted a marked nutrition entry, fetched both receipts directly, and matched the saved entry, totals, targets and remaining amounts against PostgreSQL. All five test pages were moved to Trash. The API reference and LLM Instructions were updated in Notion, with the personal-conventions section verified unchanged. [CI](https://github.com/api0404/dacho-me/actions/runs/48654701018), [deployment](https://github.com/api0404/dacho-me/actions/runs/48655243849)

## Projection retirement (2026-12-10)

`e286d53` removes the projection implementation, endpoints, scheduler, UI and projection-specific remote helpers. Migration 0023 retains database identities in `core.notion_retired_databases`, and retains the old projection tables through the rollback window; a later migration may drop them. No historical migration is rewritten. The offline cleanup script defaults to dry run and verifies managed remote identity before moving a database to trash. The inbox, receipts, native MCP and webhook processing remain. [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped. Live Notion copies remain until an operator performs the [cleanup](../notion-projection-retirement.md). All 15 historical projection kinds have corresponding tool families; complete field/filter parity is not yet demonstrated.


## Release checkpoint (2026-12-14)

Full validation [49280737930](https://github.com/api0404/dacho-me/actions/runs/49280737930) and deployment [49281878781](https://github.com/api0404/dacho-me/actions/runs/49281878781) passed for `185ab98`. This supersedes earlier release-blocked status for the overall release, not individual unverified acceptance items. See [current status](../current-status.md). No independent live account/device checks were performed in this documentation review.
