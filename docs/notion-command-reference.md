# Notion Command Inbox — native MCP transport

The Command Inbox is a transport for the shared tracker MCP toolset. There is one tool catalog, one schema per tool and one implementation of each handler. Native MCP exposes this catalog through its OAuth endpoint; the private Notion inbox uses its enabled account and module grants, with additional consent for sensitive reads. PostgreSQL is authoritative. Synchronized projections are removed in the current source candidate, not yet in production. Use the Command Inbox as the sole supported assistant transport regardless. See [current status](current-status.md).

## Submit and read results

Create a page in the configured Command Inbox with Name (descriptive title), Arguments (JSON as rich text) and Submitted checked. All tools, including writes, use the same envelope:

```json
{"action":"log_nutrition","requestId":"b3891e75-bfb0-453b-8c11-2b6474783f37","input":{"day":"2026-12-10","items":[{"requestId":"b2891e75-bfb0-453b-8c11-2b6474783f37","foodId":"a2891e75-bfb0-453b-8c11-2b6474783f37","quantity":{"value":100,"unit":"ml","estimated":true}}]}}
```

The example UUIDs and date are illustrative; replace them. Use the actual food ID returned by search_nutrition_foods. For an unknown food, supply newFood instead of foodId, using the native profile (source: label, reference or estimate; macros per 100 g/ml by default). The new food and its first entry are created in one transaction. Use explicit dates and preserve the original quantity units and estimate status.

Fetch the exact command page until Result is populated. Concatenate its rich-text segments before JSON parsing. When an exact page fetch renders the property as Notion-flavored Markdown, undo that Markdown escaping once before parsing the JSON. The envelope is {"status":"success","tool":"log_nutrition","data":{...}} or {"status":"error","message":"..."}. The successful tool response uses the native result shape. In a batch, status success means the tool completed, not that every item succeeded. Inspect data.results and any other per-item outcomes. Each successful log_nutrition item contains entry with ID, revision and historical portion macros; data.balances contains the updated day balances, effective targets, targetSource and signed remaining amounts. Negative remaining means over target. The same balances are available on the native MCP endpoint.

Use a new outer requestId for every new command. Reuse the same outer UUID and identical arguments to retrieve a lost receipt. Use a distinct inner requestId per write item wherever required by the tool schema. Never retry a confirmed success under a new ID. Native batches can report partial success; do not rebook successful items. For a fresh query, use a new outer UUID. Boostcamp launch uses the outer UUID as its native requestId; query its status with a new UUID for each poll.

There is deliberately no legacy flat command format or compatibility dispatcher. Previously completed test receipts can remain in their historical format; do not resubmit them. For all new actions, use the shared native MCP tool names and nested input.

## Discover tools and schemas

```json
{"action":"describe_tools","requestId":"b3891e75-bfb0-453b-8c11-2b6474783f37","input":{"names":["log_nutrition","get_nutrition","correct_nutrition_entries"]}}
```

Omit names to list the currently available tools and descriptions. Specify names to retrieve the current input JSON schemas generated from the same Zod registrations as native MCP. No query_data_sources calls are required.

| Family | Native tool names |
| --- | --- |
| Nutrition | search_nutrition_foods, search_reference_foods, get_nutrition, get_nutrients, log_nutrition, save_nutrition_food, set_food_components, set_food_nutrients, correct_nutrition_entries, set_nutrition_day_status, set_nutrition_targets, get_meals, suggest_meals, save_meal, log_meal |
| Training | get_exercise_progress, get_training_overview, list_training_sessions, get_training_session, search_training_exercises, get_training_program, start_boostcamp_sync, get_boostcamp_sync |
| Analytics | get_data_inventory, get_daily_brief, get_body, get_timeseries, compare_periods, get_goals, get_tracker_status, get_movement, get_sleep; describe_metrics, explain_metric, query_metrics, correlate_metrics, discover_insights |
| Sleep | confirm_sleep (separate permission, not granted by default) |
| Body writes | log_body_measurements, correct_body_measurements |
| Goal writes | save_goal, save_milestone, remove_goal_or_milestone |
| Places | get_places_overview, get_time_distribution, get_mobility_summary, list_zones |
| Gym | get_gym_forecast, get_gym_occupancy_history, get_gym_readings, get_gym_model_evaluation |
| Digital Activity | get_digital_activity, get_digital_activity_breakdown |

Corrections require current canonical IDs and revisions. Use correct_nutrition_entries or correct_body_measurements for targeted deletion, only with explicit user intent. Milestone deletion requires the native preview and confirmation. No arbitrary SQL, file sharing, raw GPS or raw device event tools are available through this tracker inbox.

## Authorization and transport limits

