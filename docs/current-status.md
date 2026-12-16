# Current implementation and release status

**Reviewed:** 2026-12-14  
**Source baseline:** [185ab98](https://github.com/api0404/dacho-me/commit/185ab988224e4b0ce3b278ab85674ceff488bb22); subsequent documentation-only commits include [1b49e93](https://github.com/api0404/dacho-me/commit/1b49e9397b4aa3994651fde5f6331aeb3911473f).  
**Evidence:** repository source, migration inventory and GitHub Actions job results. This is a dated checkpoint, not a live health endpoint.

## Release evidence

| Check | Evidence | Result |
| --- | --- | --- |
| Full validation and packaging | [49280737930](https://github.com/api0404/dacho-me/actions/runs/49280737930), 185ab98 | Full validation before packaging passed; package published |
| Production promotion | [49281878781](https://github.com/api0404/dacho-me/actions/runs/49281878781), 185ab98 | Package verification and PostgreSQL migration/deploy step passed |
| Source migration inventory | [server/migrations](../server/migrations) | 0001–0034 present; latest is Notion OAuth |
| Documentation-only follow-up | [Roadmap package 13](roadmap/13-provider-adapters-and-physical-activity.md) | Proposed architecture only; no code or database changes |

The last confirmed deployment job in this review is 185ab98 (2026-12-14, 12:03 UTC workflow start). The deployed job succeeded; the actual current server revision, production database ledger, account-specific setup and live tool calls were not independently queried in this review. A successful deployment is not proof of every device, provider or feature acceptance case.

The failed 2026-12-10 checks and earlier release candidates are historical evidence, superseded for the overall release by the successful full validation above. Retain the [previous checkpoint](https://github.com/api0404/dacho-me/blob/1b49e9397b4aa3994651fde5f6331aeb3911473f/docs/current-status.md) and individual package test records.

## Implemented source and released baseline

| Area | Current scope | Reference |
| --- | --- | --- |
| PostgreSQL | Authoritative tracker/account storage; versioned migrations and release-time migration checks | [Migration record](migration/progress.md) |
| Home | Configurable widget instances, visibility conditions, shared rendering and isolated data refresh | [Home widgets](home-widgets.md) |
| Training | Boostcamp history and active program import, major/minor versions and session associations; next-workout position fixes | [Boostcamp runbook](../infra/boostcamp-runbook.md) |
| Gym occupancy | Provider samples, own/provider forecast evaluation, configurable display capacity and manual headcount records | [Architecture](architecture-and-integrations.md) |
| Nutrition | Canonical personal foods and historical macro snapshots; BLS discovery and explicit OFF lookups; BLS reference import requires operator action | [Food discovery](food-discovery.md) |
| Body and goals | Weight, illustrated measurement workflow and linked progress | [Architecture](architecture-and-integrations.md) |
| Places | Private location evidence, zones, visits and reconstructed journeys | [Places](places.md) |
| Digital Activity | Windows/ActivityWatch bridge, private interval analytics and rule management through shared MCP | [Digital Activity](digital-activity-implementation.md) · [MCP](mcp-connector.md) |
| Journal | Private entries, reusable metrics, references, prompts and shared tools; responsive writing workspace | [Journal](journal-design.md) |
| Analytics | Shared metric catalog, queries, correlations, discovery and browser Explorer (12A–12E initial scope) | [Semantic analytics](semantic-analytics.md) |
| Public pages | Typed layouts/blocks, private working revisions, publication and asset access | [Public Pages V2](public-pages-v2.md) |
| Notion | Shared typed Command Inbox, scope controls, diagnostics, signed wakeups and optional OAuth onboarding; periodic projections retired from source | [Notion command reference](notion-command-reference.md) · [OAuth](notion-oauth.md) |
| MCP | Native scoped tracker tools, context detail, digital rules and owner-only release tools | [MCP connector](mcp-connector.md) |

These are code/release-baseline descriptions, not claims that optional setup is enabled for all accounts. The [changelog source](../client/src/features/changelog/entries.ts) contains dated product changes, and the release history is available in [GitHub Actions](https://github.com/api0404/dacho-me/actions).

## Remaining work

| Area | Status / next evidence |
| --- | --- |
| Off-host backup (02A) | Open P0 per roadmap; no verified recurring encrypted remote snapshot/restore evidence reviewed |
| PostgreSQL regressions | Retain R6–R9 follow-up and regression contracts; no new audit of complete coverage performed |
| Notion retirement | Runtime replaced; account-specific remote cleanup, permission configuration and live parity are separate acceptance tasks |
| Digital Activity | Physical multi-device acceptance, continuity and recovery not independently reverified |
| Journal | Live native/Notion acceptance, recurrence/DST/restart coverage and physical device checks remain separate |
| Semantic Analytics | Additional dimensions/metrics, representative workload benchmarks and live source parity |
| iOS widgets (10) | Planned; revisit legacy storage assumptions |
| Unified Timeline (11) | Implementation candidate; read model and workspace verification pending |
| Provider adapters / physical activity (13) | Shared lifecycle, Activity workspace and migration 0035 deployed in release `909deb8`. API-only Skiline history discovery is the next source candidate; live authenticated synchronization and renewal remain unverified. |

## Maintaining this checkpoint

Record a new dated source SHA, full-check and deployment job separately. For production verification, check the deployed service revision and migration ledger, then run representative account-scoped smoke checks with authorized synthetic/test data. Record live or physical-device evidence only after performing it. Keep past evidence in Git and relevant package checkpoints. See [documentation index](README.md), [roadmap](roadmap/README.md) and [release runbook](../infra/release/README.md).
