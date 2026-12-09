# Persistence inventory — repository audit

Status: repository inventory completed to the extent of the available source tree, indexed searches, direct file inspection and accessible Notion schema metadata. A live read-only preflight has verified the main and worker SQLite snapshots. Final inventory reconciliation belongs to cutover. Audited application baseline: `51463a15c35fc86c348ae0f2cc9cc93c8428c153` (2026-12-08). The subsequent CI-only commit does not change application storage.

Read [architecture](../postgresql-migration.md), [roadmap](../postgresql-migration-roadmap.md), [mapping](source-mapping.md), [schema](schema.md) and [progress](progress.md). This is an implementation handoff, not a live-data certification.

## Evidence and limits

- Recursive Git tree returned 514 entries without truncation. Enumerated server domains, worker, scripts, tests and release infrastructure. Cross-checked indexed searches for CREATE TABLE, db.exec, db.prepare, better-sqlite3/sqlite3, notionFor and localStorage; inspected central and domain schema initializers and key read/write contracts. The search service is not a substitute for an exhaustive local grep; run the short reconciliation checklist below when checking out the repository.
- Inspected actual accessible Notion schemas for catalog, daily food log, food entries, weight, body measurements, plan, working sets, hourly activity, goals, milestones and AI Activity. These are schema observations, not proof of the configured production data-source IDs or row counts. Nutrition Goals property contract was verified in code; its actual linked source was not identified with certainty.
- No live VPS filesystem, environment, database catalog, production secrets, database contents, or account counts were inspected. No backups, SQL migrations, production writes, or deployment were executed.
- Source paths below are relative to the repository root. Actual deployed SQLite columns may include legacy-only columns and tables. Do not treat the list as an instruction to drop unrecognized records.

## A. Persistence topology and ownership

| Store | Location / entry point | Classification |
| --- | --- | --- |
| Main SQLite | server/src/shared/database.ts; dataDir/media.sqlite, WAL, foreign keys, authDb alias | Authoritative identity, application state, several trackers, integration state |
| Notion | Per-account sources referenced by SQLite settings and integration credentials | Authoritative tracker records today; becomes migration input then optional projection |
| Boostcamp worker SQLite | Per-account/source scope under dataDir/boostcamp; state.sqlite with pending/confirmed; lock.sqlite | Durable sync state and coordination; replace authoritative state, retire lock implementation |
| Worker files | Scoped settings.json, other CLI state/credentials if present; worker/syncworkouts/state.py and __main__.py | Inventory actual files; preserve relevant configuration/checkpoints, archive unsupported CLI-only state |
| Places tile SQLite | server/src/domains/places/tiles.ts | Disposable HTTP/image cache; can rebuild; preserve privacy, TTL, opt-in and filesystem security |
| Uploads and other file bytes | UPLOAD_DIR, pending, avatars, landmark-images, posters and associated media | Authoritative bytes remain on filesystem; migrate metadata and verify manifest; public page images are currently SQLite BLOBs |
| Browser | localStorage in theme/navigation/mobile preferences, pendingBooking, Activity Shortcut helpers, resumable-upload; client/public theme bootstrap | Device-local UI/preferences and retry state, not canonical DB; maintain keys and pending requests across cutover |
| Provider APIs | Boostcamp, Apple Health Shortcut, OwnTracks, GYMPOD/Mysports | External sources; preserve ingestion contracts and source identities |
| Config and deployment | /etc/dacho-me.env; systemd, release symlinks, VPS persistent directory | Secrets and runtime config are not Git data; keep auth secret stable, use private PostgreSQL config |

## B. SQLite table inventory

All listed live domain data must be migrated or explicitly reclassified, even when it contains only a few rows. Exact column conversions and target names are in [source-mapping.md](source-mapping.md).

