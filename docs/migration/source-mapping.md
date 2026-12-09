# Source-to-target mapping

Status: repository-level mapping prepared; actual deployed schemas and values still require read-only reconciliation. All sources refer to the audit baseline in [inventory.md](inventory.md). This document supplies field mapping and preservation rules so implementation does not start from a blank schema.

## 1. Common import contract

For every source row record source kind, account, source/table identity, stable source row ID, source timestamps/revision, target ID and transform version. Store the manifest privately. Import identities and parent records before dependent rows. Re-run the same snapshot idempotently; missing/invalid/orphan data gets a protected reconciliation report, not a guessed value. Do not import data belonging to another account, or resurrect deleted rows. Date-only values retain local dates and NULL instant. Keep exact source values in protected input snapshots until verification and approved retention cleanup.

SQLite mapping convention: unless a field rename/conversion is explicitly listed, copy all columns to the indicated target using the same semantic names (including nullable fields and legacy optional columns); compare actual schema with source initializer. Foreign keys are remapped through stable IDs. Convert epoch milliseconds to timestamptz only for actual instants; durations, counters, waypoint IDs and poll identifiers are not blindly converted. Use boolean only for validated 0/1 flags, preserve NULL where meaningful; parse JSON only if valid and preserve original representation for ambiguous/invalid history. SQLite integer sizes/counters that may exceed int32 become bigint. Use exact text and binary bytes for secrets/hashes/tokens.

## 2. SQLite tables

