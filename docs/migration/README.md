# PostgreSQL migration archive

PostgreSQL became the authoritative runtime on 2026-12-09. These records describe the migration and its evidence; they do not define every current domain contract. See [current status](../current-status.md), [architecture](../architecture-and-integrations.md) and [development](../development.md) for present-day behavior.

| Record | Purpose |
| --- | --- |
| [Progress](progress.md) | Cutover outcome, imported data and verification |
| [Cutover](cutover.md) | Historical cutover sequence and rollback constraints |
| [Decisions](decisions.md) | Decisions made during the migration |
| [Inventory](inventory.md) | Legacy storage and feature inventory |
| [Schema](schema.md) | Migration-era schema design |
| [Source mapping](source-mapping.md) | Legacy-to-PostgreSQL mapping |
| [Verification](verification.md) | Migration verification contracts |

Related historical plans: [migration design](../postgresql-migration.md), [migration roadmap](../postgresql-migration-roadmap.md). Current recovery procedures live in the [recovery runbook](../../infra/release/recovery.md); follow-up regressions and off-host backup work are tracked in the [regression audit](../postgresql-regression-audit.md) and [roadmap](../roadmap/README.md). Do not rerun historical migration or destructive cleanup instructions as routine operations.