| Module | Tables observed in source | Initializer / other important source |
| --- | --- | --- |
| Identity | user, session, account, verification, apikey, invites, user_modules, user_profiles | server/src/domains/identity/schema.ts; auth.ts; modules.ts; account-routes.ts; admin-user-routes.ts |
| Public site | public_pages, public_page_images, public_page_migrations | identity/public-pages.ts; public-profile-routes.ts; public-html.ts |
| Cleanup | account_disk_cleanup | identity/account-deletion.ts |
| Library | files, pending_uploads, completed_uploads, bundles, bundle_files, short_links | library/schema.ts; storage.ts; uploads.ts; upload-routes.ts; collection-service.ts; file-service.ts; link-service.ts; access.ts; records.ts; hosts/file-delivery.ts; hosts/short-links.ts |
| Fitness media | fitness_media, fitness_lift_shares | fitness-media/schema.ts; service.ts; lift-shares.ts; references.ts; lift-share-delivery.ts |
| MCP OAuth | mcp_oauth_grants, mcp_oauth_codes, mcp_oauth_tokens, mcp_oauth_consents, mcp_oauth_pending (superseded) | integrations/schema.ts; oauth.ts; hosts/integrations.ts |
| Integration state | boostcamp_connections, mcp_write_receipts, notion_ai_activity | integrations/connection-store.ts; write-receipt.ts; notion-activity.ts; notion/connection.ts |
| Nutrition | nutrition_settings, nutrition_mcp_bookings, nutrition_mcp_booking_attempts, nutrition_target_history, nutrition_list (retired) | nutrition/settings.ts; bookings.ts; data.ts |
| Body/Weight | weight_settings, body_measurement_sources, body_measurement_bookings | weight/settings.ts; body.ts |
| Training | training_settings | training/service.ts |
| Activity | activity_settings, activity_keys, activity_source_owners, activity_checkpoints, activity_pending, activity_locks, activity_diagnostics | activity/store.ts |
| Goals | goal_sources, goal_definition_history | goals/store.ts; scheduler.ts |
| Boostcamp | boostcamp_runs, boostcamp_local_scopes | boostcamp/routes.ts; storage.ts; adopt.ts |
| Occupancy | occupancy_connections, occupancy_studios, occupancy_observations, occupancy_provider_forecasts, occupancy_preferences, occupancy_bedtimes, occupancy_training_blocks (retired) | occupancy/storage.ts; routes.ts |
| Places | places_settings, places_devices, places_zones, places_categories, places_events, places_deleted_ranges, places_device_waypoints, places_waypoint_keys, places_defaults | places/schema.ts; store.ts; analytics.ts; visits.ts |
| Legacy Atlas | landmark_projects, landmark_project_images (conditional, may be absent) | identity/archived-projects.ts; account-export.ts; account-deletion.ts |

Separate databases: worker state.sqlite tables pending and confirmed; lock.sqlite is a lock mechanism; tile cache table tiles. SQLite's internal sqlite_sequence and rowid behavior are not business data but sequence/order semantics must be checked. Legacy ownership migration removes devices and device_id from older Library tables; do not run old bootstrap/destructive DDL against production during inventory.

### Findings that affect migration design

- Main SQLite initialization occurs via module imports, not one migration ledger. Several modules add columns conditionally. Move initialization to explicit versioned migrations and verify target version before startup.
- Better Auth is given authDb directly. Its user/session/account/verification/apikey columns have camelCase and integer dates. Custom password hash/verify, invitation reservation and module granting run in auth hooks. Preserve role, email verification, cookie prefix/domain and keys. Existing browser sessions may be replaced by a fresh sign-in at cutover. Auth schema and driver compatibility is a mandatory real-PG spike.
- Ownership migration can assign legacy ownerless rows and bootstrap public profiles. Do not repeat this behavior blindly; preserve actual existing assignments. Older archived Atlas is still accessible via account export/deletion and owns disk images.
- Public pages use SQLite rowid for presentation ordering, store image bytes in DB, and use empty slug for the root site. Preserve order explicitly and case-insensitive slug uniqueness. Preserve public-page migration marker so bootstrap does not overwrite edited content.
- Fitness media has three SQLite triggers protecting permanent/private files and private collections/membership. Port the rules, not just the data; concurrency must not bypass them. Lift shares contain approved snapshots and distinct tokens; never replace the approved snapshot with current private data.
- Nutrition target history and Goals definition history are already local, separate from Notion. Import both histories, including historical source changes. Nutrition bookings, body bookings, Activity pending writes, MCP receipts and worker pending/confirmed sets may represent a successful external write with a lost response. Reconcile before resuming.
- After the audit baseline, the application added `occupancy_model_forecasts` for archived dacho.me predictions. This archive is optional for import. See [field mapping](source-mapping.md).
- Occupancy observed and provider-forecast series have different grains and keys; shared studio data is not ordinary per-user data. Current sharing is a studio flag plus admin access, not an already implemented grant table. Preserve existing semantics; do not silently grant access.
- Places retains raw reports (including OwnTracks/Shortcut provider evidence), deletion ranges and device waypoint state. Visits are reconstructed; do not replace raw observations with inferred visits. Current zone edits reclassify history; historical versions must not be invented.
- Account export currently queries Notion for tracker scopes; it does not represent a complete backup of all SQLite and Notion records. It omits Goals from the tracker scope list. Preserve existing exports and design complete migration-specific extraction separately.
- Standalone scripts that depend on SQLite or Notion (server/scripts/export-occupancy.py, weight/provision.ts, nutrition/provision.ts, worker/backfill_workout_durations.py and worker CLI) need explicit conversion or retirement. Do not forget operational scripts outside HTTP routes.

