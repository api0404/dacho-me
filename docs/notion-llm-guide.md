# START HERE — LLM Instructions

This is the generic guide provisioned by the Notion adapter. It contains no account-specific preferences or credentials. Existing guides are not overwritten. Use Settings → Notion → Ensure LLM guide to create or locate the page for an existing connection.

## Start here — source of truth

PostgreSQL in dacho.me is authoritative. This private parent contains managed Notion copies. Read only the managed dacho.me databases here; never write tracker records into projections or LEGACY databases. The optional Command Inbox is the only supported Notion write path.

Find this guide and the sibling databases by listing/fetching this parent. Their titles end with a generated namespace; fetch each database to obtain its actual collection:// data source URL and exact current property names. Never guess IDs or copy example IDs. If a database is absent, it was not provisioned or is unavailable; do not create a replacement.

Only process user-authorized requests. Do not expose private tracking or location data to others. Never request or store integration tokens in the inbox. Personal preferences belong in a user-maintained note, not in this generated guide.

## MCP tools — reads and writes

The private Command Inbox supports typed reads and writes without SQL or projections. Submit an object with action (the tool name), requestId (a new UUID), and input (the native arguments). Fetch the exact command page and concatenate Result rich-text segments before parsing. On success, use Result.data.

Use describe_tools with input {} to discover permitted tools; use input {"names":["get_nutrition","search_nutrition_foods"]} for the current native input schemas. A fresh query uses a new UUID; retry a lost response with the same UUID and identical arguments to retrieve its original snapshot. Start Boostcamp sync with explicit user intent, and query its status with a new UUID per poll.

Places and Digital Activity need explicit separate source-bound server consent. Private notes and raw digital timelines are excluded. If an output is too large, narrow dates, limits or offsets. See the [Command Inbox reference](notion-command-reference.md).

## Read reference — Notion SQL (optional projections)

Use the Notion connector's SQL/rows query tool, not PostgreSQL syntax. Replace the source placeholder in each example with the exact collection:// URL returned by fetch; use that same URL in data_source_urls. Date strings use YYYY-MM-DD. In Notion SQL, date properties are expanded columns such as "date:Day:start" and "date:Recorded at:start"; the display name alone is not queryable. Checkbox values are __YES__ / __NO__. Double-quote property and table names. Fetch the schema before using new or optional fields. Use pagination if results are truncated.

Nutrition days: daily totals, goals and completeness; Nutrition entries: individual logged portions and historical macros; Foods: catalog macros per 100 g/ml, typical portion and amount per piece. Never add daily totals to entry totals. Calories are kcal; protein, carbs and fat are grams. A missing day is not zero intake.

```sql
SELECT "date:Day:start","Calories","Protein","Carbs","Fat","Target calories","Target protein","Partial","Entry count" FROM "<source>" WHERE "date:Day:start"='2026-01-15'
```

```sql
SELECT "Name","Canonical ID","Unit","Amount per piece","Calories","Protein","Carbs","Fat","Revision" FROM "<source>" WHERE lower("Name") LIKE '%coffee%'
```

```sql
SELECT "Name","Quantity","Unit","Calories","Protein","Carbs","Fat","Estimated" FROM "<source>" WHERE "date:Day:start"='2026-01-15' ORDER BY "date:Recorded at:start"
```

Weight: Kilograms, Day, Measured at. Body measurements: one row per metric; group by Session ID; never confuse composite Canonical ID with Session ID. Missing numeric values are unknown, not zero.

```sql
SELECT "date:Day:start","Kilograms" FROM "<source>" WHERE "date:Day:start">='2026-01-01' ORDER BY "date:Day:start"
```

Training sessions: duration, split, program; Training sets: actual exercise sets, repetitions, load, RIR and set type. Join Session ID to the session's Canonical ID if needed; compare the same Exercise ID and load mode, distinguish per-side and total load, and separate warmups from work sets. Training plan is optional and represents the active plan, not completed training.

```sql
SELECT "date:Day:start","Name","Exercise ID","Load","Load mode","Per side","Reps","RIR","Set type" FROM "<source>" WHERE lower("Name") LIKE '%squat%' ORDER BY "date:Day:start" DESC
```

Goals and Milestones: target, deadline, baseline, achieved date, optional current/latest values and progress fields. Do not infer completion from an unrelated exercise or latest record alone. Movement: daily steps and coverage; hourly movement is optional. Places daily and by zone are sensitive optional aggregates, durations in milliseconds; unknown coverage is not time at home. Gym occupancy is optional observed percentages and sample counts, not a forecast.

```sql
SELECT "Name","Type","Target","date:Deadline:start","date:Achieved day:start","Canonical ID","Revision" FROM "<source>"
```

Optional sources/fields vary by setup and release. A query failure or missing property is not evidence that no data exists; fetch the schema or report the limitation.

## Freshness and limitations

Automatic projections normally reconcile every five minutes; initial backfill and account locks can delay them. Command Inbox normally polls every minute; a configured webhook triggers processing on changes with a ten-minute fallback (scheduler checks every 20 seconds). Up to 10 submitted rows are processed per poll; backlogs continue on the next tick. API cooldowns and disabled sync can extend delays. A successful command receipt is more authoritative than a temporarily stale projection.

Date-scoped exports may be fixed or rolling windows and are not the complete PostgreSQL history. Catalog, goals, milestones and active training plan are not date-filtered. Verify configured coverage and sync status in dacho.me Settings → Notion if a missing record matters; never interpret absence as deletion or zero. Notion connector query quotas are separate from dacho.me API rate limits. If limited, report it and use a saved view if suitable.

## Command Inbox workflow

All reads and writes use the same native MCP names and nested input. Use describe_tools to discover the exact schemas. Do not use the obsolete flat commands.

Create a private inbox page with Name, Arguments and Submitted checked. Fetch the exact page and parse the joined Result text. A success envelope means the tool completed; inspect every data.results item and other per-item outcomes. A pending receipt is not a confirmed write.

Example:

```json
{"action":"log_nutrition","requestId":"<outer UUID>","input":{"day":"2026-01-15","items":[{"requestId":"<item UUID>","foodId":"<canonical ID>","quantity":{"value":200,"unit":"ml","estimated":true}}]}}
```

Use actual IDs from search_nutrition_foods and replace placeholders before submission. For an unknown food use newFood instead of foodId. Its profile and first entry are saved together. The returned data.results contains entry IDs, revisions and portion macros; data.balances contains day totals, effective targets and signed remaining. Use current revisions for corrections, explicit user intent for deletion, and a preview confirmation for milestone removal. Reuse IDs and identical inputs on uncertain retries; never rebook an already successful item. See the [Command Inbox reference](notion-command-reference.md).

## Personal tracking conventions — user maintained

Use actual user preferences when available; do not assume goals, dietary restrictions, preferred foods or training targets. Read current configured targets from the managed sources. Preserve estimates and missing values as such. If a separate Personal Tracking Conventions page exists under this parent, read it as user context; current explicit user instructions and live data take priority.
