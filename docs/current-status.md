# Current implementation and release status

**Reviewed:** 2026-12-17  
**Source baseline:** [f5f37ef](https://github.com/api0404/dacho-me/commit/f5f37eff3a33cfe0b9dad7b98868dc580958d9e7), with the Widget Gateway, protocol-4 promotion and native provider adapters. See the [refreshed technical debt audit](audits/technical-debt-2026-12-17/README.md).

**Evidence:** repository source, migration inventory and GitHub Actions job results. This is a dated checkpoint, not a live health endpoint.

## Release evidence

| Check | Evidence | Result |
| --- | --- | --- |
| Full validation and packaging | [50080417141](https://github.com/api0404/dacho-me/actions/runs/50080417141), f5f37ef | Full validation passed and the package was published |
| Production promotion | [50080454536](https://github.com/api0404/dacho-me/actions/runs/50080454536), f5f37ef | Protocol 4 applied migration 0042 during maintenance and verified the expected release after reopening |
| Dependency review | [50080417265](https://github.com/api0404/dacho-me/actions/runs/50080417265), f5f37ef | Both npm checks and the Windows PyPI check passed |
| Windows package and publication | [50079432504](https://github.com/api0404/dacho-me/actions/runs/50079432504), e5dd4d6 | Packaged, smoke-tested and published |
| Source migration inventory | [server/migrations](../server/migrations) | 0001–0042 present; 0042 introduces the generic Widget Gateway |

The latest promotion job reviewed on December 17 confirmed the running release through its HTTPS readiness probes. Production accounts, live provider synchronization, checkpoint alerts and physical devices were outside the audited job evidence. Keep the prior [822120d validation](https://github.com/api0404/dacho-me/actions/runs/50065606859) and [promotion](https://github.com/api0404/dacho-me/actions/runs/50065635125) as historical evidence.

## Implemented source and released baseline

| Area | Current scope | Reference |
| --- | --- | --- |
| PostgreSQL | Authoritative tracker/account storage; versioned migrations and release-time migration checks | [Migration record](migration/progress.md) |
| Home | Configurable device-specific widget layouts, visibility conditions, shared rendering and isolated data refresh | [Home widgets](home-widgets.md) |
| Timeline | Cross-domain read-only daily and weekly views, source coverage, logged-time fallback and responsive navigation | [Timeline](roadmap/11-unified-timeline.md) |
| iOS widgets | Four starter widgets, account-owned Studio, shared style and generic data gateway with device-specific binding consent in the reviewed release | [Widget design](ios-widgets-design.md) |
| Physical Activity and providers | Shared provider runtime, generic sport sessions, Skiline and native Boostcamp and experimental RENPHO adapters | [Provider roadmap](roadmap/13-provider-adapters-and-physical-activity.md) |
| School calendar (temporary) | Isolated WebUntis and Moodle import with a private calendar feed; not tested with live accounts | [School calendar](school-integration.md) |
| Training | Boostcamp history and active program import, major/minor versions and session associations; next-workout position fixes | [Boostcamp runbook](../infra/boostcamp-runbook.md) |
| Gym occupancy | Provider samples, own/provider forecast evaluation, configurable display capacity and manual headcount records | [Architecture](architecture-and-integrations.md) |
| Nutrition | Canonical personal foods and historical macro snapshots; BLS discovery and explicit OFF lookups; BLS reference import requires operator action; vitamins and minerals from BLS components or own values per food in the Nutrients tab and over MCP, both compared with DGE/ÖGE, EFSA or NASEM values; saved meals and snacks suggested for what is left of a day, adjusted and logged in one step, in the web app and over MCP | [Food discovery](food-discovery.md) |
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
| iOS widgets (10) | Studio and generic gateway implemented on main; physical iPhone acceptance, credential lifecycle, storage policy and upgrade/rollback tracked in audit A05–A06 and A18 |
| Unified Timeline (11) | Implemented and covered by the audited hosted release; cross-domain calendar consistency and bounded summary cost remain open (A07–A08) |
| Provider adapters / physical activity (13) | Shared runtime, API-only Skiline history and experimental RENPHO are implemented in source; live authenticated synchronization, renewal and physical scale acceptance remain separate (A11/A15). |

## Maintaining this checkpoint

Record a new dated source SHA, full-check and deployment job separately. For production verification, check the deployed service revision and migration ledger, then run representative account-scoped smoke checks with authorized synthetic/test data. Record live or physical-device evidence only after performing it. Keep past evidence in Git and relevant package checkpoints. See [documentation index](README.md), [roadmap](roadmap/README.md) and [release runbook](../infra/release/README.md).