The server and account must enable the private inbox. In Settings → Notion → Permissions, the account owner manages read/write scopes for each module, including Places, Digital Activity and Journal. Effective access is the intersection of selected scopes and current account module grants. No synchronized tables are required. Permissions bind to the provisioned inbox; new inboxes start with ordinary tracker scopes only. Existing connections retain legacy environment-based consent until their owner first saves a policy. Saving replaces that legacy policy and invalidates earlier transport receipt replays; never rebook an uncertain write under a new ID. Private notes are omitted from all results through Notion, except that `log_nutrition` repeats the notes sent with the command. The native MCP endpoint requires OAuth scopes; the gym and digital scopes are occupancy:read and digital:summary and require a new grant. Existing clients retain their original scope permissions.

Whole-response snapshots are saved in PostgreSQL for the inbox. An authorization change prevents replay of a receipt under a broader prior grant. Discovery is live. The Boostcamp launch uses its own durable request handling and is not wrapped in a snapshot transaction. Results over 80,000 UTF-16 code units or 280,000 UTF-8 bytes are rejected; narrow dates, limits or offsets. The webhook, direct-page scheduling and fallback transport are unchanged.

See [native MCP reference](mcp-connector.md) and [webhook setup](notion-webhooks.md).

## Explicit historical macro correction (candidate)

`correct_nutrition_entries` accepts `refreshMacros: true` on an update item. With the current entry ID and revision, it recomputes only that entry's nutrient snapshot from the current catalog profile and stored base quantity, retaining identity, creation/consumption time, original measurement and notes. If a quantity is also supplied, it uses that explicit amount. A compatible unit and complete profile are required. No implicit mass/volume conversion or retroactive catalog-wide update. Ordinary corrections still preserve the historical nutrient basis. This flag is available after the corresponding release; use discovery to verify it. The shared REST PATCH accepts the same boolean.

```json
{"action":"correct_nutrition_entries","requestId":"b3891e75-bfb0-453b-8c11-2b6474783f37","input":{"items":[{"action":"update","requestId":"b2891e75-bfb0-453b-8c11-2b6474783f37","entryId":"a2891e75-bfb0-453b-8c11-2b6474783f37","revision":"<current revision>","refreshMacros":true}]}}
```

## Command diagnostics and retention

New inboxes include optional operational properties. Existing inboxes can be upgraded additively in Settings → Notion → Advanced → Update inbox properties. Core Name, Arguments, Submitted and Result remain unchanged. The backend sets Status (Success, Partial, Error), Kind (Read, Write, Unknown), Action, Request ID, Processed at, Execution ms, Trigger, Attempts, Result bytes, Error code, Replay and Server version (production staged commit; absent locally) in the normal result acknowledgement. Created at is Notion-managed. Submitted=true always denotes a pending submission regardless of a previous Status; a blank Result with Submitted=false is a draft. Partial means an item returned ok=false. Execution time excludes Notion I/O. Replay denotes an actual outer receipt replay.

A tool-specific server error leaves the row pending for up to two retries, after at least 20 and 40 seconds. Other commands can run during those waits. After the final failure the worker writes an error receipt and clears Submitted. If publishing that terminal receipt fails, the worker retries the acknowledgement without rerunning the tool. To retry an unchanged write after reviewing the failure, submit a new row with the original request ID and arguments so any committed receipt is reused. A failed `deploy_release` skips automatic execution retries. Use `get_deployment_status` or GitHub Actions to check the outcome before requesting a fresh approval. Inbox-wide Notion failures and rate limits continue to defer processing for the account.

The account-scoped diagnostics view reports seven-day attempt totals, execution percentiles, acknowledgement median, tool/day/hour breakdown, error codes, webhook dispatches, replays, scheduler state and rate-limit failures. It does not record payload bodies or credentials. Remote acknowledgement failure counts as an unacknowledged attempt, not a canonical write failure. Native tracker callbacks for connected accounts are separately measured and compared by tool. Native callback timing excludes SDK validation; Notion execution includes transport receipt handling. Neither is end-to-end client latency.

Automatic Notion Trash is opt-in. Suggested retention: successful reads 1 day, writes 7 days, errors/partial 30 days. Only commands acknowledged by this release whose current Submitted flag is false and exact Arguments/Result hashes still match are eligible. Existing rows without recorded acknowledgements are not touched. Cleanup is bounded to ten rows per pass, with a 15-minute continuation if full and daily rechecks of changed rows; never reuse an old page for a new command while cleanup is running (Notion has no compare-and-swap for page trash). PostgreSQL receipts and tracker data are not removed. Diagnostic attempts are retained for 365 days while the connection processes commands, with a short grace period for unresolved remote cleanup. Disconnecting removes local connection diagnostics but not Notion pages or canonical receipts.

## Public Pages