| Source | Target | Field mapping / special handling |
| --- | --- | --- |
| user | identity.user | id,name,email,emailVerified,image,createdAt,updatedAt,role,banned,banReason,banExpires; Better Auth adapter types and casing verified; keep custom hash and stable ID |
| session | identity.session | id,expiresAt,token,createdAt,updatedAt,ipAddress,userAgent,userId,impersonatedBy; optional historical import; if skipped, start with an empty session table and sign in again |
| account | identity.account | id,accountId,providerId,userId,accessToken,refreshToken,idToken,accessTokenExpiresAt,refreshTokenExpiresAt,scope,password,createdAt,updatedAt |
| verification | identity.verification | id,identifier,value,expiresAt,createdAt,updatedAt; preserve expiration and one-use semantics |
| apikey | identity.apikey | id,configId,name,start,referenceId,prefix,key,refillInterval,refillAmount,lastRefillAt,enabled,rateLimitEnabled,rateLimitTimeWindow,rateLimitMax,requestCount,remaining,lastRequest,expiresAt,createdAt,updatedAt,permissions,metadata |
| invites | identity.invites | id,token_hash,created_by_user_id,created_at,expires_at,max_uses,use_count,revoked_at and all module flags (files,atlas,boostcamp,nutrition,weight,places) |
| user_modules | identity.user_modules | user_id and same module flags; preserve actual per-account values, never defaults for existing account |
| user_profiles | identity.user_profiles | user_id,instagram,github,website,bio,slug; preserve legacy profile even when public page is canonical |
| public_pages | identity.public_pages | id,user_id,slug,name,bio,instagram,github,website,links,featured,seo_title,seo_description,introduction,featured_title,indexable; explicitly capture rowid-based stable ordering |
| public_page_images | identity.public_page_images | page_id,version,mime,bytes -> bytea; compare hash |
| public_page_migrations | identity.public_page_migrations | name; preserve completed bootstrap flags |
| account_disk_cleanup | core.account_disk_cleanup | directory,name; pending work must be checked against target references before unlink |
| files | library.files | id,stored_name,original_name,mime,size,created_at,expires_at,visibility,password_hash,user_id,poster_name,status,source_hash,source_mime,transcode,keep_location,final_hash,mute_audio; disk manifest |
| pending_uploads | library.pending_uploads | id,temp_name,original_name,mime,expected_size,received_size,created_at,visibility,expires_at,password_hash,user_id,transcode,keep_location,mute_audio,fitness_category; reconcile actual temp bytes |
| completed_uploads | library.completed_uploads | id,user_id,file_id,fitness_category,size,created_at; preserve retry receipt |
| bundles | library.collections | id,name,created_at,expires_at,visibility,password_hash,user_id |
| bundle_files | library.collection_files | bundle_id -> collection_id, file_id, position; validate same owner |
| short_links | library.short_links | id,slug,name,target,created_at,expires_at,user_id,access_count,last_accessed_at |
| fitness_media | library.fitness_media | id,user_id,file_id,category,day,time,perspective,notes,allow_sharing,exercise_id,session_id,set_page_id,set_id,set_identity,body_id,parent_id,created_at,updated_at; retain old references and resolve via mapping; keep unresolved associations |
| fitness_lift_shares | library.lift_shares | token,media_id,snapshot,created_at,expires_at; immutable approved snapshot |
| landmark_projects / landmark_project_images | library.archived_projects / archived_project_images | conditional live schema; preserve IDs, user ownership, project JSON, names/slugs/timestamps, image names/sizes/relations and any extra columns; export/delete parity |
| mcp_oauth_grants | core.mcp_oauth_grants | id,user_id,scope,created_at,expires_at,revoked_at,client_id |
| mcp_oauth_codes | core.mcp_oauth_codes | hash,grant_id,redirect_uri,challenge,expires_at |
| mcp_oauth_consents | core.mcp_oauth_consents | hash,user_id,request_json,expires_at. Preserve expiry. |
| mcp_oauth_pending | Backup only | Superseded session-bound consent requests. Verify expiry and that nothing remains pending at final snapshot. |
| mcp_oauth_tokens | core.mcp_oauth_tokens | hash,grant_id,kind,expires_at,used_at |
| mcp_write_receipts | sync.request_receipts | user_id,operation,request_id,fingerprint,result; preserve namespace and old response IDs |
| boostcamp_connections | core.integration_connections + training/import state + sync.legacy_source_bindings | user_id; notion_source -> legacy binding; notion_secret -> protected backup only; boostcamp_secret -> provider credential; cutoff,interval_minutes,next_run,last_attempt,last_success,latest_workout_finished_at,last_error,summary,activity -> scheduler/import metadata. Preserve encryption context; activity summary is bounded history, not full workout history |
| notion_ai_activity | assistant usage records and migration provenance | user_id,source_id,database_id; import AI Activity rows separately; retain historical provenance |
| nutrition_list | Backup only | Legacy categories and revisions. The current application has no reader or writer. |
| nutrition_settings | sync.legacy_source_bindings | user_id,catalog,entries,daily,goals -> four source purposes; core readiness no longer derived from Notion configuration |
| nutrition_mcp_bookings | sync.request_receipts / migration reconciliation | user_id,source,booking,fingerprint,page_id -> resolved entry/food as actual semantics indicate; preserve old source-specific keys and ambiguous NULL page IDs |
| nutrition_mcp_booking_attempts | sync.import conflicts/attempts | user_id,source,booking,attempted_at; reconcile pending writes against source before enabling retries |
| nutrition_target_history | nutrition.target_history | user_id,source,effective_day,changed_at,targets JSON -> kcal/protein/fat and stored carbs if present; retain raw definition and source identity |
| weight_settings | body.settings + sync.legacy_source_bindings | user_id,source,target -> fallback target_kg; goal-owned target still wins |
| body_measurement_sources | sync.legacy_source_bindings | user_id,source -> Body purpose |
| body_measurement_bookings | sync.request_receipts / reconciliation | user_id,source,booking,fingerprint,page_id; same legacy retry semantics |
| training_settings | sync.legacy_source_bindings | user_id,plan_source -> Training Plan purpose |
| activity_settings | activity.sources | user_id,source,timezone; retain pinned timezone |
| activity_source_owners | sync.legacy_source_bindings | source,user_id; prevent reassigning old source to another account |
| activity_keys | activity.keys | id,user_id,hash,name,created_at,last_used_at,revoked_at |
| activity_checkpoints | activity.checkpoints | user_id,source,day,captures JSON -> per-hour capture high-water; preserve raw evidence |
| activity_pending | activity.pending / reconciliation | user_id,source,day,write_id,started_at; verify actual source Sync ID |
| activity_locks | activity.job_locks | user_id,owner,expires_at; quiesce jobs and record old locks; do not transfer expired/stale leases as active |
| activity_diagnostics | activity.diagnostics | user_id,attempted_at,successful_at,last_result |
| goal_sources | sync.legacy_source_bindings | user_id,goals,milestones -> separate owned source purposes |
| goal_definition_history | goals.definition_history | user_id,record_id,sequence,changed_at,definition JSON; preserve records even if canonical goal deleted; reset sequence |
| boostcamp_runs | sync.import_runs | id,user_id,started_at,finished_at,result,error; mark interrupted runs consistently after drain, preserve completed history |
| boostcamp_local_scopes | sync.legacy_source_bindings / worker state inventory | user_id,source; resolve hashed scoped directory using storage.ts; don't discard former sources |
| occupancy_connections | occupancy.connections | id,credential_secret,session_secret,state,last_success,retry_at; preserve encryption and provider identity |
| occupancy_studios | occupancy.studios | id,connection_id,tenant,external_id,name,time_zone,enabled,shared,next_run,last_attempt,last_success,last_result,forecast_due,failures; reset numeric identity sequence; retain sharing semantics |
| occupancy_observations | occupancy.observations | studio_id,poll_slot,sampled_at,hour_start,hour_end,percentage; preserve key/time precision |
| occupancy_provider_forecasts | occupancy.provider_forecasts | studio_id,issued_hour,issued_at,target_start,percentage; never merge with observations |
| occupancy_model_forecasts | Optional migration to occupancy.model_forecasts | Archived dacho.me predictions may be omitted. If imported, preserve studio_id,poll_slot,target_start,issued_at,model_version,percentage. |
| occupancy_training_blocks | Backup only | Superseded training-time preferences. Preserve the current bedtime and studio preferences. |
| occupancy_preferences | occupancy.preferences | user_id,studio_id |
| occupancy_bedtimes | occupancy.bedtimes | user_id,bedtime (clock setting, not measured sleep) |
| places_settings | places.settings | user_id,timezone,retention_days,street_map,bridge_minutes,ongoing_minutes,geofence_hours |
| places_devices | places.devices | id,user_id,name,credential_hash,tracker,created_at,revoked_at,last_received,sync_enabled,sync_requested,sync_sent,sync_remove,sync_verified,source_kind,linked_device_id; owner-aware linkage |
| places_zones | places.zones | id,user_id,name,category,lat,lon,radius,color,icon,notes,enabled,sync,commute,waypoint_stamp,waypoint_name,address; preserve current classification semantics |
| places_categories | places.categories | user_id,name; case-insensitive uniqueness |
| places_events | places.events | id,user_id,device_id,provider,fingerprint,kind,stamp,received,lat,lon,accuracy,vertical_accuracy,altitude,velocity,battery,charging,motion,trigger,region,waypoint_stamp,region_id,regions,transition,radius; original timestamp units verified in store; preserve raw evidence, ID order and unique fingerprint |
| places_deleted_ranges | places.deleted_ranges | user_id,start,end; apply on imports/replays |
| places_device_waypoints | places.device_waypoints | device_id,desc,stamp,obsolete,lat,lon,radius |
| places_waypoint_keys | places.waypoint_keys | user_id,stamp |
| places_defaults | places.defaults | id,street_map_since; do not reset opt-in baseline by recreating row |
| worker pending / confirmed | sync.checkpoints / sync.conflicts | key per original user/source worker directory; reconcile against provider and migrated Notion set IDs before marking confirmed |
| worker lock.sqlite | PG job coordination | no business row import; stop old worker and release locks |
| tile cache tiles | disposable cache | no canonical migration; preserve opt-in, expiry/revalidation and permissions; can keep temporary cache implementation until replacement |

