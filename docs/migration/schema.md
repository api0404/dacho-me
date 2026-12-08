# PostgreSQL target model

Status: concrete schema design draft for implementation. No executable migration has been run. Use [inventory](inventory.md) and [field mapping](source-mapping.md) to refine against production metadata. The final DDL and adapter tests, not this prose, are the executable contract.

## 1. Design conventions

- One PostgreSQL database; namespaces identity, core, library, nutrition, body, training, activity, places, occupancy, goals, sync and optional adapter. Separate namespaces organize ownership, not separate services. Future analytics is intentionally absent.
- Prefer the node-postgres pool (`pg`) and explicit SQL migrations/typed repository functions. Confirm driver and Better Auth adapter compatibility with the pinned installed versions in a real PG spike before choosing the final auth layout. Keep auth-required casing/types if necessary; do not hand-roll auth. No full ORM rewrite required.
- Existing IDs are opaque text, even when UUID-like. Keep API IDs stable; generated internal IDs can be UUID or bigint when no old public reference exists. Preserve legacy Notion page IDs as external IDs or canonical text IDs. Every cross-source mapping includes source namespace and owner. Preserve numeric Places event/studio IDs and advance identity sequences after import.
- User-owned tables use user_id referencing the auth user. Parent tables expose UNIQUE(user_id,id) where child relationships need composite ownership checks. Avoid unscoped joins. Shared occupancy studios are a separately authorized exception.
- Ordinary numeric measurements preserve existing precision (double precision for sensor/legacy REAL where appropriate; numeric where exact decimal behavior is necessary). Never cast nullable measurements to zero. Avoid rounding beyond current service rules. Driver bigint/numeric decoding is explicit.
- Use timestamptz for instants; date for local date-only values; time or validated text for local clock preferences. Store source timezone and date precision when required. An absent instant is NULL, not an invented midnight timestamp. Preserve original date/offset text in import provenance when necessary.
- Revisions use opaque compatibility tokens; new revisions are server-generated and atomically compared. Preserve old last-edited tokens for untouched rows or offer a documented stale-read transition. IDs in MCP, browser, file shares and old requests must resolve.
- Store structured data in typed columns; JSONB is acceptable for original source payloads, flexible metadata, approved snapshots and validated historical definitions. Store raw migration snapshots in restricted storage with retention; do not permanently duplicate private source rows without need.
- Set search_path deliberately; qualify application tables. Use foreign keys, unique and check constraints, explicit transaction boundaries and consistent owner/time indexes. Use database constraints or carefully designed transactional guards for cross-table privacy invariants. Consider RLS only as defense in depth after testing pooled identity context.
- File blobs remain in their current protected storage, except existing small public page image BLOBs can map directly to bytea. Do not relocate bytes in the same migration unless required.

## 2. Identity, Library and internal state

For the initial mechanical port, retain existing business column names in their domain namespace unless an explicit mapping says otherwise. Existing SQLite fields are enumerated in the source initializers; no field may be dropped merely because it is not shown in this summary.

| Target | Grain and key | Constraints / notes |
| --- | --- | --- |
| identity.user / account / session / verification / apikey | Better Auth records | Adapter-generated or verified DDL; unique email and session token; preserve hashes, expiry, provider IDs, counters, metadata; exact adapter types |
| identity.invites | id, unique token_hash | Atomic conditional use count, max_uses and expiry/revocation; preserve grant flags; durable reservation if needed to avoid crash leaks |
| identity.user_modules, identity.user_profiles | user_id PK | Preserve all legacy grants including Atlas archive access behavior; case-insensitive nonnull slug index |
| identity.public_pages | id; owner, slug | Case-insensitive unique slug incl. special root empty slug; explicit stable ordering replacing rowid; preserve JSON link/feature arrays and SEO |
| identity.public_page_images | page_id PK | Version, MIME, bytea, cascade |
| identity.public_page_migrations | name PK | Preserve completed initialization markers; avoid reseeding existing page |
| core.account_disk_cleanup | directory + name PK | Durable idempotent unlink work, owner/reference checks before physical deletion |
| library.files | id; unique stored_name | Owner, storage/hash/MIME/size/status/visibility/expiry/password/poster/transcode/location/audio metadata |
| library.pending_uploads | id | Reservation and received bytes, temp path, owner, fitness category, visibility and flags |
| library.completed_uploads | id | Receipt, owned file FK, fitness category, size, created timestamp |
| library.collections | id | Legacy bundles; owner, name, visibility/expiry/password |
| library.collection_files | collection_id + file_id | Position; both sides owned by same account; preserve cascades |
| library.short_links | id; unique slug | Owner, target, name, created/expiry, counts and last access |
| library.fitness_media | id | Category, file/parent, date/time, perspective, notes, sharing flag, exercise/session/set/body references and original identities |
| library.lift_shares | token PK; unique media_id | Approved JSON snapshot, creation and expiry; revoke by removal as today |
| library.archived_projects / archived_project_images | legacy IDs | Preserve only if present; source columns/schema inspected on snapshot; maintain export/deletion and disk references |
| core.integration_connections / sync.legacy_source_bindings | account/provider; account + source + purpose | Preserve original encrypted tokens, source IDs/ownership, settings and historical source references; split combined Boostcamp/Notion row deliberately |
| core.mcp_oauth_grants / codes / tokens | existing IDs and token/code hashes | Scope, client, challenge/redirect, expiry, used/revoked; atomic consume/rotation, cascade |
| sync.request_receipts | user + operation + request_id | Payload fingerprint and result; preserve previous receipts; same-key same-payload retry, reject changed payload |
| sync.external_mappings | user + provider + source + entity_type + external_id | Canonical ID, provenance, source revision; unique source ownership across accounts where applicable |
| sync.import_runs / checkpoints / conflicts | source-specific grain | Durable progress, idempotency, protected error details, unresolved pending state |
| sync.outbox | event_id | Owner, entity key, revision, action, payload if needed, due time, attempts, claim/lease and acknowledgement; only needed for enabled projections |