The shared native MCP toolset exposes `list_public_pages`, `get_public_page`, `create_public_page`, `update_public_page`, `publish_public_page`, `unpublish_public_page`, `edit_page_blocks` and `list_page_assets`. For the private Notion inbox, enable Public Pages read and write in Settings → Notion → Permissions. Publication and live edits require the separate Publish permission. Neither is enabled implicitly by tracker access. No server restart is required. Native MCP uses optional `pages:read`, `pages:write`, `pages:publish` OAuth scopes; reconnect to grant them.

Discover each tool with `describe_tools` before calling it. Create a draft with input `{"page":{"name":"Example","bio":"","links":[],"featured":[]}}`. The outer command requestId is injected into the write tool. Drafts have no public URL and indexing defaults to false. Read the exact page and current revision before editing or publishing. Use `expectedRevision` from the last read. Publishing requires `slug` and `confirm:true`; unpublishing requires `confirm:true`; a live edit requires `confirmLive:true` and publication permission. Obtain explicit user approval of the exact public change first. Unpublishing preserves content and releases its address; the homepage cannot be unpublished. Browser users can save private working revisions or explicitly publish. Page image uploads remain in the browser; `list_page_assets` discovers image IDs for blocks. Do not copy private tracker data into a public page without explicit approval.

## Public Pages V2

See the [typed page and publication guide](public-pages-v2.md). Use `describe_tools` for `create_public_page`, `update_public_page`, `edit_page_blocks` and `list_page_assets`. Private working edits to live pages use `saveAsDraft: true`; block edits always save privately. Publish the reviewed revision separately.

## Semantic Analytics

See [Semantic Analytics](semantic-analytics.md) for the initial cross-domain query and correlation contracts. The initial implementation is in the released baseline. Discover account-authorized tools with `describe_tools`. See [current status](current-status.md).

The `discover_insights` read tool is included in the initial 12D implementation. Discover its current schema and supported metrics through tool discovery; see [Semantic Analytics](semantic-analytics.md).


### Context detail (Places and Digital Activity)

Detailed history is opt-in. Existing summary grants and legacy Notion environment grants do not imply either new detail scope. Native MCP clients must authorize the new scope; Notion users select the corresponding permission in the command-inbox settings. Both use the same tool catalog and account-scoped data sources.

| Tool | Scope | Result |
| --- | --- | --- |
| `get_places_timeline` | `places:detail` | Chronological known zones, municipalities, movement, uncertainty and reconstruction; up to 7 days |
| `list_place_visits` | `places:detail` | Named visits with timestamps, duration and evidence, optional zone/category filter; up to 31 days |
| `list_place_journeys` | `places:detail` | Reconstructed journeys between named zones, commute flag and common routes; up to 31 days |
| `get_place_routines` | `places:detail` | Typical confirmed arrival/departure and frequent routes; up to 31 days |
| `get_digital_activity_timeline` | `digital:detail` | AFK-aware app/hostname intervals, optionally filtered by state; up to 7 days |
| `get_digital_focus_blocks` | `digital:detail` | Active blocks, configurable short gaps (0–15 minutes), top apps/domains/categories, switches; one day |
| `get_digital_activity_by_visit` | both detail scopes | Digital activity intersected with individual named visits, unique active time and device-time rankings; one day |

Supply explicit inclusive local dates (`from`, `to`) or `day` as indicated. Timestamps are ISO UTC; results include their local timezone. List results use `limit` / `offset` and return `nextOffset`. No raw GPS coordinates, device identifiers, window titles, full URLs, or content are returned. Identical digital labels are unioned across devices; different labels can overlap. Unique active time is deduplicated and rankings are device-time. Focus blocks describe observed device activity, not measured concentration. Unknown location and missing digital coverage are not evidence of absence; visit-level unique active time is null without overlapping observations. Journey endpoints and times may be reconstructed rather than directly observed.


### Digital Activity rule management

- `list_digital_activity_rules` (requires `digital:summary` or `digital:settings`): returns the ordered rules and category labels, including built-in fallbacks. Results are paginated (`limit` 1–100, default 100, and `offset`; the response has `total` and `nextOffset`) and accept an exact `category` filter.
- `upsert_digital_activity_rules` (requires explicitly granted `digital:settings`): atomically creates or updates rules by kind and pattern. Input is `{"rules":[{"kind":"domain","pattern":"chatgpt.com","category":"AI Interaction"}]}`. App, exact domain and domain suffix rules are supported. A new category label is created by assigning it to a rule; there is no separate category table. Supplied rules move to the front in input order; unrelated rules retain their order. Exact matches take precedence over suffix matches. A batch accepts up to 100 rules and an account up to 1000; duplicate input keys and larger totals are rejected. The response contains only the supplied rules, the account's `total` and all category labels. Historical reports use the current rules without rewriting observations.