SQLite column list above reflects observed DDL and conditional additions; it does not certify live schema. For any extra table/column, classify and extend mapping before import. Existing trigger semantics, indexes, foreign key ownership and implicit ordering need equivalent PG behavior, not just copying values.

## 3. Notion field-level mapping

All Notion rows: page.id -> legacy stable ID / canonical ID, created_time -> recorded/created timestamp, last_edited_time -> source revision/update timestamp. Source ID and property schema are retained in migration mapping. Resolve relation page IDs to owned targets. Preserve raw date precision and original source text. Notion select/rich_text/title variants are decoded by existing model rules. Archive/trash status handled according to existing active-row semantics and retention policy; do not automatically restore trashed entries.

### Nutrition catalog (nutrition_settings.catalog)

| Source property | Target |
| --- | --- |
| Lebensmittel | foods.display_name |
| Marke / Kategorie / Favorit | foods.brand / category / favorite |
| Typische Menge / Historische Nennungen / Zuletzt erwähnt | foods.typical_amount / historical_mentions / last_mentioned_at or date |
| Basis | food_profiles.basis_unit (100 g -> g; 100 ml -> ml; unknown retained) |
| kcal/100 / Protein/100 (g) / Kohlenhydrate/100 (g) / Fett/100 (g) | profile per-100 values; retain NULL |
| Quelle / Hinweise | profile.source / notes |
| Menge pro Stück (optional) | profile.amount_per_piece |
| Verwendungen (actual schema relation) | verify inverse relation against imported entries; preserve additional unmatched metadata as source evidence |

