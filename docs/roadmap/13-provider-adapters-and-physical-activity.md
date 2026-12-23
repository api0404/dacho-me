# 13 — Provider adapters and physical activity

**Status:** Shared runtime, physical activity, Skiline and experimental RENPHO implemented at audited source 822120d; live provider and device acceptance remains open  
**Decision date:** 2026-12-14; checkpoint reviewed 2026-12-17  
**Reviewed source:** [822120d](https://github.com/api0404/dacho-me/commit/822120ddc169e0b625471576fad02d54af2ca1f7); [audit evidence](../audits/technical-debt-2026-12-17/verification.md). The initial design and source audit below remain historical context.  
**Priority:** P1 — acquisition and provider boundaries; preserve existing release gates.  
**Related:** [Architecture](../architecture-and-integrations.md), [Timeline](11-unified-timeline.md), [Semantic analytics](12-semantic-analytics.md), [Boostcamp runbook](../../infra/boostcamp-runbook.md), [Places](../places.md), [repository guide](../../AGENTS.md).

## 1. Objective and scope

Make external providers replaceable without moving business logic or authoritative data into the integrations layer. Support physical activities that can be recorded without a wearable or continuous GPS: manual bouldering, table tennis, volleyball, skiing and existing strength training. Use Skiline as the second personal pull provider and MySports as the existing shared pull provider to validate the abstraction.

Keep PostgreSQL authoritative, account-scoped and domain-owned. The adapter layer retrieves and normalizes data; domain services validate, reconcile and persist it. The application consumes domain contracts rather than provider payloads. Keep existing APIs, deep links, records, IDs, grants, OAuth behavior and data intact through migration. No production changes are authorized by this document.

Non-goals: microservices, dynamic plugin loading, arbitrary executable adapters, a universal event table or EAV replacement for domain schemas, rewriting exercise analytics, building a background GPS recorder, automatic calorie-target adjustment, or forcing push integrations through a pull scheduler.

## 2. Source audit

| Finding | Evidence | Required change |
| --- | --- | --- |
| Activity workspace is identified as Boostcamp | [page.ts](../../client/src/shared/page.ts), client/src/features/boostcamp/ | Provider-neutral workspace, preserve /training URLs and navigation state |
| Module availability equals provider grant | [modules.ts](../../server/src/domains/identity/modules.ts), [training routes](../../server/src/domains/training/routes.ts), [OAuth](../../server/src/domains/integrations/oauth.ts) | Separate domain grants from connection state; migrate existing grants without widening access |
| Training imports a provider-owned Workout type | [ingest.ts](../../server/src/domains/training/ingest.ts), [provider adapter](../../server/src/integrations/providers/boostcamp.ts) | Move normalized workout contract into training; provider maps into it |
| Sync control lives in provider HTTP routes | [Boostcamp routes](../../server/src/domains/boostcamp/routes.ts), [0012 migration](../../server/migrations/0012-boostcamp.sql), [server bootstrap](../../server/server.ts) | Extract reusable connection/run/lease orchestration; HTTP and MCP call services |
| Training session identity lacks explicit provider/account namespace | [0011 migration](../../server/migrations/0011-training.sql), [ingest.ts](../../server/src/domains/training/ingest.ts) | External mappings with explicit namespace; preserve canonical historical IDs and existing reconciliation |
| Workout plan storage is Boostcamp-specific | [program versions](../../server/migrations/0030-boostcamp-program-versions.sql), [program service](../../server/src/domains/training/boostcamp-program.ts) | Keep existing plan/version behavior; provider-neutral import contract only where justified |
| Credential encryption already exists | [credential-seal.ts](../../server/src/shared/credential-seal.ts) | Reuse existing sealing; version future contexts without making legacy ciphertext unreadable |
| MySports retrieval, auth and scheduling live in Occupancy routes | [routes](../../server/src/domains/occupancy/routes.ts), [MySports](../../server/src/domains/occupancy/mysports.ts), [storage](../../server/src/domains/occupancy/storage.ts), [0005 migration](../../server/migrations/0005-places-and-occupancy.sql) | Extract provider boundary; retain shared connection and studio-specific polling/model semantics |
| Account deletion checks Boostcamp leases explicitly | [account-deletion.ts](../../server/src/domains/identity/account-deletion.ts) | Check all personal provider work, prevent new claims during deletion, preserve global data |
| Existing activity domain is daily movement, not generic sport sessions | [activity store](../../server/src/domains/activity/store.ts), [tracker MCP](../../server/src/domains/integrations/tracker-tools.ts) | Add physical-activity domain without conflating daily steps or digital activity |
| Analytics has training-specific grains and metric IDs | [catalog](../../server/src/domains/analytics/catalog.ts), [daily](../../server/src/domains/analytics/daily.ts) | Add physical activity metrics and grain; preserve existing training metrics/scopes |

The audit is source-based, not a production database or deployment audit. The Skiline research report and client were supplied by the owner; `docs/research/skiline/README.md` and `skiline.py` were not available at the checked main paths. Recheck HEAD and locate/import that research before implementing; do not assume it has shipped. The supplied private export is not a repository fixture.

## 3. Architectural decisions

### 3.1 Boundaries and naming

Proposed layout (adjust paths to existing conventions, not a mandate to move every file):

```text
server/src/
  integrations/
    runtime/       registry, connection store, scheduler, claims, runs, provider transport
    providers/
      boostcamp/   authentication, upstream retrieval, normalized training payload
      skiline/     authentication, upstream retrieval, normalized ski payload
      mysports/    authentication, upstream retrieval, normalized occupancy payload
  domains/
    physical-activity/  sports, sessions, sources, reconciliation, metrics
    training/           exercises, sets, programs, workout ingestion
    activity/           existing movement/step data
    occupancy/          observations, predictions, headcounts, studio access
    places/             location evidence and visit suggestions
    integrations/       existing MCP/OAuth transport and scope registration
```

Dependency direction: provider -> domain input contract; runtime -> adapter interface and domain service invocation; domain must not import provider transport. No circular imports. A provider may contribute to several domains; domain availability does not imply a provider connection. Keep the existing MCP integration domain distinct from data acquisition runtime.

### 3.2 Static registry and capability contracts

Start with a typed static registry. Capability examples: training.sessions, training.programs, physical_activity.sessions, skiing.profiles, occupancy.observations, occupancy.forecasts. Movement, Places and Digital Activity are future push adapters, not forced into this work.

Illustrative TypeScript contract (names are proposed):

```typescript
interface PullAdapter<TConfig, TPayload> {
  readonly id: string;
  readonly capabilities: readonly ProviderCapability[];
  pull(context: PullContext<TConfig>): Promise<PullOutcome<TPayload>>;
}
```

Use provider-specific validated configuration, auth and typed results. Common outcome classifications: success, partial, auth_required, rate_limited, transient_failure, invalid_response, account_mismatch. Define typed retry hints and sanitized diagnostics. Auth is capability-specific: Boostcamp refresh flow, Skiline email-code/token import, MySports cookie session. Never force password storage or automatic token renewal where upstream does not support it.

The common runtime owns claim/fencing, timeouts, bounded concurrency, lifecycle, request receipts, retry scheduling and status. Provider owns retrieval, credentials protocol, payload decoding. Domain owns transactional ingestion and record-change notifications. Keep provider-specific cursors, counters and diagnostics extensible via validated configuration/state; do not encode skiing or workout fields in the core run contract.

## 4. Shared persistence and security

Proposed tables under an integrations schema (verify existing schemas and migrations first):

| Table | Responsibility |
| --- | --- |
| integrations.connections | Stable ID, provider key, explicit owner scope (personal or system), nullable user only for system, external account binding, state, validated config, scheduling fields |
| integrations.credentials | Sealed secrets per connection/credential purpose, versioned encryption context, never returned by status endpoints |
| integrations.sync_runs | Connection, run ID, trigger, request ID, started/finished timestamps, outcome, sanitized diagnostics, counts |
| integrations.external_mappings | Connection + external account/namespace + entity kind + external ID -> domain canonical ID; revisions/fingerprint where useful |

Enforce personal owner through authenticated principal and composite FK or equivalent database constraints. Require admin for system credentials; preserve existing studio-sharing ACLs. Explicit uniqueness for personal and system scopes, accounting for NULL semantics. Include account binding on reconnect; do not silently merge a different upstream account. Use strings for opaque provider IDs. Idempotency receipts scoped to connection and operation, reject same request key with different intent.

Claims must be database-atomic with row locks/leases, unique active run and a fencing token/generation checked before credential rotation, domain writes and finalization. A late worker must not overwrite newer state. Do not keep a transaction open while performing network IO. Persist ingestion plus success status atomically in the same transaction where feasible; verify existing nested transaction/savepoint behavior before extracting. Separate retryable upstream failures from permanent authorization problems; respect Retry-After (seconds/date), bounded jittered backoff and provider-specific minimum intervals. Stop scheduling disconnected/revoked accounts. Recover abandoned runs after restart; shutdown drains or safely releases work. Avoid endless retries for auth_required.

Reuse the existing subprocess boundary with typed JSON via stdin/stdout, bounded response size, runtime limit, restricted environment and sanitized errors. No secrets in command arguments, browser storage, logs, query traces, fixtures or public responses. Existing sealed Boostcamp and MySports credentials must remain readable after migration. Keep upstream access read-only except normal authentication. Account removal must fence jobs before deleting all personal records/secrets; never delete globally shared occupancy records as a side effect.

## 5. Physical activity domain

Do not replace training.sessions or its foreign keys. Introduce canonical sport sessions and typed detail links. Existing strength workouts retain IDs and remain authoritative for training facts. One stable 1:1 projection/link for each existing training session; update on ingestion, not independent user-editable copies of workout metrics. Use a single logical activity in unified reads; never add the projection again to training totals. Preserve workout media, Journal references, goals, plans, aliases and version associations.

Proposed model (schema names provisional):

| Entity | Minimum fields / meaning |
| --- | --- |
| physical_activity.types | Stable sport key, label, archived flag, optional per-sport metric definitions; account custom types |
| physical_activity.sessions | Account, ID, sport, local date, optional started_at/completed_at, time zone, duration and duration kind, optional title/location/notes |
| physical_activity.sources | Account/session, provider or manual origin, upstream reference, field provenance and reconciliation state |
| physical_activity.training_links | Account/session to existing training session; unique both directions |
| physical_activity.metric_definitions / values | Optional typed numeric/enum values, unit, definition/version, origin, observed/estimated/manual status |
| physical_activity.segments | Optional ordered sport intervals, start/end, kind and evidence; add only when required |

Store UTC instants when known and IANA zone/local date separately. Allow date-only and duration-only imports; never invent midnight start times. Distinguish elapsed, moving, paused and provider-reported durations. Keep unknown separate from zero. Do not sum overlapping durations; calculate interval unions only when known, otherwise expose incomplete coverage. Corrections to imported metadata are local overrides with provenance; later sync cannot overwrite manual RPE or notes. Support explicit merge/split/review, not irreversible heuristics.

Manual MVP: sport and date/interval, optional duration, location, notes and session RPE (0–10). RPE load = selected consistently defined session minutes × RPE, in arbitrary units, optional and labeled subjective. Not equivalent across sports; no estimated calorie burn applied automatically. Optional bouldering grade/count, skiing vertical/distance, table tennis matches only when useful. No phone interaction required during sport: manual retrospective logging, optional start/stop shortcut storing timestamps, and a Places-derived suggestion with adjustable interval. Venue dwell is evidence, not proof of exercise; require confirmation and reconcile imported activities.

## 6. Skiline adapter

### Evidence and remaining verification

Owner-supplied research dated 2026-12-14 reports successful email-code login, token reuse across processes, 18 seasons, 32 ski-day records, 32 graphs and six passes. The supplied export demonstrates actual time labels, ordered x/y graph coordinates, section IDs, repeated local dates and provider day IDs. Long-term JWT lifetime/renewal, late-correction identity stability, individual ride IDs and upstream quota are not verified. Native API not required. Do not treat provider-estimated piste distance or modeled graphs as measured GPS.

The widget base reported by the research is https://skiline-myskiline-widget.destos01.prod.alturos.com/api/ with config=skiline. Reads: getUser, getTickets, getData (season), getTicketGraph (account-returned skiingDayId); public getConfig/getResorts. Auth uses requestLogin and login. The widget passes the authToken in a query parameter: suppress full request targets, query strings and upstream error bodies from tracing. Do not expose tokens to the browser or store them in raw snapshots. Validate the token's expiry locally as a hint and rely on upstream verification. Reconnect interactively when needed.

### Import and storage

Provide two entry points into one validator/normalizer/ingestion path: private JSON export upload and authenticated account pull. Verify external account binding on both. Use dry-run preview for historical upload with counts, conflicts, missing/invalid data and expected changes; never commit personal exports or pass identifiers to test fixtures. Bound size and shape, handle mixed integer/string IDs, preserve leading zeros, original timestamps, resort timezone and local dates. Do not trust aggregates or counts from the file without validation. Support partial snapshots explicitly.

Provider-owned schema or equivalent typed extension: ski passes, resort metadata, original ski-day records keyed by owner/provider account/day ID, versioned/raw allowlisted graphs (ordered points + axes + detail), and links to canonical sessions. Preserve originals and graph revisions; no credential/profile leakage. A graph may have more named points than reported rides; provider summary is authoritative for reported totals, not graph count. Preserve section ID as a scoped reference, not a unique ride identifier. Atomic graph replacement or version swap; retain last successful graph if enrichment fails. Avoid fake ride IDs.

Graph decoding candidate from the supplied data: x ticks × 10 seconds since local midnight (six ticks/minute); y inversion: maxY - y/1000 × (maxY-minY). Validate against clock labels, original widget source and representative fixtures, not the inconsistent prose in the research report. Handle duplicate x, absent sectionId, nonmonotonic values, missing bounds and time zone/rounding issues without fabricating precision. Store raw values alongside derived values and decoder version. Derived start/end are graph-model estimates, not direct GPS. Treat intervals without a new lift as possible pauses, not measured breaks; no speed or track reconstruction as fact.

### Reconciliation

Upsert provider records by (owner, provider account ID, skiingDayId). Preserve raw records for the same date/resort, including multiple passes and differing IDs. Separately group potential duplicates by local date, resort, graph fingerprint/overlap and summary; identical profiles can link to one canonical session with documented evidence. Near matches and overlapping sessions need review, not destructive merge. Distinct resorts on the same calendar day remain separate sessions unless justified. Define ski day count as distinct local dates; report resort-session count and provider-record count separately. Do not double count distances/vertical/elapsed time from duplicates. Do not assume a missing record in a failed or partial fetch is deleted.

### Sync policy

Initially manual JSON import and manual account sync; backfill all available seasons sequentially with resumable progress, no unbounded parallel requests. Daily current-season polling is opt-in only after token lifetime/renewal and late ID behavior are verified. Reconcile rolling recent 30 days including prior season near October rollover, re-enrich new/changed/recent graphs; explicit season rescan. Honor provider rate limits, one active run per connection, bounded graph batches, and keep prior good data on errors. Review terms and provider permission before broader or commercial use. Validate export parity with official CSV when available.

## 7. Boostcamp migration

1. Extract normalized workout/plan input contract from worker into training. Keep existing schema validation, set reconciliation and legacy aliases.
2. Extract worker transport and lifecycle behind shared runtime; preserve 20-minute minimum interval, existing cooldown, historical cutoff, run status, manual/scheduled trigger behavior and program discovery cadence.
3. Add provider mappings for existing workout IDs/anchors with an explicit legacy Boostcamp namespace. Preserve existing canonical IDs, sets and media/journal links. Do not infer identity from display name or timestamps alone.
4. Backfill connections/runs/receipts and provider-specific state including latest workout, diagnostics and program audit. Preserve ciphertext and original scope. Preflight row counts, uniqueness, conflicts and active leases; skip/abort cutover if a job is active.
5. Switch one authoritative scheduler/writer per connection. Compatibility reads/writes must not allow old and new schedulers to race. Use additive migration and documented rollback with existing tables retained; synchronize the necessary state before reverting to previous binaries. Never silently lose token rotations or run receipts on rollback.
6. Keep /api/boostcamp/*, training tools, record refresh events, program version semantics and existing workout UI behavior. Remove legacy tables/code only after production parity and rollback window, in separate follow-up.

## 8. MySports / occupancy migration

Extract MySports session/auth, directory and utilization retrieval/normalization into a provider adapter. Keep global system connection admin-managed, existing studio IDs, tenant/external IDs, poll slots, claimStudio locking, per-studio retry state, current observations, provider forecast cadence, historical model forecasts and manual headcounts. Occupancy owns capacity/display units, local time buckets, access and model calibration/evaluation. Provider data is input, not a model implementation.

Do not force studio-level sampling into personal single-account run semantics. If shared scheduler cannot express per-studio work safely, retain current scheduler behind a narrow adapter boundary for this package; extend runtime only with tested need. Preserve global rate-limit coordination and shared ACL. Existing history, experimental forecasts and API/MCP results must be identical for identical inputs.

## 9. Authorization, UI, MCP and analytics

Introduce domain grant independent of connected provider (proposed physical_activity or activity-domain grant; avoid collision with existing daily activity). Existing boostcamp grant users receive equivalent domain access through additive migration; inspect module grants, admin defaults, invitation payloads, scope checks, account responses, frontend navigation, feature visibility, tests, exports and account deletion. Existing OAuth scope strings keep original meaning; activity:read currently reads steps, not all new sports. Do not silently broaden existing external grants to newly private sport data. Add explicit physical-activity read/write and provider-management scopes with consent where necessary; domain grant + OAuth scope + ownership all required. Separate provider credential management from generic session writes. Check Notion command bridge allowlists and authorization using same services.

Preserve /training and /training/settings paths and deep links. Activity overview lists sports, sessions, movement and existing workout UI; strength-specific exercises/programs remain accessible. Manual Add Activity and session detail work without connected provider. Integration management lives centrally under existing Settings/Integrations with connected, disconnected, needs reconnect, running, partial, failed states. Provider status exposes last successful sync, freshness, counts and review issues; no secret values. Use shared UI components, locale formatting and record invalidation. Do not change unrelated CSS or redesign all modules.

MCP candidate tools: list_activity_types, list_activity_sessions, get_activity_session, create/update/delete_activity_session, list_activity_suggestions, confirm_activity_suggestion, list_provider_connections, start_provider_sync, get_provider_sync_run (names subject to collision check). Scope connection management separately; no token or login code in MCP output. Preserve existing Boostcamp tools as compatibility wrappers. All writes idempotent where appropriate and validated through domain services.

Expose canonical sessions in Unified Timeline exactly once, with source, time uncertainty and detail link. Extend Semantic Analytics with physical_activity.sessions, elapsed_minutes, duration coverage, sport dimension, optional sRPE load; skiing.vertical_meters and skiing.estimated_distance with distinct units/provenance, season and resort dimensions if useful. Keep existing training.* metrics unchanged. Use only reconciled canonical values, exclude unresolved duplicate totals or mark partial. Journal supports references to canonical activity and existing workout IDs, without invalidating old entries. No inferred calorie target changes or causal claims from correlations.

## 10. Ordered implementation packages

| ID | Scope | Gate / acceptance |
| --- | --- | --- |
| 13A | Domain boundary and authorization design | Provider-neutral training types; audit all boostcamp grants; additive grant plan and regression tests; preserve routes and existing OAuth semantics |
| 13B | Runtime + registry | Typed adapters, personal/system scope, sealed credentials, leases, fencing, retries, run history; synthetic adapter tests including crash/restart |
| 13C | Boostcamp migration | Idempotent backfill and rollback rehearsal; exact session/set/plan/media/journal parity; no duplicate jobs; unchanged API/MCP behavior |
| 13D | Generic physical activity | Manual session CRUD, sport types, nullable/qualified time, strength projection/link; authorization, dedup and MCP tests |
| 13E | Skiline JSON import and manual API sync | Shared ingestion, preview, account binding, all graph points, stable reimport, duplicate review; use sanitized fixtures and separately authorized live test |
| 13F | MySports adapter | Preserve shared permissions, observation and forecast behavior; compare fixture output before/after; keep studio-specific scheduling unless safe to generalize |
| 13G | Workspace, context and analytics | Sport detail, Places suggestions, shortcut, integrations settings, Timeline and Semantic Analytics; mobile/desktop browser tests and MCP parity |

13A–13C can be split into smaller commits; avoid big-bang migration. 13D may proceed independently of 13C once the domain and identity contracts are stable. 13E JSON import can precede unattended account sync. Do not block useful manual acquisition on unknown Skiline renewal. 13F is not a prerequisite for Skiline. Prioritize a verified manual + Skiline acquisition path before the ski holiday; no date commitment.

## 11. Verification and release

- Repository guide and existing regression suites are mandatory: npm run check, npm run build, npm test, relevant PostgreSQL tests and client Playwright scripts. Use disposable databases and synthetic/sanitized fixtures only. Verify current test commands in docs/development.md.
- Test migrations on representative old data, replay idempotently; compare counts, stable IDs, media/Journals/plans, grants, credentials and run histories. Rehearse rollback and restore; migrations remain compatible with previous release until explicit retirement.
- Test account isolation, system vs personal access, disconnected/revoked provider, existing consent scopes, new scope consent, account deletion in flight, reconnect to wrong upstream account, secret redaction, invalid JSON and bounded worker timeout.
- Test two concurrent claimers, expired lease, stale results and credential rotation, duplicate request IDs, rate limit, partial/failed fetch, reconnect, shutdown and job recovery. No duplicate writes or cross-connection effects.
- Skiline fixtures include empty seasons, repeated IDs/date/resort, mixed ID types, graph points with equal x, absent section IDs, named-point/ride-count mismatch, late updates and graph failures. Confirm direct HTTPS using authorized test account independently; no production secret fixtures. Verify chart conversion and reported totals against live UI/CSV.
- Verify occupancy data/forecast/model parity, historical headcounts, access, capacity conversions and per-studio cadence.
- Browser checks: existing training routes, old account grants, provider-independent empty state, manual logging, import preview, ski detail with uncertainty labels, provider status and mobile/desktop layout.
- Record exact source commit, CI runs, migration checks, backup/recovery evidence and production smoke separately. Do not deploy merely because this document exists; follow release process and existing P0 gates.

## 12. Open decisions and checkpoint

- Final schema/module naming and whether to retain a compatibility grant alias.
- Exact connection multiplicity and external-account uniqueness policy; choose smallest safe initial implementation.
- Skiline session lifetime, supported renewal, late correction ID stability, resort/section scope, graph decoder validation and commercial permission.
- Canonical session projection update strategy and field-level provenance representation; choose before migration.
- MySports runtime migration feasibility without changing per-studio behavior.
- Review actual HEAD, existing migrations beyond the audited files, current deployed version and test fixtures before changes.

**Checkpoint (2026-12-14):** Audit and plan documented. No implementation, schema migration, production access, sync enablement or deployment performed. Owner-provided Skiline report is evidence for feasibility, not independent production verification. Update this checkpoint and roadmap after each implementation slice with commit, tests, outcomes, remaining gaps and release status.


## Implementation checkpoint — PR #27 (2026-12-14)

Implemented in an additive candidate: 0035 schemas, typed registry and generic personal pull runtime with sealed credentials, leases, fenced ingestion and run history; shared bounded worker transport and training-owned workout contract; MySports transport extraction with legacy re-export; Skiline direct email-code/token connection, bounded manual season fetch, historical JSON preview/import and exact-profile grouping; generic manual sports records and a read-only strength training projection; Sports tab; explicit opt-in physical-activity read/write scopes for native MCP and Notion; account export without credentials; synthetic parser and PostgreSQL fixtures.

The compatibility Activity grant is still named boostcamp; an actual Boostcamp account connection is not required. Boostcamp and MySports retain existing tables and cadence; transport adapters live under integrations/providers, Boostcamp lifecycle is separated from routes, and both schedulers use the same polling lifecycle helper. No automatic Skiline scheduling until renewal and late corrections are verified. No production data was committed. Season pull currently enriches up to 24 graphs per run; use the full JSON export for historical graph coverage. Unresolved duplicates are not automatically merged and same-resort/date overlap is flagged in Sports. The private export was examined locally: 32/32 profiles agree with the candidate clock scaling; two exact duplicates yield 30 conservative resort sessions, with a third overlapping group unresolved. No private file was added to Git. This is format verification, not a live import test. No analytics/timeline/Places suggestion rollout yet; manual edits, explicit conflict review, independent module grants and migration of legacy scheduler tables remain follow-up scope. CI and live account testing must be verified before production promotion. The initial CI identified a missing client notes type, corrected in the follow-up commit.


## Revised implementation checkpoint (PR #27)

The first candidate has been superseded by a workflow-first Activity workspace. Primary navigation: Overview / Sessions / Training / Movement. Existing training deep links and workout IDs remain valid. Session filters and add/edit use AppSheet; ski profiles have stable detail links; Skiline connection and JSON import are Settings workflows. Home training widget links to the shared activity editor. The weekly overview requests a sport summary separately from steps and training, excluding flagged duplicate durations.

Migration 0035 (not deployed) now transfers Boostcamp and MySports connections and historical Boostcamp runs into integrations.connections and integrations.sync_runs. Personal and system scope are explicit; existing sealed secrets keep their original encryption purposes. The migration locks old tables, refuses active Boostcamp leases, checks parity, rebinds occupancy studios and drops retired provider connection tables. All three providers share persistent run claims, fencing primitives and finalization; MySports retains studio-level cadence and domain forecasting. Do not deploy unless the writer-stop and rollback procedure has been rehearsed. A previous executable release expects the old tables, so binary-only rollback after this schema cutover is not sufficient. Restore the pre-migration checkpoint before resuming the old executable; do not overwrite new user data without a reviewed recovery plan.

Skiline partial graph pulls now persist successful summaries and prioritize missing then least recently checked profiles. Manual season sync is still bounded, with no automatic scheduling until renewal and delayed-record semantics are validated. Explicit near-duplicate reconciliation, provider-independent module grant rename, general sport metric definitions, Places suggestions and full semantic analytics integration remain open. The browser test suite and migration must pass at the final branch HEAD; source inspection is not live/device validation. No main merge or deployment performed.


## Provider lifecycle checkpoint (PR #27)

All three acquisition paths now execute through `integrations/runtime/lifecycle.ts`: a typed LifecycleAdapter receives a RunContext, performs upstream work outside SQL transactions and returns a completion or deferred domain commit. The runtime checks the claim before starting, fences intermediate writes and the final domain commit, and finalizes the run centrally. An expired or replaced run cannot update a connection or domain rows through this path. Shared connection management invalidates expired runs before replacing credentials. Confirmed Boostcamp auth failures stop scheduled retries until reconnect.

Boostcamp, MySports and Skiline orchestration live in `integrations/jobs/`, not HTTP routes. Skiline's job module composes its typed pull contract into the same lifecycle via the runtime; HTTP routes no longer call the upstream client or select enrichment work. Provider-specific authentication, cadence, refresh-token rotation and studio polling remain different capabilities. MySports writes observations and forecast enrichment separately to retain partial success; models and records are still owned by Occupancy. Normalized occupancy types and local-time helpers belong to the domain contract. The server starts scheduled providers from one registry; Skiline remains manual pending renewal validation.

Synthetic PostgreSQL coverage exercises claim exclusion, stale writes and finalization, transactional commit rollback, partial success and scope validation. CI, migration/rollback rehearsal and real provider authentication remain release gates. No production changes were made by this checkpoint.


## API-only Skiline history

The JSON preview/upload routes and file-import UI are retired. After connecting or reconnecting, the account-scoped scheduler discovers and imports the verified widget season range (2009 through the current October-based season), including empty seasons. The research did not establish a separate upstream season-list API, so this is a bounded discovery sweep, not an inferred provider list. Each unit claims the shared provider lease and stores summaries, profiles and durable season progress together. Missing profiles resume in subsequent batches, and failed seasons are deferred rather than blocking undiscovered seasons. Existing connected accounts also enter discovery. Once initial coverage is complete, the current season is revisited every six hours, including rollover to a new season. A manual history refresh queues a new full sweep; auth failures stop until reconnect. No automatic token renewal is assumed. The API-only flow uses existing tables and provider_state, with no new migration. The old JSON upload is not a fallback. CI and real authenticated provider acceptance are separate release checks.


### 2026-12-17 hardening follow-up

A11: separate worker launch, timeout, output-limit, nonzero-exit, JSON and schema failure classes in operator diagnostics. Do not log worker payloads, stderr, credentials or account identifiers. RENPHO maps malformed/invalid worker responses to its existing invalid-response state; Boostcamp retains its existing public failure contract. Last successful sync already has a connection-status field. Incremental RENPHO reconciliation, representative run budgets and live provider acceptance remain open. The follow-up adds synthetic worker fixtures; CI is separate.

## Native provider cutover
Boostcamp and RENPHO now use direct TypeScript HTTPS adapters. Provider-specific Python transport and dependencies are retired. Existing credentials and normalized import contracts remain in place. Live provider acceptance is separate from synthetic tests. The release receiver must be upgraded before deploying the worker-free bundle.

### RENPHO empty-history and diagnostics follow-up

A complete, empty RENPHO response advances the last successful sync with zero received measurements. Invalid responses keep the earlier summary and carry fixed diagnostic codes for the failing stage. Synthetic adapter, PostgreSQL and browser fixtures cover the new contract. Pull-to-refresh on Weight in the installed mobile app queues the same RENPHO sync as Settings. Live provider and device acceptance remain separate.


## Ski interval corrections (2026-12-23)

Migration 0044 adds interval provenance and backfills canonical ski sessions from ordered, clock-validated graph points in the resort timezone. Graph boundaries are minute-resolution estimates, not actual skiing or moving time. Unknown or invalid graph times remain absent. The Activity editor and scoped annotations command accept a personal local start/end pair, or null to restore the graph estimate; omitting the interval preserves the current value. The provider-reported duration, original graph, and performance metrics are independent. Refresh retains manual boundaries and late exact-profile merges carry an orphaned correction to the surviving session; conflicting manual intervals prevent automatic merging. Timeline marks graph estimates as estimated and user-entered intervals as reported.

Local verification: server and client type checks and production builds passed, 130 server and 63 client model tests passed, and eight physical-activity PostgreSQL integration tests passed on a disposable database (including sync, account isolation, reset and duplicate conflicts). Production deployment and live acceptance are separate.