## C. Notion inventory and source bindings

| Data source | Config binding today | Grain / data | Main readers and writers |
| --- | --- | --- | --- |
| Food catalog | nutrition_settings.catalog | Food profile, brand/category, 100 g/ml values, provenance and usage metadata | nutrition/settings,data,queries,relations,routes,mcp-tools |
| Food entries | nutrition_settings.entries | One consumption event, food and day relations, amount/unit, historical macros, notes, estimates, time if present, booking | nutrition/data,bookings,context,routes,mcp-tools |
| Daily log | nutrition_settings.daily | One local day, completion; actual accessible schema also stores historic totals, ranges, weight, confidence and notes | nutrition/data,queries; direct Notion/LLM edits |
| Nutrition goals | nutrition_settings.goals | Current target row; history in SQLite | nutrition/data,mcp-tools |
| Weight | weight_settings.source | One reading; optional measurement details and source | weight/measurement,routes,mcp-tools |
| Body | body_measurement_sources.source | One measurement session, dynamic numeric properties and optional notes | weight/body,mcp-tools |
| Training log | boostcamp_connections.notion_source | One set; provider source JSON and identifiers, duration when present | worker/syncworkouts, training/model,service,mcp-tools |
| Training plan | training_settings.plan_source | One program slot incl. inactive entries, plan label, aliases, targets | training/model,service,routes; direct Notion edits |
| Daily Activity | activity_settings.source | One local day with hour/capture maps, timezone/source/device and last sync ID | activity/notion,model,store,routes |
| Goals | goal_sources.goals | One goal, baseline, target, type, deadline, achieved and origin | goals/store,commands,service,scheduler,mcp-tools |
| Milestones | goal_sources.milestones | One milestone, deadline and origin | goals/store,commands |
| AI Activity | notion_ai_activity.source_id/database_id | Assistant label, optional tracker and first reported timestamp | integrations/notion-activity; NotionAnalysisPrompt.vue |

Other Notion pages may contain manually authored checklists (goals/legacy.ts imports recognized goals on demand) or dashboards. Do not indiscriminately ingest an entire private workspace. Import configured data sources, known historical mappings, and explicit approved additional records. Preserve checklist origin block IDs and raw legacy metadata; distinguish arbitrary Notion pages from application records.

Observed schema differences from minimum validators:
- Food catalog also has Verwendungen relation and Zuletzt erwähnt date. Optional Menge pro Stück and dacho.me Erfasste Menge are supported by code but were not present in the accessible metadata snapshot.
- Daily log has legacy manually stored totals, ranges, confidence and notes alongside rollups; preserve these as reported history, not fabricated food entries. Compare entry-derived totals separately.
- Weight includes Körperfett (%), Messbedingung, Waage and Notiz beyond the weight API's minimal fields.
- Body has dynamic numeric fields, including height, bideltoid width, shoulder/chest/waist/hip/neck/upper-arm/forearm/thigh/calf circumferences. Do not hard-code only the default provisioned three fields.
- Training plan uses Slot as title, Übung as text, Slot-Key as text and Primärgruppe as select in the accessible schema. Provisioned schema uses alternative property types. Training model handles select/text/title; preserve actual schema variants.
- Working sets have Trainingsdauer (min) in accessible schema; current model derives duration from provider JSON duration_seconds. Preserve both when present and compare, without inventing consistency.
- Activity, goals, milestones and AI Activity schemas match their essential model contracts; exact configured account sources must still be reconciled.

