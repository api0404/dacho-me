# Documentation

Start here rather than treating every Markdown file as a current specification.

- [Current status](current-status.md) — dated source and deployment evidence, known limitations and next work.
- [Architecture](architecture-and-integrations.md) — implemented system boundaries and integration overview.
- [Development](development.md) — setup, code ownership and test commands.
- [Implementation roadmap](roadmap/README.md) — proposed work and acceptance checkpoints, not a feature list.
- [Repository guide](../AGENTS.md) — instructions for contributors and coding agents.

## Product and domain guides

| Area | Reference | Document role |
| --- | --- | --- |
| Home | [Widget workspace](home-widgets.md) | Current behavior, layout, visibility and data refresh |
| Sleep | [Sleep without a wearable](sleep.md) | Current behavior, phone signals, estimate and morning check |
| Training | [Boostcamp runbook](../infra/boostcamp-runbook.md) · [Program sync audit](boostcamp-program-sync-audit.md) | Operational guide and provider-specific evidence |
| Movement and gym occupancy | [Architecture and integrations](architecture-and-integrations.md) | Current overview; detailed implementation lives in source |
| Nutrition | [Food discovery](food-discovery.md) | Current catalog, reference import and licensing |
| Body, goals, shared UI | [Architecture](architecture-and-integrations.md#internal-responsibilities) | Domain ownership; avoid using historical Notion-era notes as contracts |
| Places | [Places](places.md) | Location ingestion, privacy and visit evidence |
| Digital Activity | [ActivityWatch implementation](digital-activity-implementation.md) | Implemented design with dated checkpoints; see current status for release evidence |
| Journal | [Journal design](journal-design.md) | Design and implemented decisions; historical acceptance checkpoints are not current status |
| Analytics | [Semantic analytics](semantic-analytics.md) | Query, correlation and discovery contracts |
| Public pages | [Public Pages V2](public-pages-v2.md) | Blocks, working vs published revisions and sharing |

## Integrations and assistant access

| Reference | Use |
| --- | --- |
| [MCP connector](mcp-connector.md) | Native OAuth, scopes, tool catalog and data limits |
| [Assistant guide](assistant-guide.md) | Owner-written guide for connected assistants, live values and their limits |
| [Notion command reference](notion-command-reference.md) | Command envelope, receipts, tool discovery and permissions |
| [Notion assistant guide](notion-llm-guide.md) | Practical assistant workflows |
| [Notion adapter design](notion-adapter-design.md) | Command-only architecture and boundaries |
| [Notion OAuth](notion-oauth.md) | Optional account onboarding and configuration |
| [Notion webhooks](notion-webhooks.md) | Signed wakeups and polling fallback |
| [Notion projection retirement](notion-projection-retirement.md) | One-time legacy cleanup and verification; not normal runtime behavior |
| [Provider adapters and physical activity](roadmap/13-provider-adapters-and-physical-activity.md) | Shared runtime, Activity, API-only Skiline discovery and experimental RENPHO implemented in source; live acceptance separate |
| [School calendar](school-integration.md) | Temporary WebUntis and Moodle calendar feed; implemented in source, live acceptance separate |

## Operations and verification

- [Production release runbook](../infra/release/README.md): package checks, promotion, migrations and rollback.
- [Recovery runbook](../infra/release/recovery.md): backups, restore and recovery requirements.
- [PWA runbook](../infra/pwa-runbook.md) and [public SEO runbook](../infra/PUBLIC-SEO.md).
- [PostgreSQL regression audit](postgresql-regression-audit.md): regression contracts, retained evidence and coverage gaps.
- [Off-host backups — roadmap 02A](roadmap/02a-off-host-backups.md): open operational work; a deployment does not prove remote recovery.

## Planned work and research

The [numbered roadmap](roadmap/README.md) owns sequencing, dependencies and acceptance gates. Use individual package checkpoints for implementation evidence.

- [iOS widgets design](ios-widgets-design.md) — implemented generic gateway and Studio contract; see release and physical acceptance checkpoints.
- [Unified Timeline](roadmap/11-unified-timeline.md) — implemented cross-domain read model; calendar and performance follow-up in the audit.
- [Semantic Analytics](roadmap/12-semantic-analytics.md) — implemented initial scope and remaining extensions.
- [Provider adapters and physical activity](roadmap/13-provider-adapters-and-physical-activity.md) — shared provider runtime, generic sport sessions and API-only Skiline history discovery.
- [Boostcamp program sync audit](boostcamp-program-sync-audit.md) — research and implementation evidence, not the general training contract.
- [Personalized TDEE model](research/tdee-model/README.md) — research proposal for longitudinal energy expenditure estimation, data maturity and validation gates.

New research belongs under `docs/research/<topic>/`; keep credentials, raw personal exports and private fixtures outside Git. A proof of concept is not a deployed integration.

## Historical and maintenance records

- [Technical debt audit, 2026-12-17](audits/technical-debt-2026-12-17/README.md) — findings on verified GitHub main, acceptance criteria, release evidence and reconciliation of the historical backlog.
- [PostgreSQL migration archive](migration/README.md) — cutover inventory, decisions, mappings and verification.
- [PostgreSQL migration design](postgresql-migration.md) and [migration roadmap](postgresql-migration-roadmap.md) — historical planning; runtime is PostgreSQL now.
- [Application refinement](application-refinement.md) — historical UI/data interpretation notes; Notion-era statements are superseded by the current domain services.
- [Technical debt backlog](technical-debt-backlog.md) and [rework](technical-debt-rework.md) — historical issue inventory and refactor plan; verify each item against current source.

## Documentation rules

1. Current behavior belongs in the relevant domain guide. A plan belongs in `roadmap/`; experiments belong in `research/`; historical migration evidence belongs in `migration/`.
2. Keep the product README short. Link to this index rather than duplicating feature specifications and status tables.
3. Distinguish source implementation, successful CI, deployed artifact and live/real-device acceptance. Put dated release evidence in [current status](current-status.md); retain older checkpoints as historical evidence.
4. Read the actual source and tests when changing contracts. Add source links, exact test evidence and known limitations to the relevant document. Do not copy private data or secrets into documentation.
5. Update the index and affected reference on each material change. Preserve established links; move files only with a checked repository-wide link migration. Do not delete historical evidence simply because it is outdated.
6. Documentation-only changes do not trigger deployment. Follow the [release runbook](../infra/release/README.md) for executable changes.