Implement OAuth/receipt expiry indexes, account deletion, and Library sharing triggers before permitting production writes. Legacy file associations whose old tracker reference cannot yet be resolved must be kept with an explicit unresolved status; do not delete valid files just to satisfy a premature FK.

## 3. Tracker model

### Nutrition

| Table | Columns (core contract) |
| --- | --- |
| nutrition.foods | id text, user_id, display_name, brand, category, favorite, typical_amount, historical_mentions, last_mentioned_at/date if present, current_profile_id, created_at, updated_at, revision |
| nutrition.food_profiles | id, user_id, food_id, valid_from nullable for prehistory, valid_to nullable, basis_unit g/ml, kcal_per_100, protein_per_100, carbs_per_100, fat_per_100, amount_per_piece, source, notes; profile revisions retained prospectively |
| nutrition.days | id text (legacy daily page), user_id, day date, completion_status, source, notes, confidence, revision; UNIQUE(user_id,day) after resolving duplicates |
| nutrition.legacy_day_reports | id, user_id, day_id, reported_kcal/protein/carbs/fat, kcal_min/max, reported_weight, raw metadata; preserve manually reported history separately from entry-derived totals |
| nutrition.entries | id text, user_id, day_id, food_id nullable only for legacy unresolved relation, name_snapshot, amount, unit, kcal/protein/carbs/fat snapshots, quantity_status, source, notes, consumed_at nullable, created_at, updated_at, revision, booking_id; optional original_value/unit/base_amount_per_unit/estimated |
| nutrition.targets | user_id, current kcal/protein/fat, effective_day, revision; current carbs derived by existing calculation |
| nutrition.target_history | id, user_id, original source, effective_day, changed_at, kcal/protein/fat, recorded derived carbs or original snapshot; preserve source-scoped uniqueness |

Entry totals are historical snapshots, not joins that recompute from today's food profile. Preserve legacy nulls and different completion labels. Add index (user_id,day) via days and (user_id,food_id), owner-aware FK. Do not enforce new positive/non-null constraints on historical data before checking exceptions. Keep source-specific booking aliases for old retries.

### Body

| Table | Columns |
| --- | --- |
| body.weight_entries | id, user_id, day, measured_at nullable, recorded_at, updated_at, kg, source, optional body_fat_pct, measurement_condition, scale, notes, booking_id, revision |
| body.measurement_fields | id, user_id, original_field_name, display_label, unit nullable/known, ordering; unique owner/field identity |
| body.measurement_sessions | id, user_id, day, measured_at nullable, recorded_at, notes, original title, revision |
| body.measurement_values | user_id, session_id, field_id, numeric value; PK(session_id,field_id), owner-aware FK |
| body.settings | user_id, fallback target_kg and module config |

Dynamic Body field definitions are a justified typed measurement model (not a general-purpose EAV database). Preserve all numeric source properties and labels. Do not assume missing field means zero or infer unit if not specified. Current goal-owned target takes precedence over fallback. Body and training media references are migrated with stable identity mapping.

### Training

| Table | Columns |
| --- | --- |
| training.exercises | id, user_id, name, normalized name, provider exercise ID when present, load_mode, per_side, equipment/primary group if known; stable public series key/aliases |
| training.exercise_aliases | user_id, exercise_id, alias, source and normalized match |
| training.programs / program_versions | id, user_id, label; version identity, valid_from/to if known, provenance |
| training.program_slots | id text (legacy page), user_id, program_version_id nullable for ambiguous legacy records, exercise_id or unresolved identity, active, split, weekday, order, sets, reps_min/max, rir_min/max, aliases, muscle, per_side, technique, note, original slot key/label/version |
| training.sessions | id text (legacy workout:/end:/start:/set: key), user_id, provider workout identity, day, started_at/completed_at nullable, duration_seconds nullable, reported_duration_min nullable, title, program, split, inference/conflict metadata |
| training.sets | id, user_id, session_id, exercise_id, legacy page ID, provider set ID, source identity/signature, workout anchor, exercise order, set order, set type, load, reps, RIR, load mode, per_side, note, source JSON, original date/last edit |

