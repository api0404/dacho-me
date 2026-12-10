# Notion Command Inbox reference

PostgreSQL is authoritative. Never edit projected rows to log or correct data. Create a row in the dedicated Command Inbox, set Name to a descriptive label, Arguments to a JSON object and Submitted to true. Read Result for the final outcome; a submitted row is not a confirmed write. On retry of an uncertain command use the same requestId and identical arguments. Never reuse a request ID for a different intent. Commands are gated by server flags, account consent and current module grants.

Every command requires action and requestId (a new UUID for each new intent). Dates are YYYY-MM-DD in Europe/Vienna. IDs and revisions come from managed projections; use Canonical ID except Body, which uses Session ID (the row's Canonical ID is composite). Use the latest Revision. Never use a Notion page ID instead of a canonical record ID.

## Nutrition

| Action | Required arguments (besides action/requestId) | Optional |
| --- | --- | --- |
| create_food | food | log |
| update_food | id, revision, full food profile | — |
| log_nutrition | foodId, day, quantity, unit | baseAmountPerUnit, estimated, consumedAt, notes |
| log_nutrition_batch | items (1–8 objects, each with its own requestId and log_nutrition arguments but no action) | — |
| correct_nutrition | id, revision | foodId, day, quantity, unit, baseAmountPerUnit, estimated, consumedAt, notes |
| delete_nutrition | id, revision, confirm: true | — |
| set_nutrition_day_status | day, complete (boolean) | — |
| set_nutrition_targets | at least one of kcal, protein, fat | other targets |

Food profile: name, unit (g or ml), macros {kcal,protein,carbs,fat} per 100 base units, source (Etikett, Standardwert, Schätzung); optional brand, category, notes, typical, amountPerPiece, favorite. Creation with optional log uses a single transaction; log requires day, quantity, optionally unit (defaults to food basis), baseAmountPerUnit, estimated, consumedAt and notes. Exact name/brand duplicates are rejected against canonical PostgreSQL and a unique match returns its ID in the error. Profile corrections do not rewrite historic entries. Batch logging is all-or-nothing and uses existing food IDs. Units: g, kg, ml, l, piece, serving. Piece uses the stored conversion or explicit baseAmountPerUnit; serving requires an explicit conversion. Mass/volume cannot be mixed without a conversion into the food's basis. Food replacement requires a quantity. consumedAt is an ISO 8601 timestamp with timezone; omit unknown times. Moving an entry to another day clears the old time unless explicitly supplied. Set estimated for estimated amounts. Carbs are calculated from energy, protein and fat targets.

Example:
```json
{"action":"log_nutrition","requestId":"b3891e75-bfb0-453b-8c11-2b6474783f37","foodId":"b2891e75-bfb0-453b-8c11-2b6474783f37","day":"2026-12-10","quantity":2,"unit":"piece","baseAmountPerUnit":100,"estimated":true}
```

### Single-entry nutrition receipt

A new successful `log_nutrition` command returns `status: "success"`, the existing top-level `id`, and two objects:

- `entry` is the canonical saved entry. It includes the ID and revision, food, day and timestamps, base quantity and unit, original `loggedQuantity`, estimate information and the saved `macros` for the actual portion.
- `balance` is the updated PostgreSQL day at the time of the write. It includes `day`, entry `count`, `totals`, `completeness`, `confidence`, `partial`, `targets`, `targetSource` and signed `remaining`. Negative values mean the target was exceeded. A null value means unknown. Calories are kcal and macros are grams.

Target source is `current` for today, `recorded` for a date with effective target history, or `current_reference` when no effective historical target exists. Use this receipt to answer immediate follow-up questions about the saved entry and day. Replaying the same request returns the original snapshot, even after subsequent edits. Historical receipts that predate the change still return the ID-only success. Other commands, including `log_nutrition_batch`, retain their response shapes.

If Result contains several rich-text objects, concatenate their text in order and parse the combined string as one JSON document.

## Body and goals

| Action | Required arguments | Optional |
| --- | --- | --- |
| log_weight | day, kg | time (HH:mm) |
| correct_weight | id, revision | day, kg, time (null clears) |
| delete_weight | id, revision, confirm: true | — |
| log_body | day, values (metric-name to numeric value map) | time, notes |
| correct_body | id (Session ID), revision | day, values, time, notes |
| delete_body | id (Session ID), revision, confirm: true | — |
| save_goal | name, type, target, deadline or milestone | id + revision for edit, targetMax, exercise, reps, sets, baseline |
| delete_goal | id, revision, confirm: true | — |
| save_milestone | name, deadline | id + revision for edit |
| assign_milestone | id (goal), revision, milestone (ID or null) | deadline (required when detaching) |
| delete_milestone | id, revision, confirm: true | — |

Goal types: body_weight, weight_reps, sets_reps; exercise goals need a recorded exercise variant ID. A baseline, when supplied, has value, day, label. A milestone with linked goals cannot be deleted until goals are moved or explicitly removed. Every deletion targets a single canonical ID and current revision and must be explicitly confirmed; never infer a deletion from a missing Notion row. Free-text notes remain private in canonical PostgreSQL unless a separate export policy is configured.

Command results: status success with id for a single record; create_food also returns foodId and optionally entryId; batch returns ids; day status returns day/complete; targets return targets/effectiveDate. Errors carry status error and message. Polling, rate limits and sync can delay readback in projections. Do not retry with a new UUID merely because the projection is stale.
