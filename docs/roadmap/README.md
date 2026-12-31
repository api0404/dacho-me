# Post-cutover implementation roadmap

**Decision date:** 2026-12-10  
**Reviewed source:** [`cb5dc37`](https://github.com/api0404/dacho-me/commit/cb5dc374c244b53385acaf5c85454bf5d0646c80)  
**Status:** Index refreshed 2026-12-14 against [185ab98](https://github.com/api0404/dacho-me/commit/185ab988224e4b0ce3b278ab85674ceff488bb22) and successful release evidence. Individual historical checkpoints are retained. See [current status](../current-status.md) and [documentation index](../README.md).

PostgreSQL became the production authority on December 9; see the [migration record](../migration/progress.md). The next direction is stability, restoration of practical LLM workflows, new data acquisition, then cross-domain insight. Preserve the existing UI, account isolation and native PostgreSQL authority.

## Ordered work packages

Each package is a bounded Codex handoff, not a promise that it fits one usage window. Split at testable checkpoints rather than skipping verification.

| ID | Package | Priority | Status |
| --- | --- | --- | --- |
| 01 | [PostgreSQL regressions: core identity and authorization](01-postgres-regressions-core.md) | P0 | Implemented and verified locally |
| 02 | [PostgreSQL regressions: privacy and recovery](02-postgres-regressions-recovery.md) | P0 | Locally verified, off-host recovery pending |
| 02A | [Recurring encrypted off-host backups](02a-off-host-backups.md) | P0 | Planned; destination approval required |
| 03 | [Notion adapter: read-only MVP](03-notion-read-mvp.md) | P1 | Superseded; projection runtime retired in released source; remote cleanup separately tracked |
| 04 | [Notion adapter: shared MCP commands and projection retirement](04-notion-expansion-commands.md) | P1 | Shared typed inbox released; remote cleanup and account acceptance separate |
| 05 | [Digital Activity: local collection and Windows bridge](05-digital-activity-bridge.md) | P1 | Windows package verified in CI; physical pilot open |
| 06 | [Digital Activity: PostgreSQL ingestion and device lifecycle](06-digital-activity-ingestion.md) | P1 | Deployed and verified with synthetic production data; owner pilot open |
| 07 | [Digital Activity: interval analytics and dashboard](07-digital-activity-analytics-ui.md) | P1 | Deployed and verified with synthetic production data; two-device pilot open |
| 08 | [Journal: core entries and reusable metrics](08-journal-core.md) | P1 | Implemented in released baseline; live/device acceptance separately open |
| 09 | [Journal: context, reminders and MCP](09-journal-context-reminders-mcp.md) | P1 | Implemented in released baseline; live/device acceptance separately open |
| 10 | [iOS widgets: Scriptable MVP](10-ios-widgets-mvp.md) | P2 | Planned |
| 11 | [Unified Timeline: cross-domain read model](11-unified-timeline.md) | P1 | Implementation candidate; verification pending |
| 12 | [Semantic Analytics: generic metrics and dimensions](12-semantic-analytics.md) | P2 (strategic) | 12A–12E initial scope released; extensions and benchmarks open |
| 13 | [Provider adapters and physical activity](13-provider-adapters-and-physical-activity.md) | P1 | Proposed; audit and implementation plan documented |
| 14 | [Meals and suggestions](14-meals-and-macro-fitting.md) | P2 | Meals and suggestions deployed with `9d26914`; snack rules (migration 0058) implemented and verified locally |

## Gates and parallel work

- **P0 release gate:** close R1–R5 in packages 01–02, verify hosted CI, and complete operational backup package 02A before larger production feature releases. R6–R9 are still tracked in the regression audit; restore relevant cases when touching domains and schedule remaining cases explicitly. Do not treat green smoke tests as complete regression coverage.
- **Immediate local collection:** Digital Activity phase 0 can begin now with opt-in ActivityWatch on the owner's computers, independent of server deployment. Preserve local history for later authorized backfill. The Notion capability spike can also use disposable data before the gate.
- **Notion first** is a workflow priority, not a prerequisite for Digital Activity, Journal or Widgets. Native MCP remains preferred where usable. The shared typed inbox is now the chosen Notion transport; periodic projections are retired in source.
- **Digital Activity and Journal** acquire new time-dependent observations; favor them before broad analytics. Journal is in the released baseline; keep live and device acceptance separate from release checks.
- **Widgets** are an independent quick-win candidate and may move earlier; adapt their old storage assumptions to PostgreSQL.
- **Timeline and analytics** depend on stable source contracts, not on each other. Start conventions for time, grains and missingness early; defer full implementations until useful source data is available. Calendar synchronization is not committed scope.

## Why this order

| Feature | Immediate benefit | Long-term benefit | Estimated relative scope |
| --- | --- | --- | --- |
| Stability / recovery | Critical risk reduction | Critical foundation | S–M across bounded packages |
| Notion adapter | High if client workflow needs it | Medium | M–L |
| Digital Activity | High | Very high | L–XL |
| Journal | Medium | Very high | L |
| Widgets | High | Moderate | M |
| Unified Timeline | Medium | High | M–L |
| Semantic Analytics | Medium initially | Very high | XL |

These are qualitative estimates, not measured development times or Codex quota forecasts.

## Execution protocol

1. Read [AGENTS.md](../../AGENTS.md), this index, selected package, its linked specs and current relevant source/tests. Recheck HEAD and verify any stale assumptions.
2. Select one package or bounded slice. Record exact scope, acceptance criteria, dependencies and intentionally deferred work. Existing domain specs remain detailed source of requirements; this roadmap governs sequencing, not arbitrary contract changes.
3. Implement and verify targeted tests, full CI when required, actual device/remote checks where applicable. Use synthetic data, no production secrets. Respect existing release process and docs-only CI behavior.
4. Update this index and the package checkpoint with status, commit, test paths/runs, decisions, known limitations and remaining work. Mark blocked work explicitly; do not mark planned or partially verified features shipped.
5. Keep application changes separate from planning changes. Do not deploy merely because this document exists.

## Documentation maintenance

The [technical debt backlog](../technical-debt-backlog.md) predates the cutover. Re-triage TD-007, TD-023 and TD-025 and measure remaining performance items against PostgreSQL. The [widget specification](../ios-widgets-design.md) still contains legacy storage assumptions; correct them in package 10. The Timeline and Semantic Analytics packages intentionally start with detailed design because neither has a complete independent specification yet.

## Checkpoints

[Package 01](01-postgres-regressions-core.md#checkpoint) passed local PostgreSQL, backend, client, browser and Python checks on 2026-12-10. [Package 02](02-postgres-regressions-recovery.md#checkpoint) passed the local privacy and isolated restore checks on 2026-12-10. Hosted [CI run 48502695394](https://github.com/api0404/dacho-me/actions/runs/48502695394) passed for `8e0da4c8`. The remaining operational P0 gate is tracked explicitly in [package 02A](02a-off-host-backups.md). Existing IDs 03–12 are unchanged.

## Historical release checkpoints (2026-12-10)

Packages 05–07 shipped in `d9a2772` after hosted checks, verified local restore and production migrations 0018 and 0019. The public HTTPS smoke passed with a temporary synthetic account. Windows CI published an installable package. Physical source and recovery checks and a two-device pilot remain open. The owner directed proceeding for this release with a verified local backup. Package 02A remains open. [Release validation](https://github.com/api0404/dacho-me/actions/runs/48545277357), [production deployment](https://github.com/api0404/dacho-me/actions/runs/48545865542), [Windows package](https://github.com/api0404/dacho-me/actions/runs/48545277315/artifacts/16404628749)

**Historical 2026-12-10 checkpoint (superseded for overall release status by [2026-12-14 evidence](../current-status.md)):** [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped. The last confirmed production deployment of the unified inbox is `c41a029` (run 48655243849). Quick Add macro preview passed checks on `92b6b7a`, but deployment was skipped in that push workflow. Journal and projection retirement remain unshipped; migration 0022 adds Journal, 0023 retires the projection mappings. See [current status](../current-status.md) and [retirement instructions](../notion-projection-retirement.md).