Keep distinct series for normalized name + provider exercise ID + load convention + per-side, as existing model does. Preserve source grouping fallback and latest-edited duplicate selection for API parity; retain all source rows in controlled migration evidence, resolve conflicts rather than silently deleting duplicates. Keep inactive slots and available plan labels; do not claim historical complete versions where unavailable. Prospectively store full plan version revisions. Keep missing warmup data unknown, preserve existing work-set semantics.

### Activity

| Table | Columns |
| --- | --- |
| activity.sources | id, user_id, provider/device, pinned timezone, original Notion source, settings |
| activity.days | id, user_id, source_id, local_day, last_capture, last_sync_id, revision; retain original row identity/summary for comparison |
| activity.hourly_steps | user_id, source_id, bucket_start timestamptz, bucket_end, local_day, steps integer, captured_at, source/device; PK(source_id,bucket_start) |
| activity.keys | id, user_id, hash unique, name, created_at, last_used_at, revoked_at |
| activity.checkpoints / pending / diagnostics | source/day or user grain | Preserve per-hour capture high-water, pending write ID/start, diagnostics; reconcile pending Notion writes before retire |
| activity.job_locks | user_id or source key | PG lease/advisory or row lock; legacy stale lock need not survive cutover if drained |

UTC instants distinguish DST repeated local hour; local date/source timezone are retained. Missing buckets do not become rows with zero; a real zero is retained. Preserve import window and complete-day semantics; do not double count multiple sources.

### Places

Mechanical namespace port initially, retaining existing fields and keys: places.settings, devices, zones, categories, events, deleted_ranges, device_waypoints, waypoint_keys, defaults. Keep raw event fields including kind/provider/fingerprint, stamp and received, location/accuracy/altitude/velocity/battery/charging/motion/trigger, region/waypoint/transition/radius, linked source device ID. Preserve integer ID order and unique(device_id,fingerprint). Index (user_id,stamp,id) and (user_id,device_id,stamp,id). Validate linked device ownership. Keep existing deletion-range and retention semantics; preserve street-map settings and bridge/ongoing/geofence configuration. Use double precision coordinates initially; PostGIS is optional later, not a blocker. No historical zone versions are fabricated; add prospective versioning only with explicit decision about as-of vs reclassified visits. Derived visit cache is optional and rebuildable from retained evidence, not canonical.

### Occupancy

Mechanical namespace port: occupancy.connections, studios, observations, provider_forecasts, preferences, bedtimes. Preserve integer studio id, unique(connection_id,tenant,external_id), enabled/shared flags, schedule/last attempt/success/retry, encrypted credential/session state. Observations key (studio_id,poll_slot), sampled_at and hour boundaries, percentage. Forecast key (studio_id,issued_hour,target_start), issued_at and percentage. Keep source timezone and forecast/observation separation. Do not change the provider's inferred occupancy interpretation or chronological metrics during migration. Preferences/bedtime are user-owned; authorization evaluates current studio sharing and admin privileges. Add appropriate indexes and one active job claimant per studio.

### Goals

| Table | Columns |
| --- | --- |
| goals.milestones | id, user_id, name, deadline, request_id, origin, revision |
| goals.goals | id, user_id, name, type, exercise identity (retain raw series), target/min/max as existing contract, repetitions, sets, milestone_id, deadline, created_at/date precision, baseline, achieved_at/date precision, request_id, origin, revision |
| goals.definition_history | original sequence, user_id, record_id, changed_at, definition JSON; owner/id lookup; preserve deleted-record history |
| goals.reconciliation_state | user_id, due/checkpoint and last error where persistence needed |

Retain existing baseline/achieved values and history; schedule existing calculation rather than replacing them during import. Current weight target ownership remains Goals, Body fallback only. Do not broaden Goals into a generic life-goal engine during migration.

## 4. Constraints, locking and migration infrastructure

- Versioned SQL migration ledger in a known schema; checksums, transaction when supported and advisory lock for one migration runner. No DDL at ordinary module import.
- Use one checked-out PoolClient for a transaction, and pass it to repositories; never accidentally use pool.query inside the transaction. Avoid SQLite-style async callback transactions, connection-global BEGIN/COMMIT and unqualified deletes.
- Port SQL idioms explicitly: positional ?/@name to $n; INSERT OR IGNORE to ON CONFLICT DO NOTHING; INSERT OR REPLACE to deliberate upsert (not implicit delete); MAX(0,x) to GREATEST; sqlite rowid to stable order; PRAGMA/sqlite_master to catalog/introspection; boolean flags and RETURNING rowCount; case-insensitive lower-indexes where equivalent; explicit sequence setval.
- Verify concurrent invite redemption, OAuth code/refresh consumption, idempotent booking, import claims, share visibility/membership mutations and account deletion. Use conditional updates/row locks/advisory locks as appropriate; process-local Map/serialize alone is insufficient for multiple processes.
- First mechanical migrations may preserve legacy field names and awkward historical shapes to reduce risk. Normalize domain data where needed; record intentional compatibility aliases. Do not require a separate warehouse or generalized event store to finish operational migration.