Existing profiles only reveal current values unless old revisions exist in source. Seed a migrated current profile with known provenance; do not pretend its current values applied to all old entries.

### Nutrition entries (nutrition_settings.entries)

| Source property | Target |
| --- | --- |
| Eintrag | entries.name_snapshot |
| Datum | day + consumed_at only when time known |
| Lebensmittel / Tageslog | food_id / day_id by relation; validate against date and ownership |
| Menge / Einheit | amount / unit (base g or ml where known) |
| Kalorien (kcal), Protein (g), Kohlenhydrate (g), Fett (g) | stored historical macro snapshots |
| Mengenstatus / Quelle / Notiz | quantity_status / source / notes |
| dacho.me Buchungs-ID | legacy booking identity |
| dacho.me Erfasste Menge (optional JSON) | original_value, original_unit, base_amount_per_unit, original_estimated; preserve invalid source metadata for review |

Do not force a food profile match where old entry has no relation, and do not rescale stored historical macros. Use existing scaling/rounding only for future writes.

### Nutrition daily log and target sources

| Source | Target |
| --- | --- |
| Tag / Datum / Vollständigkeit / Quelle / Notizen / Sicherheit | days title/date/completion/source/notes/confidence |
| Kalorien (kcal), Protein (g), Kohlenhydrate (g), Fett (g), Kalorien min, Kalorien max, Gewicht (kg) | legacy_day_reports reported values; don't create invented intake or weight observations |
| Lebensmittel-Einträge | verify against entry relations and date |
| Einträge: kcal/Protein/KH/Fett rollups | recompute from imported entries and compare separately with observed rollup |
| Ziel / Kalorien / Protein / Fett | targets current row; preserve source identity; merge SQLite history with actual known effective times only |

Daily log can contain reconstructed/manual totals without entries. Preserve both historical forms and existing completeness rules; no arbitrary resolution of duplicate days.

### Weight and Body

| Source | Target |
| --- | --- |
| Messung / Datum / Gewicht (kg) / Quelle | weight_entries original title, day/time, kg, source |
| Körperfett (%) / Messbedingung / Waage / Notiz | optional weight measurement metadata; not automatically a body-composition model |
| dacho.me Messungs-ID | legacy booking ID |
| Body title property (actual Measurement) / Date / Notes | measurement session title/date/notes |
| Every numeric Body property | field definition by original name; numeric value by session and field; preserve units from label if known |