## D. Readers, writers and jobs to port

| Boundary | Source / behavior | Target change |
| --- | --- | --- |
| Startup | server/server.ts, server/src/app.ts, shared/database.ts | Pool lifecycle; health checks actual PostgreSQL and schema version; no module-import DDL |
| Browser REST | hosts/main.ts and all domain routes | Same routes, auth, error shapes; replace storage calls and await async paths |
| MCP | hosts/integrations.ts; integrations/tools,tracker-tools,oauth,tool-contract,write-receipt; domain mcp-tools | Same OAuth and scopes, IDs, pagination, tools; new storage-backed service layer |
| File/public hosts | hosts/file-delivery.ts, short-links.ts; identity/public-html; library/delivery-routes | Preserve cross-host access and share/password/expiry behavior |
| Boostcamp | routes/storage/worker/adopt; Python worker | Backend receives normalized data, not Notion credentials for canonical writes; preserve refresh rotation |
| Activity | activity/routes.ts, notion.ts, store.ts | Existing Shortcut keys and input; PG transaction, capture high-water and reconciliation |
| Places | places/routes.ts, store.ts, visits.ts, analytics.ts | Existing ingest path/device credentials; dedup and deletion checks; preserve visit semantics |
| Occupancy | occupancy/routes.ts, storage.ts, forecast.ts | One claimant per studio, provider backoff and separate observations/forecasts |
| Goals | goals/commands.ts, service.ts, scheduler.ts; shared/record-events.ts | Preserve scheduled reconciliation, baseline and achieved dates; GET remains read-only |
| Housekeeping | server/server.ts starts Boostcamp, occupancy, goals; startup/hourly Library cleanup, Places pruning, account disk cleanup; onClose stops workers | Maintenance mode blocks all mutations; PG-safe job claims; graceful pool close after jobs drain |
| Direct Notion | Current ChatGPT/other clients can bypass HTTP via Notion | Freeze during cutover; post-cutover projections plus explicit commands only |
| Account lifecycle | identity/account-deletion.ts, account-export.ts, archived-projects.ts | Include all PG records and cleanup work; no resurrection from stale imports/commands |
| Setup | integrations/notion-setup.ts, notion-connection.ts, notion-activity.ts; client Notion settings and analysis prompt | Core trackers configured without Notion; preserve compatibility settings as optional adapter |
| Caches/browser | shared/records.ts, api.ts, useRecordRefresh.ts, pendingBooking; retained PWA state | Existing invalidation, response revisions, retry keys and cache semantics remain |

## E. Remaining read-only reconciliation (before finalizing DDL)

Run these locally in a checked-out repository to catch search-index omissions; review results rather than asking Codex to repeat the whole exploratory audit.

```sh
git rev-parse HEAD
git ls-files server worker infra .github
rg -n 'CREATE (TABLE|INDEX|TRIGGER)|ALTER TABLE|DROP TABLE|sqlite_master|PRAGMA|\.pragma\(' server worker
rg -n 'better-sqlite3|sqlite3|authDb|db\.(prepare|exec|transaction|close)|notionFor\(|\.query\(|\.patch\(|\.create\(' server/src worker
rg -n 'localStorage|indexedDB|sessionStorage|write_private|writeFile|dataDir|stateDirectory|setInterval' client/src server worker
```

With explicitly authorized production access, inspect metadata and protected exports only. For SQLite record every table/index/trigger, PRAGMA table_info/foreign_key_list/index_list, integrity_check/foreign_key_check, row counts per owner and orphan/invalid values. Use a consistent backup or quiesced read-only copy; do not read only the live main file while WAL is active. Enumerate configured Notion sources for every account and former sources referenced by histories/bookings; verify accessible schemas, all pages, relations, dates, duplicates, inactive/archive behavior and actual source ownership. Inventory filesystem sizes/checksums, worker state, pending writes, encryption compatibility, deployed commit, and settings. Store sensitive manifests outside Git. No live row counts or successful migration are claimed here.
