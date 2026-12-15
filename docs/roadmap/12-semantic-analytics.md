# 12 — Semantic Analytics: generic queries and cross-domain insights

**Status:** Initial 12A–12E scope in released baseline; extensions, live source parity and broader benchmarks remain open  
**Priority:** P2 (strategic)  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** Stable PostgreSQL and domain contracts. Digital Activity and Journal are required for their respective metrics, not for the initial analytics MVP. The Unified Timeline is complementary, not a blocking dependency.

## Objective

Turn dacho.me from a collection of trackers into a reusable, account-scoped analytical platform. A user or assistant should be able to discover available metrics, query and compare them, calculate associations across domains, and find potentially interesting relationships without introducing a bespoke MCP tool for each question.

Use PostgreSQL as the authoritative source. Native MCP and the private Notion Command Inbox must expose the same validated analytics contracts through the existing shared toolset. Analytics is a read model, not another canonical data store.

## Current baseline

Source reviewed at [64eaf03](https://github.com/api0404/dacho-me/commit/64eaf03db19b57a43615aafe1cb0191f6c42cf4c). This is a source review, not production or performance verification.

- [tracker-tools.ts](../../server/src/domains/integrations/tracker-tools.ts) already provides nine fixed metrics: calories, protein, carbs, fat, steps, weight, training sessions, training sets and training minutes.
- `get_timeseries` aligns those metrics on local calendar dates, groups by day/week/month, includes coverage and supports rolling averages. `compare_periods` provides period means, changes and paired comparisons. Preserve their existing names, semantics and response shapes.
- The current metric map contains units and scopes, but not a general dimension, grain, join or correlation model.
- [tracker-toolset.ts](../../server/src/domains/integrations/tracker-toolset.ts) is the common registration point for native MCP and Notion. The [Notion inbox](../../server/src/domains/notion/inbox-tools.ts) uses the same registrations and schemas; no additional Notion database or synchronized projections are needed.
- Domain-specific analytical services already exist for [Places](../../server/src/domains/places/analytics.ts), [Digital Activity](../../server/src/domains/digital-activity/analytics.ts), [training strength](../../server/src/domains/training/strength.ts) and [weight trends](../../server/src/domains/weight/trend.ts). Reuse their validated semantics rather than recreating them inconsistently.
- PostgreSQL stores account-scoped nutrition days and entries, body measurements, movement observations, training sessions and sets, place events, digital intervals and Journal entries, references and numeric metrics. Occupancy has separate studio access rules.
- No generic semantic analytics domain, query planner or automatic cross-domain correlation engine was present in the reviewed tree.

## Required context

- [Repository guide](../../AGENTS.md)
- [PostgreSQL migration](../postgresql-migration.md) and [schema](../migration/schema.md)
- [Journal design](../journal-design.md)
- [Digital Activity implementation](../digital-activity-implementation.md)
- [Places](../places.md)
- [Native MCP](../mcp-connector.md) and [Notion command reference](../notion-command-reference.md)
- [Unified Timeline](11-unified-timeline.md)

Verify current source, migration status and tests before implementation. Historical documentation may describe legacy storage or proposed contracts.

## Target architecture

```mermaid
flowchart TD
    N[Notion Command Inbox] --> T[Shared MCP toolset]
    M[Native MCP] --> T
    T --> A[Semantic Analytics service]
    UI[Analytics Explorer] --> A
    A --> C[Metric and dimension registry]
    A --> Q[Validated query and join planner]
    Q --> S[Statistics and insight discovery]
    Q --> R[Account-scoped read models]
    S --> R
    R --> P[(PostgreSQL canonical domain schemas)]
```

A proposed `server/src/domains/analytics/` owns catalog definitions, validated query contracts, planning, statistics, read services and MCP registrations. Keep domain-specific normalization in the source domains where appropriate. Reuse shared account/module authorization, transaction helpers, time handling and pagination.

Begin with SQL views or bounded domain read services and PostgreSQL aggregate, window and statistical functions (`corr`, `covar_samp`, `regr_slope`). Application-side statistics are acceptable over bounded aligned samples when SQL would be unnecessarily complex. Do not introduce a warehouse, separate database, universal event table or external analytical engine without measured need.

## Semantic model

### Metric registry

Every metric has a stable namespaced ID and a versioned definition. The catalog is the source of truth for discovery, compatibility, validation, execution and explanation. Keep legacy metric aliases for existing tools.

A proposed definition, not an implemented schema:

```json
{
  "id": "nutrition.calories",
  "version": 1,
  "unit": "kcal",
  "nativeGrain": "day",
  "allowedGrains": ["day", "week", "month"],
  "allowedAggregations": ["sum", "avg"],
  "dimensions": ["date", "weekday"],
  "requiredScopes": ["nutrition:read"],
  "missingPolicy": "exclude",
  "supportsRolling": true,
  "supportsLag": true
}
```

Definitions also specify a trusted read provider, exact numerator/denominator where relevant, additive versus non-additive behavior, permitted filters, timezone and temporal semantics, coverage criteria, supported join paths and provenance. Never use user-provided SQL identifiers or expressions as executable code.

Expose dynamic, account-specific numeric Journal metrics and body measurement fields through stable IDs when their units, scales, references and permissions are suitable. Do not merge similarly named custom metrics or incompatible scale versions automatically. Catalog discovery returns only currently authorized metrics.

### Candidate metrics and dimensions

| Domain | Candidate metrics | Useful dimensions |
| --- | --- | --- |
| Nutrition | Energy, macros, meal count, target deviation, food quantity | Day, food, meal time when known |
| Body | Weight, trend, change rate, numeric measurements | Day, measurement field |
| Training | Sessions, sets, duration, volume, e1RM, reps, intensity, frequency | Exercise variant, session, program, day |
| Movement | Steps, observed hourly activity | Hour, day |
| Places | Visit count, dwell time, travel time | Zone, category, day |
| Digital Activity | Unique active time, app/domain/category time, evening usage | Device, application, category, hour |
| Journal | Numeric energy, mood, subjective performance and custom values | Metric ID, reference type, effective date |
| Occupancy | Observed utilization, forecast error, utilization during workout | Authorized studio, hour, forecast lead/model version |
| Goals | Progress, target deviation, milestone completion | Goal, date |

These are candidates, not a promise that every historical value is available. Register each metric only after verifying the canonical source and its definitions. Goals and occupancy are later expansion candidates; the nine existing daily metrics form the MVP.

### Grains and join strategies

| Strategy | Example |
| --- | --- |
| Same local day / week | Daily calories and steps |
| Relative window before an event | Mean intake in seven days preceding a workout |
| Lagged day or period | Evening digital activity versus next-day energy |
| Interval intersection | Digital active time inside a place visit |
| Explicit source reference | Journal workout rating joined to its training session |

The query planner must establish a common observation grain before joining. Aggregate each input independently to that grain; reject many-to-many fan-out, ambiguous relationships and unsupported conversions. A workout is not necessarily a calendar-day observation. A date-only entry must never acquire an invented time. For interval attribution use intersections, clipping and deduplication consistent with domain coverage rules, including overlapping devices, visits and DST boundaries. Unknown location or uncovered time must remain unknown.

Use canonical exercise variant identifiers and comparable load units when analyzing training. Do not average unrelated lifts or combine distinct measurement scales without an explicit defined transformation. Weight trends and other non-additive metrics require their own aggregation rules.

## Generic query contracts

The following tools are proposed. Validate the final Zod schemas and output contracts before exposing them; existing tools remain backwards compatible.

| Tool | Purpose |
| --- | --- |
| `describe_metrics` | Discover authorized metrics, units, versions, supported grains, filters, dimensions and operations |
| `query_metrics` | Select, filter, group, aggregate and return bounded observations |
| `correlate_metrics` | Align two metrics or expressions and compute statistical associations |
| `discover_insights` | Find eligible, interesting relationships using a bounded search policy |
| `explain_metric` | Explain exact definitions, compatibility, lineage and coverage |

Use explicit validated metric expressions: metric ID, allowed aggregation, typed filters, optional rolling/relative window and lag. Query options include a bounded date range, observation grain, permitted grouping dimensions, sorting and pagination. Disallow arbitrary SQL, arbitrary formulas, unknown dimensions, unbounded scans and caller-supplied account IDs.

### Example: prior nutrition and bench press performance

Illustrative Notion command envelope (not callable until implemented). The exercise variant ID must be obtained from discovery rather than guessed. The equivalent native MCP call uses only the input object.

```json
{
  "action": "correlate_metrics",
  "requestId": "8a8af2d4-8cef-4ca5-a07a-f00c609b1d13",
  "input": {
    "x": {
      "metric": "nutrition.calories",
      "aggregation": "avg",
      "window": {
        "days": 7,
        "excludeCurrent": true
      }
    },
    "y": {
      "metric": "training.estimated_1rm",
      "aggregation": "max",
      "filters": {
        "exerciseVariantId": "<discovered-id>"
      }
    },
    "grain": "training_session",
    "method": ["pearson", "spearman"],
    "range": {
      "lastDays": 90
    }
  }
}
```

For each eligible bench press session, calculate mean intake from the preceding seven local calendar days and pair it with the session's comparable e1RM. Fetch the necessary lookback outside the requested output range. Relative dates must be resolved to absolute boundaries in the result. Return the resolved exercise, actual windows, method and versioned definitions. Do not quietly substitute an alternative exercise, partial window or incompatible estimator.

Results should contain the coefficient, paired sample count, eligible observation count, missing/excluded counts, date range, actual coverage, units, metric versions, applied filters, lag/window semantics, source freshness and warnings. Provide bounded paired observations on request for scatterplots and independent verification. An undefined coefficient (constant input, insufficient observations or no compatible pairs) is null with a reason, not zero.

## Statistics and automatic insight discovery

Separate targeted calculations from exploratory search.

- **Targeted:** Pearson for linear association; Spearman for monotonic association using tie-aware ranks. Support rolling windows and explicit positive/negative lags with documented direction. Later add regression, detrending, conditional analysis and control variables when justified.
- **Curated:** Versioned templates for likely useful metric combinations with appropriate grain, window, filter and coverage policy. Recalculate when new or corrected relevant records warrant it.
- **Exploratory:** Enumerate compatible metric pairs and bounded permitted transformations, optionally by category or exercise. Rank candidates using effect size, sample count, coverage, uncertainty and stability, not absolute correlation alone. Do not equate compatible with scientifically meaningful.

Candidate templates:

| Input | Outcome | Alignment |
| --- | --- | --- |
| Energy intake | Weight change/trend | Previous 7–14 days |
| Carbohydrate intake | Comparable workout performance | Previous day / 24 hours only if timed coverage supports it |
| Training volume | Strength development | Previous 28 days |
| Evening digital activity | Journal energy | Next day |
| Gym utilization | Workout duration | Overlapping session interval |
| Place visits | Digital active time | Interval overlap, descriptive breakdown rather than correlation if categorical |
| Journal energy / workout rating | Objective training performance | Explicit workout reference or justified same-day grain |
| Time at school | Energy intake | Same day |
| Steps | Weight change | Multi-week window |
| Training frequency | Goal progress | Monthly period |

Automatic discovery requires a documented minimum sample/coverage policy appropriate to the analysis (initial exploratory daily default could be 30 paired observations; lower counts are descriptive only). Report uncertainty and account for time trends, autocorrelation, overlapping windows, changing tracking behavior, missing-not-at-random data and multiple comparisons. Use an appropriate false discovery rate procedure over a declared tested family only when inferential assumptions are supported; otherwise label results exploratory and avoid misleading p-values. Consider temporal holdout or block-based resampling before surfacing claims as stable. High coefficients from few observations are not reliable insights.

Do not infer causation, diagnose health, assign productivity scores or treat a discovered association as a recommendation. Suppress mathematically tautological pairs (e.g. a metric versus its own deterministic transformation) by default and identify structurally coupled metrics. Prefer meaningful effect size and replication over a leaderboard of large coefficients.

### Precomputation and cost policy

For M eligible metrics there are M × (M − 1) / 2 unordered pairs. At 50 metrics this is 1,225 pairs; at 200 it is 19,900. Thirty tested time-alignment variants at 200 metrics could yield 597,000 candidate calculations before additional dimensions or filters. This is a combinatorial upper-bound illustration, not a workload estimate.

| Layer | Policy |
| --- | --- |
| Base aggregates / read models | On demand initially; cache or materialize only after benchmarking |
| Curated associations | Recompute affected windows when source records change |
| User-selected queries | On demand with bounds |
| Exploratory scans | Explicit request or bounded periodic job, compatible pairs only |
| Persisted insights | Optional derived results with definition versions, query fingerprint, data watermark and calculation time |
| Corrections / deletion | Invalidate dependent results, including rolling/lag lookbacks and reconstructed intervals |

Do not assume incremental updates to a correlation are valid when a correction, rolling window, lag, rank ordering or metric definition changes. Start with correct bounded recomputation. Use existing record-change mechanisms where suitable; add explicit dependency tracking and scheduled reconciliation only as needed. Avoid running broad scans synchronously in the Notion request path. No speculative scheduler, cache table or materialized view before representative benchmarks.

## Authorization, privacy and operational limits

- Require all scopes and module grants needed for every selected metric, dimension, filter, join and source reference. The shared multi-scope runner accepts any matching scope; analytics must explicitly enforce all required scopes in its own plan/execution path. Do not expose unauthorized catalog entries or infer their presence via discovery.
- Enforce account ownership in every SQL query and domain read, plus the existing studio authorization for occupancy. Respect Places, Digital Activity and Journal summary/raw-data boundaries. Never expose raw GPS, private notes or device events via a generic query.
- Treat derived insight access like source access. Recheck permissions before serving cached results or stored insights, and invalidate/purge on source deletion, revoked permissions or account deletion. Avoid private payloads in logs.
- Apply explicit limits to dates, selected metrics, groups, lag/window length, pair counts, output rows, runtime and concurrency. Respect the existing Notion response cap (80,000 UTF-16 code units / 280,000 UTF-8 bytes) with compact results and optional pagination. Reuse the current receipt and request ID semantics.
- Return explicit missingness, coverage, timezone, provenance and freshness. A recorded zero is not equivalent to absent data. Keep estimated and observed data distinguishable; do not silently combine forecasts with actual observations.

## Implementation phases

### 12A — Reuse existing daily analytics

- [ ] Extract the nine existing metrics into a shared typed registry and read-provider contract.
- [ ] Preserve existing `get_timeseries` and `compare_periods` output and coverage behavior through regression fixtures.
- [ ] Implement permission-filtered discovery and bounded daily `correlate_metrics` for the existing metrics.
- [ ] Add PostgreSQL and pure-statistics fixtures for alignment, missing data, constants and known coefficients.
- [ ] Register through the shared MCP toolset; verify native and Notion parity.

### 12B — Generic query planner

- [ ] Implement validated metric/dimension expressions, filtering, grouping, supported aggregations and bounded `query_metrics`.
- [ ] Add explicit grain compatibility and join strategies; maintain reproducible metric explanations and result metadata.
- [ ] Add rolling/relative windows, lags and tests for timezones, DST and lookback boundaries.

### 12C — Cross-domain coverage

- [ ] Add comparable exercise-level training metrics and dynamic numeric body/Journal metrics.
- [ ] Integrate Places and Digital Activity using existing reconstruction, overlap and coverage semantics.
- [ ] Add authorized occupancy and goal metrics where meaningful.
- [ ] Verify the three reference pilots: prior-seven-day nutrition versus comparable training, active digital time by place/day, and subjective workout performance versus objective performance.
- [ ] Test explicit references, overlapping intervals, multiple devices, missing coverage, incompatible units and source corrections.

### 12D — Insight discovery

- [x] Add curated compatibility templates and a bounded exploratory planner.
- [x] Implement sample/coverage requirements, temporal stability, trend sensitivity and interpretable descriptive ranking. No inferential p-values or significance claims.
- [ ] Benchmark representative synthetic accounts; establish scan limits and only then decide on cached/materialized aggregates or persisted insights.
- [ ] If persistence or background jobs are introduced, document dependency invalidation, permission changes, account deletion and recovery behavior.

### 12E — Analytics Explorer

- [x] Expose the same validated service through an authenticated web API, not a separate query engine.
- [x] Provide metric discovery, filter controls, time series, scatterplots, correlation matrix, sample details and browser-local saved query definitions.
- [x] Prefer a compact responsive matrix/detail layout on mobile; no unsupported causal labels or productivity scoring.
- [x] Show excluded data, coverage, grain, freshness and metric versions alongside results. Reuse current workspace date controls and UI components.

### Indicative engineering effort

Planning estimates only; not measured implementation or deployment times. Reassess after the first fixtures and benchmarks.

| Work package | Estimated effort |
| --- | ---: |
| Correlation MVP on existing metrics | 3–5 h |
| Registry and discovery | 4–8 h |
| Generic query planner | 6–12 h |
| Cross-domain joins and coverage | 8–16 h |
| Insight discovery | 5–10 h |
| Explorer UI | 6–12 h |
| Additional integration and regression tests | 6–12 h |

Initial registry/correlation MVP: approximately 7–13 engineering hours. Broader first version: approximately 38–75 hours, excluding external operational blockers, new source integrations and production release validation. These are rough scope estimates, not delivery commitments.

## Acceptance criteria

- [ ] Existing analytics tools pass their prior fixtures without contractual regression.
- [ ] Reference queries match independently computed expected fixtures; correlations handle ties, constant series, insufficient samples, missing observations and known positive/negative coefficients.
- [ ] Grain, units, timezones, coverage, provenance, sample counts, transformations and definition versions are explicit and reproducible.
- [ ] Invalid joins, incompatible units, unsafe/unbounded requests and unauthorized datasets are rejected. Multi-reference Journal and interval overlap cannot multiply observations.
- [ ] Permission-filtered discovery and execution work consistently in native MCP and Notion; cross-account access and cached-result scope bypasses are tested.
- [ ] Source corrections, deletions and coverage changes update derived results without duplicate canonical writes.
- [ ] Exploratory results disclose the tested search family, uncertainty and limits; no causal claims or misleading significance.
- [ ] Record representative performance benchmarks, query budgets and limits before expanding metrics or adding infrastructure.
- [ ] Document final API/MCP schemas, example commands, metric definitions, operational behavior and remaining limitations.

## Out of scope

Arbitrary SQL or user-defined executable expressions; speculative warehouse/cube technology; a second authoritative event store; causal or productivity scoring; duplicating canonical writes; automatic recommendations based solely on correlation. Unified Timeline is a separate feature that may share read models and temporal semantics.

## Verification and handoff

Follow the [repository test and release guide](../development.md). Use disposable PostgreSQL databases, synthetic fixtures and mocked integrations. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Expand only from measured use cases and update this roadmap before additional scope.

## Checkpoint

> Historical implementation evidence; see the dated release checkpoint below.

- Status: 12A–12C merged in fc3bf5a; 12D–12E candidate pending CI
- Source baseline: `64eaf03` (2026-12-11)
- Implementation: shared daily providers, permission-filtered catalog, bounded query/correlation tools, initial session/day/window alignment and cross-domain providers.
- Verification evidence: statistical and PostgreSQL parity fixtures added; first implementation commit passed full PR CI (run 48790006790). Final 12A–12C PR CI passed (run 48790879072); production validation and broader benchmarks remain pending.
- Decisions / remaining work: PostgreSQL-first; no new migrations. Initial contracts use day/week/month/session grains, typed filters, complete relative windows, bounded output and explicit timezones. Advanced grouping, broader nutrition/goal/occupancy metrics, broader workload benchmarking and production verification remain open; the three reference fixtures passed CI before 12A–12C merged.

### 12D–12E implementation checkpoint

- Shared query service, bounded `discover_insights` (maximum 12 daily metrics, 66 pairs, four curated templates, 30–90 elapsed days), authenticated browser API and responsive Explorer under More → Analytics.
- No background jobs or cached results: all scans re-read currently authorized sources. Account-keyed saved browser query definitions only; no server synchronization. No new migrations. Synthetic benchmark fixture records elapsed time; broader representative workload and production measurements remain open. No causal or statistical significance claims. Final CI and browser layout checks pending.


## Release checkpoint (2026-12-14)

Full validation [49280737930](https://github.com/api0404/dacho-me/actions/runs/49280737930) and deployment [49281878781](https://github.com/api0404/dacho-me/actions/runs/49281878781) passed for `185ab98`. This supersedes earlier release-blocked status for the overall release, not individual unverified acceptance items. See [current status](../current-status.md). No independent live account/device checks were performed in this documentation review.