Body fields observed: Height (cm), Bideltoid width (cm), Shoulder/Chest/Waist/Hip/Upper arm/Forearm/Thigh/Calf/Neck circumference (cm). Other configured account-specific fields must also migrate. Source row creation time is separate from measurement date/time.

### Training plan and log

| Source | Target |
| --- | --- |
| Slot (actual title) / Slot-Key / Übung / Boostcamp-Name | original slot title/key, exercise label and alias |
| Aktiv / Trainingstag / Wochentag / Reihenfolge | active, split, weekday, order |
| Sätze / Wdh min / Wdh max / RIR min / RIR max | sets/repetition/RIR prescription |
| Primärgruppe / Je Seite / Technikfokus / Notiz / Planversion | muscle group, per-side, technique, note, original version label |
| Eintrag / Datum / Übung / Trainingstag | original set title, day/time, exercise/split |
| Satznummer / Gewicht (kg) / Wiederholungen / RIR / Notiz / Satztyp if present | set order, load, reps, RIR, note and type |
| Boostcamp-ID | stable set identity; fallback page.id |
| Boostcamp-Quelle JSON | source payload; extract workout_id/workout, exercise_id, set_id, signature, completed_at, title, program, exercise_order, order, source_name, exercise, set_type, duration_seconds when valid |
| Trainingsdauer (min) | reported legacy duration; do not silently overwrite provider seconds or sum repeated per-set durations |

Reproduce training/model.ts grouping and duplicate resolution on migration fixtures: session key workout:provider ID, else end:completedAt, start:startedAt, set:pageId; series JSON includes normalized exercise, provider exercise ID, mode, perSide; retain fitness-media set identity/signature and fallback keys. Current log is Notion sets, not separate authoritative session rows. Build normalized sessions deterministically, flag conflicts and retain original source evidence. Preserve inactive program slots and incomplete old metadata.

### Activity

| Source property | Target |
| --- | --- |
| Day / Date | activity.days original title/local date |
| Source / Device / Timezone | source identity and timezone |
| Hourly Steps / Capture Times | parse with existing activity/model.ts readBuckets + calendar; one row per observed bucket with paired capture timestamp |
| Total Steps / Observed Hours / Last Captured At | compare recomputation; retain original summary for parity |
| Sync ID | legacy write identity, reconcile pending writes |

Do not use hour number alone as key (DST fold). Validate dates and source/timezone, preserve source data before dedup. A missing observed hour is not zero steps. Restore per-hour checkpoint metadata from SQLite as well.

### Goals and milestones

| Source property | Target |
| --- | --- |
| Name / Type / Exercise | goal name/type/exercise series |
| Target weight / Target maximum / Repetitions / Sets | target values and prescription |
| Milestone | relation to owned milestone |
| Deadline / Created / Achieved | original dates/instants; no synthesized dates beyond current source fallback |
| Baseline | existing parsed value/day/label JSON plus raw input if invalid |
| Request ID / Origin | stable booking and legacy block origin |
| Milestone Name / Deadline / Request ID / Origin | milestone fields |

Import SQLite definition history even for deleted canonical records. Preserve current baseline and achieved values; parity test scheduler after import rather than recalculating all on the import path.

### AI Activity

Assistant title -> assistant label; Tracker select -> original tracker classification; First reported created_time -> timestamp. Import as optional integration usage/audit metadata, not authenticated authorship. Preserve rows within configured source only.

## 4. Reconciliation priorities

1. Identity ownership and source-sharing conflicts; never automatically assign unknown rows to admin.
2. Missing foreign keys, legacy Atlas schema, disk files and fitness share/association references.
3. Ambiguous committed Notion writes: compare booking IDs/fingerprints, Activity Sync ID, worker pending/confirmed sets and original receipts before retry.
4. Historical totals, nulls, source units/date precision, duplicate days/sets and invalid JSON.
5. Canonical field comparisons plus existing API/analytics parity; retain exceptions only with explicit approval.

Source metadata and row manifests with private values stay outside Git. Update this document with sanitized differences and links to actual migrations/tests as implementation proceeds.
