# 12 — Semantic Analytics: generic metrics and dimensions

**Status:** Planned  
**Priority:** P2 (strategic)  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** Stable PG and domain contracts; target Digital Activity and Journal available. Timeline useful but not technically required.

## Objective

Make validated cross-domain analysis reusable instead of introducing a bespoke MCP tool for every question.

## Required context

- [Repository guide](../../AGENTS.md)
- [postgresql-migration.md](../postgresql-migration.md)
- [journal-design.md](../journal-design.md)
- [digital-activity-implementation.md](../digital-activity-implementation.md)
- [mcp-connector.md](../mcp-connector.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] Start with dedicated design: metric catalog, grains, units, dimensions, allowed aggregations, filters, join paths, timezones, coverage/provenance and versioning. Audit existing get_timeseries/compare_periods contracts for reuse.
- [ ] Build first SQL views/read services in PostgreSQL, account-scoped and rebuildable. Define explicit compatible grains and prevent join fan-out, overlap double counting and mixing incomparable load/scale units.
- [ ] Pilot concrete queries: prior-seven-day nutrition vs comparable training performance; digital active time by place/day; perceived workout performance vs objective results. Report sample size, missingness and association rather than causal claims.
- [ ] Expose bounded generic query interface (catalog discovery, validated metric/dimension selection, filter, grouping, pagination and cost limits). No arbitrary SQL from LLMs. Add scoped MCP and later explorer UI after contract verification.
- [ ] Benchmark against representative synthetic data; add materialized views or separate analytical storage only if measured requirements justify them. Document metric definitions, reproducibility and operation.

## Acceptance criteria

- [ ] Reference queries match independently computed expected fixtures; grain, unit, missingness, provenance and sample size are explicit.
- [ ] Invalid joins, unbounded requests and unauthorized datasets are rejected; tests cover multi-reference Journal and interval overlap.
- [ ] Document API/MCP contracts, performance evidence and remaining limits before expanding metrics or UI.

## Out of scope

Speculative warehouse/cube technology, arbitrary SQL, causal or productivity scoring, duplicating canonical writes.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Expand only from measured use cases and update the roadmap before additional scope.

## Checkpoint

- Status: Planned
- Implementation commit: —
- Verification evidence: —
- Decisions / remaining work: —
