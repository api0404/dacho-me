# Digital Activity — ActivityWatch integration

**Status:** Deployed and verified with synthetic production data on 2026-12-10. Owner-device enrollment and the physical Windows pilot remain open. The implementation checkpoint records the deployed contracts and evidence.

## 1. Scope and decisions

Collect first-party desktop/laptop usage on the user's own Windows computers, with explicit per-device enrollment and visible, controllable tracking. Record foreground applications, AFK state and browser domains; optionally allow explicitly selected project labels. Build a private account-scoped timeline, daily/weekly summaries, app/site rankings and device comparisons. Preserve the difference between observed usage, inferred category and absent data. Do not equate computer time with productive work.

- Use the existing ActivityWatch desktop application and browser extension as collectors rather than implementing a second keyboard/window watcher.
- Add a small outbound-only dacho.me bridge. Recommended MVP: Python 3 standard-library HTTP + SQLite queue/state, packaged as a Windows executable using a pinned PyInstaller build; no Python installation required by end users after packaging. Evaluate .NET as an alternative if packaging/credential integration is materially simpler. Keep the ingestion protocol language-independent.
- Existing `server/src/domains/activity` handles movement/step data. Do not reuse its Notion-backed hourly-step ingestion contract or rename it. Introduce `server/src/domains/digital-activity` and `client/src/features/digital-activity` with a separate permission/module flag. UI label: Digital Activity, potentially grouped under Activity alongside movement and training.
- Production persistence: PostgreSQL after the migration described in [postgresql-migration.md](postgresql-migration.md) and [migration/inventory.md](migration/inventory.md). Do not add a new long-lived server SQLite/Notion dependency. Local bridge SQLite is transport state, not canonical application persistence. Bridge development, fixtures and collection with ActivityWatch can start before migration.
- Follow Places device-management UX and identity boundaries (`server/src/domains/places/routes.ts`, store and model); do not reuse Places credentials or grant location permissions.
- No screenshots, keystroke contents, clipboard, background process inventory, audio recordings, credentials or message contents. No covert installation, other-user monitoring or administrative privileges. No public shares or MCP raw-event access in MVP.

## 2. Research: upstream API and capabilities

ActivityWatch provides an HTTP JSON API on the machine, normally `http://127.0.0.1:5600/api/0/`. Both Python aw-server and aw-server-rust exist; verify the installed version and run contract tests against supported versions. API is not guaranteed stable. Key operations (read only):

| Operation | Endpoint |
| --- | --- |
| Server/version | GET /api/0/info |
| Discover buckets | GET /api/0/buckets/ |
| Read metadata | GET /api/0/buckets/{encodedBucketId} |
| Retrieve events | GET /api/0/buckets/{encodedBucketId}/events?start={RFC3339}&end={RFC3339}&limit={n} |
| Count (optional diagnostic) | GET /api/0/buckets/{encodedBucketId}/events/count?start=...&end=... |
| Query (optional, after compatibility tests) | POST /api/0/query/ |
| Manual backup/import reference | GET /api/0/buckets/{encodedBucketId}/export |

The events API returns newest first. Timestamp is a timezone-aware RFC3339 instant; duration is seconds (fractional values possible). Negative limit requests unlimited results; do not make unbounded calls routinely. The bucket listing is a map keyed by bucket ID. Discover by metadata/type and explicitly select local sources, not by guessing a hostname suffix. Do not assume one browser bucket per device or one instance per machine. Browser and editor metadata can overlap window events.

| Type | Typical fields | MVP handling |
| --- | --- | --- |
| currentwindow | app, title; some versions also URL | Foreground application; title/URL discarded by default |
| afkstatus | status: afk / not-afk | Intersection with foreground windows |
| web.tab.current | url, title, audible, incognito | Domain enrichment of matching browser windows; private browsing excluded |
| app.editor.activity | file, project, language | Optional later; map local paths to user-approved aliases only |