For Notion, enable **Manage category rules** in the account's Command Inbox permissions. Existing read-only and legacy grants do not authorize writes. For native MCP, reconnect with `digital:settings` consent.


## Physical activity (PR #27 implementation candidate)

Existing Activity access is still the compatibility grant named boostcamp; an actual connected Boostcamp account is not required. Enable the dedicated Physical activity permissions in the private Command Inbox. Neither scope is granted by default or by legacy environment consent:

| Scope | Tools |
| --- | --- |
| `physical-activity:read` | `list_activity_sessions`, `get_ski_activity` |
| `physical-activity:write` | `create_activity_session` |

A manual activity requires sport, local day and a UUID requestId. Optional durationSeconds, start/end with IANA timezone, location, notes and RPE (0–10). Unknown durations remain null. Ski records contain provider estimates and graph evidence; multiple records can describe one canonical session. Do not treat them as GPS or sum overlapping records. Skiline connection and file import are browser-only. See [roadmap 13](roadmap/13-provider-adapters-and-physical-activity.md) for pending verification.

### Vitals

Use `get_body` to discover available measurement types and units. Log systolic and diastolic pressure together as a single `measurements` item with the keys `Systolic blood pressure (mmHg)` and `Diastolic blood pressure (mmHg)`. Optionally include `Heart rate (bpm)`, local measurement time, and notes describing the measurement context. Correct existing readings by ID and revision. Home and clinical measurements remain distinct sessions; summary averages are descriptive, not diagnostic.

## Account, device workspace and configuration tools

New settings permissions are explicitly opt-in for both native MCP and Notion. Existing grants are not widened. Reconnect or select the new permission in the private Command Inbox settings.

| Scope | Tools |
| --- | --- |
| `physical-activity:settings` (Places and Activity modules required) | `list_place_activity_rules`, `upsert_place_activity_rule`, `delete_place_activity_rule`, `list_activity_suggestions`, `decide_activity_suggestion` |
| `places:settings` | `list_place_zones`, `list_place_categories`, `save_place_category`, `create_place_zone`, `update_place_zone`, `delete_place_zone`, `get_places_settings`, `update_places_settings` |
| `digital:settings` | Existing list/upsert tools plus `delete_digital_activity_rules`, `rename_digital_activity_category` |
| `occupancy:settings` | `get_occupancy_preferences`, `set_occupancy_preferences`, `set_preferred_bedtime` |
| `training:settings` | `get_boostcamp_schedule`, `set_boostcamp_schedule` |
| `account:settings` | `get_account_preferences`, `update_account_preferences` |
| `integrations:read` | `list_integrations` (non-secret, module-filtered statuses) |
| `integrations:sync` | `start_skiline_sync` |
| `workspace:settings` | `list_workspace_devices`, `get_home_layout`, `update_home_layout`, `rename_workspace_device` |

Read the current device ID and revision before modifying a layout. Every browser installation registers a random account-scoped ID when Home is opened; a desktop and a phone have independent dashboards even on the same account. Resizing does not switch profiles. Initial local layout is imported once, later changes synchronize to PostgreSQL. The browser retains local cache/drafts and checks server revisions before writes. Conflicting edits require an explicit reload. The account calendar and tracker data are shared, appearance remains local to the device. Never treat a device ID as an authentication credential.

Places rules generate suggestions after a closed visit, not an automatic activity. Confirm only an explicit suggestion key, with the user's approval. Zone deletion requires confirmation, and retention/deletion, credential management, pairing and permission changes remain browser workflows. Read-only Places summaries continue to omit coordinates; `places:settings` explicitly allows configured zone coordinates, not raw GPS history.

## Widget Studio (development channel)

Administrators can edit Nutrition source in Settings → Integrations → iOS Widgets → Widget Studio. Drafts are immutable snapshots with SHA-256 digests and optimistic channel revisions. Syntax validation compiles an async function body without executing it; never put tokens or secrets in source. Publishing an exact saved version updates only that account's opted-in development devices. Normal stable downloads remain bundled in the release. A separate Development loader requires device-token opt-in and explicit local consent; it fetches and verifies published source on each run, never executes cached remote code after failure or revocation, and shows an explicit failure state. Restore bundled stable by publishing a null versionId, or load and republish a prior immutable version. The hash detects corruption, not untrusted authorship.

Optional explicit admin-only OAuth and Notion permissions: `widgets:studio` (get_widget_studio, get_widget_version, validate_widget_source, save_widget_draft) and `widgets:publish` (publish_widget_development). Discover schemas, use exact expectedRevision and versionId, and obtain explicit approval before publication because code executes with local Scriptable privileges. Server never executes scripts. Legacy grants do not inherit these scopes. Physical Scriptable runtime acceptance remains open until tested.
