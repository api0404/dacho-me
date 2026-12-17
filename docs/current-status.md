# Current implementation and release status

**Reviewed:** 2026-12-17  
**Source baseline:** [731ee72](https://github.com/api0404/dacho-me/commit/731ee72b254a969193ec6e8f6ed3c1b672c73deb) (generic Widget Gateway merge); the [technical debt audit](audits/technical-debt-2026-12-17/README.md) reviewed the earlier [822120d](https://github.com/api0404/dacho-me/commit/822120ddc169e0b625471576fad02d54af2ca1f7).  
**Evidence:** repository source, migration inventory and GitHub Actions job results. This is a dated checkpoint, not a live health endpoint.

## Release evidence

| Check | Evidence | Result |
| --- | --- | --- |
| Full validation and packaging | [50065606859](https://github.com/api0404/dacho-me/actions/runs/50065606859), 822120d | Full validation before packaging passed; package published |
| Production promotion | [50065635125](https://github.com/api0404/dacho-me/actions/runs/50065635125), 822120d | Package verification and PostgreSQL migration/deploy step passed |
| Widget Gateway PR validation | [50073388987](https://github.com/api0404/dacho-me/actions/runs/50073388987), PR #40 head | Full validation passed; merged as 731ee72; main packaging and promotion not established here |
| Source migration inventory | [server/migrations](../server/migrations) | 0001–0043 present; 0042 introduces the generic Widget Gateway and 0043 adds paired-device grants |

The last deployment job established by the audit is 822120d (2026-12-17). The deployed job succeeded; the actual current server revision, production database ledger, account-specific setup and live tool calls were not independently queried in this review. A successful deployment is not proof of every device, provider or feature acceptance case.

The failed 2026-12-10 checks and earlier release candidates are historical evidence, superseded for the overall release by the successful full validation above. Retain the [previous checkpoint](https://github.com/api0404/dacho-me/blob/1b49e9397b4aa3994651fde5f6331aeb3911473f/docs/current-status.md) and individual package test records.

## Implemented source and released baseline

| Area | Current scope | Reference |
| --- | --- | --- |
| PostgreSQL | Authoritative tracker/account storage; versioned migrations and release-time migration checks | [Migration record](migration/progress.md) |
| Home | Configurable device-specific widget layouts, visibility conditions, shared rendering and isolated data refresh | [Home widgets](home-widgets.md) |
| Timeline | Cross-domain read-only daily and weekly views, source coverage, logged-time fallback and responsive navigation | [Timeline](roadmap/11-unified-timeline.md) |
| iOS widgets | Four starter widgets, account-owned Studio, shared style and generic data gateway with device-specific binding consent; paired-device loader and Studio changes pending separate CI and device acceptance | [Widget design](ios-widgets-design.md) |
| Physical Activity and providers | Shared provider runtime, generic sport sessions, Skiline and experimental RENPHO acquisition | [Provider roadmap](roadmap/13-provider-adapters-and-physical-activity.md) |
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
| iOS widgets (10) | Studio and generic gateway implemented on main; physical iPhone acceptance, credential lifecycle and storage policy tracked in audit A05–A06 |
| Unified Timeline (11) | Implemented and covered by the audited hosted release; cross-domain calendar consistency and bounded summary cost remain open (A07–A08) |
| Provider adapters / physical activity (13) | Shared runtime, API-only Skiline history and experimental RENPHO are implemented in source; live authenticated synchronization, renewal and physical scale acceptance remain separate (A11/A15). |

## Maintaining this checkpoint

Record a new dated source SHA, full-check and deployment job separately. For production verification, check the deployed service revision and migration ledger, then run representative account-scoped smoke checks with authorized synthetic/test data. Record live or physical-device evidence only after performing it. Keep past evidence in Git and relevant package checkpoints. See [documentation index](README.md), [roadmap](roadmap/README.md) and [release runbook](../infra/release/README.md).
