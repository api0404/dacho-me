# Boostcamp program synchronization audit

**Status: active account-owned plan import implemented.**

## Repository findings

- The pinned Python client (17aa647c0c7954054b6b98253d3f8ff0dbc18f0f) exposes enrolled programs (POST /api/www/user_programs/list), home programs (POST /api/www/home/programs, timezone_offset) and program details (POST /api/www/programs/get, id).
- The existing duration request (POST /api/data/sync/v3/pull) uses Bearer authentication; the web endpoints use FirebaseIdToken. Reuse the already renewed token in memory.
- Workout ingestion is account-scoped and leased. training.plan_slots is an independent legacy Notion projection read by trainingAnalytics. Current sessionsFrom matching uses the current plan; the date label is not full revision history.
- Boostcamp supports per-week prescriptions, exercise substitutions and custom plans. A catalog program response is not evidence that an enrolled, modified plan has the same prescription. No authenticated payload was available during this code audit.
- Public references: https://newapi.boostcamp.app/api ; https://github.com/Alex-Keyes/boostcamp-api/blob/17aa647c0c7954054b6b98253d3f8ff0dbc18f0f/boostcampapi/boostcampapi.py ; https://www.boostcamp.app/features/program-builder .

## Discovery release

The regular sync captures a bounded shape of program-related tables in its existing sync pull, plus enrolled/home program schemas and up to two details queried using explicit program IDs. It never uses enrollment IDs as program IDs or selects an active program automatically. No provider writes. Schema paths, types, array counts and allowlisted lifecycle states only; no raw payload, IDs, names, exercise notes, credentials or set values are stored. Each request is optional, uses a short timeout without retries, and is skipped if the history fetch consumed the allotted time or the provider rate-limits the probe. Invalid discovery output is discarded separately from the workout payload. Discovery does not replace the last valid plan. First sync, manual syncs and scheduled refresh after 24 hours reuse the existing credentials and worker; the last discovery is retained in the existing account-scoped sync summary. See Activity > Boostcamp > Program sync · API discovery or get_boostcamp_sync result.programAudit. No DB migration.

## Activation gate

1. Deploy and run a manual sync. Inspect the discovery output for actual source tables, stable IDs, pagination/deletion markers, active enrollment, nested weeks/days/exercises/sets, and whether source payloads represent effective user overrides.
2. Verify a known plan change in Boostcamp (e.g. exercise substitution) against the active user prescription, not the public template. Verify pending, completed and restarted programs; repeat a sync with no changes.
3. Build a strict versioned adapter against sanitized real fixtures. Reject incomplete or ambiguous responses, unsupported target types and partial pagination. Keep the last known good plan, with separate program freshness/error state. Do not infer planned sets from completed sets.
4. Persist immutable normalized program versions, with stable provider program/enrollment/day/exercise/set identities, ordering, supersets, targets and explicit unknowns. Hash canonical prescription content (exclude sync timestamps and completion counters), retain observed-at and authoritative effective dates separately. Preserve local metadata by stable exercise ID. Never retroactively invent a version.
5. Build current plan projection from the selected active enrollment; do not overwrite or delete legacy slots until parity has been verified. Distinguish the existing legacy plan from imported data in the UI. Match historic sessions to explicit provider workout/plan identities or version valid at session time, with unknown where not established.
6. Extend Program UI for week selection, changes and source freshness, then MCP and adherence analytics; keep planned and actual data separate. Multi-week targets must not be collapsed into misleading weekly totals.

The public API is undocumented for these account-specific payloads and can change. No second editor or bidirectional sync is planned. The user should only change the training plan in Boostcamp once import is verified.

## Current implementation

The worker decodes the account-owned user_program variations, checks the active program ID against home/programs, requires a complete own-program page, verifies unique workout positions and declared week/day counts, and requires exactly one variation matching the next workout's exercise order and target prescriptions. It imports the full selected variation, projects its current week into the existing Program UI and MCP response, and saves versions in one table. First import is v1.0; a different program ID increments the major version, a changed normalized snapshot increments the minor version. A new enrollment or week alone does not increment the version. Failure preserves the last good version; status exposes a reason. No manual editor. Historical workouts continue to use legacy matching rather than applying a new plan retrospectively. The full-version snapshots are persisted but no historical browsing UI is implemented yet. Only the next workout is independently cross-checked, not all enrollment-specific changes.

## VPS verification of the provider payload

The authenticated sync pull returned a complete account-owned program with 18 weeks, 72 workouts, and 1,422 prescribed sets. Boostcamp uses numeric `intensity` for fixed RPE and a list for `RPE_range`. Rejecting the scalar failed the whole plan even though workout history succeeded. Normalizing the scalar to a single-element list verified the entire payload against the active enrollment's next-workout prescription. The Program projection uses `reps_range` and `RPE_range` for the displayed rep and RIR ranges and presents the current week as a one-based ordinal. The worker also pulls the program when history is empty.

## Historical session association and workout detail

Activity, MCP, and the existing analytics consumers resolve sessions from the same
account-scoped Boostcamp program snapshots. New pulls retain the provider program
and enrollment IDs plus the zero-based workout position when available. Older
rows can resolve through an unambiguous exact program title and the recorded
week/day title. Stable exercise IDs provide a fallback when a position is missing.
Ties do not select a prescription, and recorded sets and their media references
are left intact.

The first imported version of the identified program is an approximate baseline
for earlier workouts. Later workouts use the revision effective at the workout
time. An authoritative provider effective time, when available, takes precedence
over that revision's observation time. The current Boostcamp import supplies
observation time. A date-only record on a change day stays unknown. Association
provenance distinguishes baseline, observed, verified, and unknown, independently
of how the workout itself was recognized.

The Sessions list links to a standalone view at the existing
`/training?session=<id>#sessions` deep link. The view links to Journal and
Recordings, preserves the list filter and scroll on return, and presents one
exercise per native horizontal scroll page. Plan comparisons allow recorded
order changes and explicit alternative-exercise IDs. Missing observations,
ambiguous matches, and estimated strength are distinct. Strength comparisons
use the same recorded exercise variant and load convention. Personal records
require a measurable prior comparable history.

Production baseline cross-check on 2026-12-12 found Week 5 Day 4 at the pinned
v1.0 snapshot's Limbs B position and Week 6 Day 1 at its Torso A position.