Heartbeat merging can extend the duration of a previously returned event without changing its original start. A cursor based only on newest event timestamp misses these changes. Validate event identifiers, bounds, overlap and update behavior against installed server versions. Do not rely on undocumented pagination or a stable ID across server resets/imports. A missing bucket or empty time range does not imply the computer was off. Default AFK threshold is around three minutes; verify configured settings. A passive video can be classified as AFK. Audible is evidence of audio, not attention.

Local smoke test, from PowerShell (no credentials or real browsing output in issue logs):

```powershell
$base = 'http://127.0.0.1:5600/api/0'
Invoke-RestMethod "$base/info"
$buckets = Invoke-RestMethod "$base/buckets/"
$buckets.PSObject.Properties | ForEach-Object {
  [PSCustomObject]@{ Type = $_.Value.type; Client = $_.Value.client }
}
```

Source references (read 2026-12-09):
- [REST API](https://docs.activitywatch.net/en/latest/api/rest.html)
- [Data model and event types](https://docs.activitywatch.net/en/latest/buckets-and-events.html)
- [Watchers](https://docs.activitywatch.net/en/latest/watchers.html)
- [Browser extension upstream](https://github.com/ActivityWatch/aw-watcher-web)
- [Getting started / autostart](https://docs.activitywatch.net/en/latest/getting-started.html)
- [Security and authentication](https://docs.activitywatch.net/en/latest/security.html)
- [Working with ActivityWatch data](https://docs.activitywatch.net/en/latest/examples/working-with-data.html)
- [Microsoft Task Scheduler logon trigger](https://learn.microsoft.com/en-us/windows/win32/taskschd/starting-an-executable-when-a-user-logs-on)
- [Windows data protection](https://learn.microsoft.com/windows/uwp/security/data-protection)

These document upstream capabilities; exact behavior on the target Windows installs has not been tested.

## 3. Windows bridge and enrollment

Suggested directory `agents/digital-activity/` (new; not the existing Boostcamp worker). Deliver a reproducible, versioned portable agent, install/uninstall scripts and README. First install manually by the account owner:

1. Install ActivityWatch and enable its own autostart. Install the matching browser extension (Edge/Chrome/Firefox) if desired; test local events. Disable incognito collection in the extension and do not grant private-window access. Explain that upstream may keep titles/full URLs locally even when dacho.me does not.
2. In dacho.me Settings > Digital Activity, create a named device (e.g. Desktop or Laptop). Present a high-entropy, one-time-displayed device credential, paste interactively into bridge enrollment. No secret in CLI args, Git, screenshots, config plaintext, or URL. Store token with Windows user-scoped DPAPI or Credential Manager; separate optional ActivityWatch token. Restrict local state directory ACL to current OS user. Use opaque persisted device ID; never use computer name as identity.
3. Start bridge manually, test connection, select local window/AFK buckets and optionally browser buckets. Show which data will be sent with a local preview; require explicit opt-in before first upload/backfill.
4. Register a per-user Windows Task Scheduler logon task with restart-on-failure, delayed start, single-instance lock, no elevation, allow running on battery. Only run for the enrolling Windows user; not a system service. Task invokes packaged agent with no secret args. Provide visible status/shortcut/CLI with status, pause, resume, sync-now and uninstall. Pause stops uploads and clears pending work where requested; explain ActivityWatch collection is separate and can be stopped via its own UI. Make pause durable, not bypassed by restart. Device revocation stops ingestion server-side.
5. Poll every 60s by default; upload small batches every 5 minutes (configurable). Do not prevent sleep or wake the computer to sync. Catch up after wake/logon and network outage with backoff and jitter; handle time changes in UTC. No remotely issued shell commands, remote plugin execution, unsolicited updater or listener.

Local API must remain loopback-only. Do not reverse-proxy/expose port 5600, open LAN firewall, poll from the VPS or use PWA CORS workarounds. The upstream API is unauthenticated by default; newer Rust versions support optional bearer authentication but watchers may not support it. On shared/multi-user PCs, do not enable collection until access isolation is verified; mere hostname/port selection is not an access boundary. Bridge requests only to validated loopback AW and explicitly configured HTTPS dacho.me endpoint, with certificate verification, no cross-origin redirects, and strict timeouts. Never send local AW token remotely.

## 4. Sync design: deterministic, replaceable UTC partitions

Use normalized sanitized intervals grouped by device, stream and fixed UTC hour. Keep AFK, window, browser and optional editor streams separate. Use half-open [start,end), integer epoch milliseconds internally; preserve upstream source timestamp/duration locally for validation. No raw titles/URLs/paths sent by default.

Proposed protocol: replace complete bounded stream/hour snapshots, rather than append-only events or a timestamp-only cursor. This avoids duplicate and stale heartbeat intervals. Do not send a replacement unless the read for that stream/hour was complete. A stream missing/errored is different from a successful empty read. For boundary-overlapping events, use a verified overlap-aware query (or fetch predecessor plus all events starting in the partition; prove coverage for long intervals); clip exactly to UTC hour. Test both servers for start/end semantics, predecessor retrieval, truncation and mutable current event. Fail closed if unable to prove coverage. Use bounded chunks and adaptively subdivide reads that reach a limit; include crossing intervals and de-duplicate before clipping. Never truncate silently.

Example event becoming 4h long: as new heartbeats extend it, re-read each affected hour by overlap semantics. Refresh current and recent closed hours every sync; maintain per-stream dirty-hour state for changes, including earlier hour when a mutable event changes. Suggested automatic reconciliation: recent 48h, plus rolling re-read of prior seven days in bounded daily work, explicit manual historical reconciliation for older changes. Initial optional backfill 30 days, explicit user-approved range; don't assume old data exists. Queue each hour revision durably before sending, assign monotonic revision per device/stream/hour; send latest desired snapshot until acknowledged. Persist revision counter, queue and cursor transactionally. A reset/reinstall that loses state enrolls a new device or performs explicit server-approved generation reset; never reuse sequence silently. Do not upload periods deleted on dacho.me; local deletion and remote deletion are separate user operations.

```json
{
  "schemaVersion": 1,
  "partitions": [
    {
      "stream": "window",
      "hourStart": "2026-12-09T08:00:00Z",
      "revision": 3,
      "observedThrough": "2026-12-09T09:00:00Z",
      "intervals": [
        {
          "start": "2026-12-09T08:05:00Z",
          "end": "2026-12-09T08:15:12Z",
          "app": "code.exe"
        }
      ]
    }
  ]
}
```

Stream variants: window {app, optional approved alias}; afk {status}; browser {browserApp, domain}; editor {projectAlias, optional language} only in a later opt-in phase. Use strict discriminated schemas, no arbitrary upstream data object. Hour-aligned partition may be partially observed; use observedThrough and stream health/coverage rather than implying full-hour monitoring. Empty complete query can return zero intervals; do not synthesize coverage from the query itself. Zero-duration events do not contribute time. Validate UTC instants, finite nonnegative durations, time bounds, allowed field length, max future skew, ownership, retention and payload bounds. Treat malformed records as explicit diagnostics, not silent full-snapshot replacement.

Response per partition: accepted / duplicate / stale / permanently rejected, current revision and bounded error code; same revision + different payload hash is a conflict. Commit replacement, revision and invalidation atomically. Use a single device writer and per-partition monotonic version; replay older versions must never undo a newer one. Track revisions for successful empty partitions too. Retry 429/5xx/network, honor Retry-After; on 401/403 stop and surface enrollment/revocation. Permanent invalid input should not block unrelated partitions. Retry response loss without duplicate rows. Acknowledge only committed revisions. Limit queue size by bytes/age, warn on overflow rather than drop without notice. Keep local secrets/raw URLs out of logs and crash reports. Acknowledged local queue payloads may be purged.

## 5. Privacy controls

Default payload includes app identifier (basename/normalized label, not executable path), AFK status, HTTP(S) hostname only. Do not send window/tab titles, URL path, query, fragment, userinfo, local file URL or raw editor paths. Domain policy configurable per device/account: disabled / hostname / registrable domain (use tested public-suffix parser, not last-two-label heuristic). Exclude localhost/private-network hosts by default; map sensitive custom sites to user labels or suppress entirely. Strip or reject unknown fields server-side as defense-in-depth; server cannot retroactively sanitize what was already transmitted. Browser private events must not contribute domains; if incognito status is missing or browser source cannot be reliably mapped, do not enrich. Match browser application identity; use app-only fallback rather than incorrectly linking unrelated browser events. Unknown apps/URLs can contain identifiers; provide local app allow/block rules and aliasing. Blocklisted intervals can be represented as generic private activity only if explicitly enabled; never retain the identity. Policy changes require queue re-sanitization or purge before resuming; server provides explicit delete options for previously uploaded data.

Device token is random >=256 bits, stored hashed server-side, write-only scoped to single device and module; rotate/revoke like Places. Never accept userId from a device request. Account owner alone can view, export and delete. Use existing HTTPS/private host, session authorization for UI, no cross-account admin browsing by default, no public sharing. Include digital activity in account deletion/export and backups; document backup retention. Deletion tombstones per device/time range prevent offline replays resurrecting deleted history; clip replacement against tombstones transactionally. Default retention proposal 365 days for sanitized intervals (editable, enforce server-side); purge derived rollups or recompute when source is deleted. Explain upstream local data and backup deletion separately.

## 6. PostgreSQL domain and API proposal

Review final PG migration architecture before choosing migrations/DB client. Schema `digital_activity` (or repository conventions) separate from `activity` movement data. Suggested tables:

- devices: id UUID, owner_id FK, label, credential_hash, created_at, revoked_at, last_contact_at, last_success_at, agent_version, source_version, enabled streams, privacy config version.
- partitions: owner_id, device_id, stream, hour_start timestamptz, revision bigint, payload_hash, observed_through, received_at; composite unique key and owner-aware device FK.
- intervals: owner_id, device_id, stream, hour_start, ordinal, start_at/end_at timestamptz, typed sanitized fields, category-independent original sanitized app/domain labels; FK to partition, checked half-open bounds and positive interval duration.
- category_rules: owner_id, priority, match kind, normalized pattern, label/category, enabled; exact app/domain first, domain suffix with dot boundary, deterministic ordered precedence; no unbounded user-supplied regex.
- deleted_ranges / settings / bounded diagnostics: owner-aware retention, timezone, tombstone ranges, sync health; future rollup table keyed by account/date/timezone and rule version.

Indexes for owner/device/time and owner/start; enforce ownership in every read and transaction including child relationships. Add materialized rollups only after profiling; initial server-side interval sweep + bounded date queries. Derive local days from UTC with IANA timezone; no hardcoded 24h day on DST transitions. Recompute affected local dates when partitions/categories/timezone change. Keep category rules editable without mutating source evidence.

Proposed endpoints (mount under existing API prefix, verify routing conventions):
- POST /digital-activity/ingest — device bearer, bounded batches, per-partition acknowledgments, rate limits and max body size (initial 1 MiB / 24 partitions / bounded intervals; tune after fixtures). TLS only.
- GET/POST /digital-activity/devices; POST /devices/:id/rotate; DELETE /devices/:id (revoke, explicit separate erase); GET /config; PUT /settings — account session/module permission.
- GET /digital-activity/overview?from=...&to=...&device=...; GET /timeline; GET /apps; GET /domains; GET/PUT /rules; GET /diagnostics; GET /export; DELETE /history — account-scoped, bounded date ranges, no-store.
- Ingest and session endpoints use separate auth paths, follow Places host checks; don't expose under public page host. Include authorization flags in invitations/account settings/navigation and tests, account export/delete, feature disabled default. Avoid extending MCP until explicitly requested, then prefer aggregate read tools with dedicated scopes.

## 7. Interval analytics (the important part)

1. Intersect foreground windows with observed not-afk spans on the same device. Keep unknown AFK coverage distinct from confirmed active or AFK; never count a missing watcher as zero active time or as active. Optional metric foreground observed time independent of AFK.
2. Split window spans on AFK, web and local-day boundaries. Browser events enrich only matching browser foreground spans; never sum browser minutes on top of application minutes. Multiple ambiguous browser sources => generic browser app; private/filtered domain stays unknown/private. Editor enrichment similarly scoped to the matching IDE foreground. Conflicting window/AFK events => deterministic source selection or unknown, never double-count.
3. No carry-forward over unexplained gaps or extrapolated offline intervals. Do not label AFK as sleep or offline as powered off. Screen lock/power events and passive media are separate optional future collectors; not inferred from AFK alone.
4. Per-device active time = union of eligible spans. Across devices expose both device-time sum and unique active wall-clock time (union). For merged app/category rankings use explicit deterministic overlap handling (e.g. overlapping different activities -> concurrent/ambiguous bucket); do not arbitrarily claim primary device. Totals and denominators must reconcile. Device sum may exceed day length; union may not exceed local day length.
5. Classify spans using owner-editable labels (Development, AI, Education, Gaming, Communication, Media, Other/Uncategorized). Keep labels descriptive, not normative. Context switches = changes of normalized foreground identity within observed active stretches; ignore duplicate heartbeats, partition splits and gaps; report methodology. Sessions: optionally merge same identity across short gaps (e.g. 30s) for presentation only, never add unobserved gap time.
6. Coverage UI: separate AFK, foreground, missing intervals and last synced; report category/app shares only over clearly defined observed active denominator. Don't claim second-level precision beyond source polling cadence.

Future cross-domain queries: Digital Activity x Places via temporal interval intersection (same account only; preserve uncertain visit boundaries), sleep timing if measured sleep exists, school/home comparisons, AI prompt counts vs time spent, repo/project aliases, long-term gaming trends. Foreground IDE/AI website is not autonomous Codex run time. Actual Codex execution needs a separate explicit job event source; no inferred background duration.

## 8. Vue UX

Follow existing Vue 3/TypeScript/Vite and shared components/theme; no new chart framework solely for this. Desktop and mobile:
- Overview: local date/range, device selector, unique active time, device sum (separately), AFK/unknown, sessions/switches; 24h/23h/25h timeline with device lanes and hover/tap showing exact observed start/end, app/domain alias and source/coverage.
- Rankings: apps, domains and category distribution; drill down to sanitized intervals, no raw titles. Weekly view as daily bars or heatmap, not seven stacked full day timelines; accessible keyboard/touch interactions and textual legend.
- Settings: enrollment walkthrough, pause/revoke/delete, per-device browser opt-in, local filter settings/preview guidance, retention, timezone and categories. Distinguish stale sync, watcher missing, offline/unknown, revoked. Provide export and deletion with clear source-vs-remote behavior.
- Empty states for no enrolled device, missing AFK, missing browser extension and first sync. No synthetic demo values in real UI.

## 9. Implementation phases and acceptance

| Phase | Deliverable | Gate |
| --- | --- | --- |
| 0 — local spike | Install AW on one own Windows PC; capture window/AFK/browser fixtures sanitized before committing. Test Python/Rust API semantics, browser matching, long merged heartbeats, cross-hour retrieval and source resets. | Compare with AW UI for a known session; prove interval completeness. |
| 1 — bridge | Versioned agent, explicit enrollment/local privacy preview, durable partition queue, scheduled task, manual sync, diagnostics and packaging. Develop against mock ingestion server. | Restart/offline/catch-up; no secret/raw title or full URL in network/logs; stop/uninstall works. |
| 2 — PG ingestion | Separate permission and migrations, device lifecycle, typed transactional snapshot API, bounded queries/deletion/export. After PG foundation. | Auth isolation, replay idempotency, stale revisions, retention/tombstone tests. |
| 3 — analytics | Interval engine, AFK intersection, browser enrichment, multi-device union, local-day/DST aggregation. | Deterministic fixtures; no double counting; coverage explicit. |
| 4 — UI/pilot | Dashboard and Settings, browser/desktop tests, pilot on Desktop then Laptop, reconcile several days against local AW. | Usable on phone/desktop, two-device overlap verified; rollout behind opt-in. |
| 5 — later | Optional editor aliases, richer classification, unified timeline/cross-domain analytics. | Evidence of value; explicit privacy scope. |

Test cases: event duration grows across several hours; repeated retry after lost acknowledgment; delayed older revision; empty revision replaces old rows; missing stream doesn't erase prior data; duplicate/reordered or overlapping events; long AFK and long running app; source reinstall/hostname rename; offline for >24h; sleep/resume; clock skew; DST spring/fall; Chromium/Firefox simultaneous buckets and private tabs; full URLs with tokens/userinfo, executable paths, unicode, oversized strings and malformed data; bad/rotated token, tenant A/B, permission disabled, deletion concurrent with retry, retention, account export/deletion; two devices active at once; no AFK or browser watcher. Use synthetic fixtures only in public Git.

Run repo-standard server/client check and tests for implemented phases (see package scripts), add bridge unit/integration and Windows packaging smoke tests. Benchmark real event sizes before selecting data limits/rollups. Do not change deployment pipeline solely for documentation; use existing docs-only CI behavior. No live credentials or private activity dumps in commits. Document actual tested AW versions, known limitations, and resulting schema/API deviations here when implementing.

## 10. Codex handoff

Start with phase 0, not full UI. Read this spec, migration roadmap, Places device auth and existing movement Activity contracts. Inspect the current repository again (paths and DB infrastructure may have changed). Write a short evidence note with verified API behavior and fixture schema; implement a thin vertical slice with mock ingestion before committing to packaging and storage. Treat all endpoint names, cadence, retention and module flag names in this document as proposed defaults, not existing contracts. Keep phases independently testable and commits small. Enable collection only after explicit owner enrollment on each device. The upstream app can collect locally before bridge enrollment.


## 11. Implementation checkpoint — 2026-12-10

- **Bridge.** Version 1.0.1 is packaged as a Windows executable with PowerShell install and uninstall scripts. Both ActivityWatch v0.14.3 server implementations passed loopback overlap queries with synthetic events. Windows CI passed the packaging, PowerShell and user-scoped DPAPI checks. The bridge keeps its pending transport queue locally. The server persists activity in PostgreSQL. [Installation guide](../agents/digital-activity/README.md), [Windows package](https://github.com/api0404/dacho-me/actions/runs/48545277315/artifacts/16404628749)
- **API.** The private host serves `/api/digital-activity/{ingest,device-status,config,devices,overview,rules,settings,export,history}`, with token rotation, privacy updates and revocation per device. Overview accepts at most 31 local days, export clips events to the requested local dates within a bounded range and row count, and deletion accepts at most 365 days and removes intersecting whole UTC-hour partitions. The module defaults to disabled for ordinary accounts. Device enrollment requires explicit consent, including for administrators.
- **Deployment.** Before migration on the VPS, a consistent protected local backup of PostgreSQL, managed files and configuration was restored and checked in isolation. The existing runner applied 0018 and 0019. Runtime privileges permit schema usage and table data access with schema creation denied. The owner directed proceeding for this release while [02A](roadmap/02a-off-host-backups.md) remains open. Validated commit `d9a2772` was deployed with the existing release workflow. The public endpoint `/api/health`, schema version, six existing trackers and the full synthetic Digital Activity lifecycle passed verification. [Release CI](https://github.com/api0404/dacho-me/actions/runs/48545277357), [production deployment](https://github.com/api0404/dacho-me/actions/runs/48545865542)
- **Analytics and UI.** More → Digital Activity shows day and week, application/domain/category rankings, per-device coverage, unique and summed time, privacy controls and rule editing. Windows physical installation, actual watcher behavior through restarts and standby, and a two-device comparison against known sessions remain open. MCP read tools, editor labels, project tracking and a Home card are outside the deployed scope. [Bridge acceptance](roadmap/05-digital-activity-bridge.md#checkpoint--2026-12-10), [ingestion acceptance](roadmap/06-digital-activity-ingestion.md#checkpoint--2026-12-10), [analytics acceptance](roadmap/07-digital-activity-analytics-ui.md#checkpoint--2026-12-10)
