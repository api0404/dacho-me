import { HttpError } from "../../shared/errors.js";
import { NotionClient, notionId, record, richText } from "./remote.js";

export const guideTitle = "START HERE — LLM Instructions";
export const guideSections: [string, (string | [string, string])[]][] = [
  [
    "Start here — source of truth",
    [
      "PostgreSQL in dacho.me is authoritative. This private parent contains managed Notion copies. Read only the managed dacho.me databases here; never write tracker records into projections or LEGACY databases. The optional Command Inbox is the only supported Notion write path.",
      "Find this guide and the sibling databases by listing/fetching this parent. Their titles end with a generated namespace; fetch each database to obtain its actual collection:// data source URL and exact current property names. Never guess IDs or copy example IDs. If a database is absent, it was not provisioned or is unavailable; do not create a replacement.",
      "Only process user-authorized requests. Do not expose private tracking or location data to others. Never request or store integration tokens in the inbox. Personal preferences belong in a user-maintained note, not in this generated guide."
    ]
  ],
  [
    "MCP tools — reads and writes",
    [
      "Use the private Command Inbox for all typed reads and writes; no projection or SQL query is required. Submit {action,requestId,input} with the native tool name and nested arguments. Use describe_tools with input {} to list enabled tools and input {names:[\"get_nutrition\",\"search_nutrition_foods\"]} for exact schemas. Read Result.data after status=success; join rich-text segments. New request IDs obtain fresh data; reuse the same ID only for a retry of the original snapshot.",
      "Supported families: nutrition, training, Boostcamp import and status, daily brief, body, goals, movement, time series, comparisons, Places, gym occupancy and digital activity. Sensitive Places and Digital Activity reads require explicit separate source-bound server consent. Existing private notes are excluded from queries and corrections; raw digital timelines are excluded. If an output is too large, narrow dates, limits or offsets. See the command reference for details."
    ]
  ],
  [
    "Read reference — Notion SQL (optional projections)",
    [
      "Use the Notion connector's SQL/rows query tool, not PostgreSQL syntax. Replace the source placeholder in each example with the exact collection:// URL returned by fetch; use that same URL in data_source_urls. Date strings use YYYY-MM-DD. In Notion SQL, date properties are expanded columns such as \"date:Day:start\" and \"date:Recorded at:start\"; the display name alone is not queryable. Checkbox values are __YES__ / __NO__. Double-quote property and table names. Fetch the schema before using new or optional fields. Use pagination if results are truncated.",
      "Nutrition days: daily totals, goals and completeness; Nutrition entries: individual logged portions and historical macros; Foods: catalog macros per 100 g/ml, typical portion and amount per piece. Never add daily totals to entry totals. Calories are kcal; protein, carbs and fat are grams. A missing day is not zero intake.",
      [
        "sql",
        "SELECT \"date:Day:start\",\"Calories\",\"Protein\",\"Carbs\",\"Fat\",\"Target calories\",\"Target protein\",\"Partial\",\"Entry count\" FROM \"<source>\" WHERE \"date:Day:start\"='2026-01-15'"
      ],
      [
        "sql",
        "SELECT \"Name\",\"Canonical ID\",\"Unit\",\"Amount per piece\",\"Calories\",\"Protein\",\"Carbs\",\"Fat\",\"Revision\" FROM \"<source>\" WHERE lower(\"Name\") LIKE '%coffee%'"
      ],
      [
        "sql",
        "SELECT \"Name\",\"Quantity\",\"Unit\",\"Calories\",\"Protein\",\"Carbs\",\"Fat\",\"Estimated\" FROM \"<source>\" WHERE \"date:Day:start\"='2026-01-15' ORDER BY \"date:Recorded at:start\""
      ],
      "Weight: Kilograms, Day, Measured at. Body measurements: one row per metric; group by Session ID; never confuse composite Canonical ID with Session ID. Missing numeric values are unknown, not zero.",
      [
        "sql",
        "SELECT \"date:Day:start\",\"Kilograms\" FROM \"<source>\" WHERE \"date:Day:start\">='2026-01-01' ORDER BY \"date:Day:start\""
      ],
      "Training sessions: duration, split, program; Training sets: actual exercise sets, repetitions, load, RIR and set type. Join Session ID to the session's Canonical ID if needed; compare the same Exercise ID and load mode, distinguish per-side and total load, and separate warmups from work sets. Training plan is optional and represents the active plan, not completed training.",
      [
        "sql",
        "SELECT \"date:Day:start\",\"Name\",\"Exercise ID\",\"Load\",\"Load mode\",\"Per side\",\"Reps\",\"RIR\",\"Set type\" FROM \"<source>\" WHERE lower(\"Name\") LIKE '%squat%' ORDER BY \"date:Day:start\" DESC"
      ],
      "Goals and Milestones: target, deadline, baseline, achieved date, optional current/latest values and progress fields. Do not infer completion from an unrelated exercise or latest record alone. Movement: daily steps and coverage; hourly movement is optional. Places daily and by zone are sensitive optional aggregates, durations in milliseconds; unknown coverage is not time at home. Gym occupancy is optional observed percentages and sample counts, not a forecast.",
      [
        "sql",
        "SELECT \"Name\",\"Type\",\"Target\",\"date:Deadline:start\",\"date:Achieved day:start\",\"Canonical ID\",\"Revision\" FROM \"<source>\""
      ],
      "Optional sources/fields vary by setup and release. A query failure or missing property is not evidence that no data exists; fetch the schema or report the limitation."
    ]
  ],
  [
    "Freshness and limitations",
    [
      "Automatic projections normally reconcile every five minutes; initial backfill and account locks can delay them. Command Inbox normally polls every minute; a configured webhook triggers processing on changes with a ten-minute fallback (scheduler checks every 20 seconds). Up to 10 submitted rows are processed per poll; backlogs continue on the next tick. API cooldowns and disabled sync can extend delays. A successful command receipt is more authoritative than a temporarily stale projection.",
      "Date-scoped exports may be fixed or rolling windows and are not the complete PostgreSQL history. Catalog, goals, milestones and active training plan are not date-filtered. Verify configured coverage and sync status in dacho.me Settings → Notion if a missing record matters; never interpret absence as deletion or zero. Notion connector query quotas are separate from dacho.me API rate limits. If limited, report it and use a saved view if suitable."
    ]
  ],
  [
    "Command Inbox workflow",
    [
      "Use the same native MCP tool names and input schemas for all operations. The only supported envelope is {action,requestId,input}. Do not use the historical flat commands. Use describe_tools with input {} to discover permitted tools; supply names to get their exact schemas.",
      "Resolve the actual date and canonical record ID first. For edits, read the current revision. Do not invent timing, food IDs, quantities or nutrients. Use explicit user intent for writes and deletes. Generate a new outer UUID per intent and distinct item UUIDs wherever the tool requires them.",
      "Create one page in the actual Command Inbox data source using Name (descriptive title), Arguments (JSON text), Submitted (checked; __YES__ in the Notion connector). Leave Result untouched. Fetch the exact page; concatenate Result segments before parsing. A success envelope means the tool completed; inspect data.results and all per-item outcomes to verify writes. A pending result is not confirmation.",
      "For log_nutrition, data.results contains each saved entry or its error, and data.balances contains current day totals, effective targets and signed remaining amounts. A negative remainder means over target. Do not rebook successful items. Reuse the same request IDs and identical arguments on uncertain retries; use new IDs for new intents or fresh reads.",
      "For an unknown food use the native newFood profile instead of foodId in a log_nutrition item. Choose source label, reference or estimate; provide the macro reference quantity or use the default per 100 g/ml. The food and its first entry are created in one transaction. For corrections and deletes use the native correction tools. Milestone deletion requires its preview confirmation.",
      ["json", "{\"action\":\"log_nutrition\",\"requestId\":\"<outer UUID>\",\"input\":{\"day\":\"2026-01-15\",\"items\":[{\"requestId\":\"<item UUID>\",\"foodId\":\"<canonical ID>\",\"quantity\":{\"value\":200,\"unit\":\"ml\",\"estimated\":true}}]}}"],
      "Examples use placeholders; never submit them as actual commands. The canonical reference is https://github.com/api0404/dacho-me/blob/main/docs/notion-command-reference.md."
    ]
  ],
  [
    "Personal tracking conventions — user maintained",
    [
      "Use actual user preferences when available; do not assume goals, dietary restrictions, preferred foods or training targets. Read current configured targets from the managed sources. Preserve estimates and missing values as such. If a separate Personal Tracking Conventions page exists under this parent, read it as user context; current explicit user instructions and live data take priority."
    ]
  ]
];

export function guideBlocks() {
  return guideSections.flatMap(([heading, items]) => [
    { object: "block", type: "heading_2", heading_2: { rich_text: richText(heading) } },
    ...items.map(item => typeof item === "string"
      ? { object: "block", type: "paragraph", paragraph: { rich_text: richText(item) } }
      : { object: "block", type: "code", code: { language: item[0], rich_text: richText(item[1]) } }),
  ]);
}

// Never edit the user's parent or existing guides. Read before creating so an
// uncertain previous request can be reconciled on an explicit retry.
export async function ensureNotionGuide(client: NotionClient, parent: string) {
  const page = await client.request("GET", "/pages/" + parent);
  if (page.object !== "page" || notionId(page.id) !== parent || page.in_trash === true || page.archived === true)
    throw new HttpError(409, "Notion parent page is unavailable.");
  const found: string[] = [], cursors = new Set<string>();
  let cursor: string | undefined;
  for (let i = 0; i < 30; i++) {
    const result = await client.request("GET", "/blocks/" + parent + "/children?page_size=100" + (cursor ? "&start_cursor=" + encodeURIComponent(cursor) : ""));
    if (!Array.isArray(result.results)) throw new HttpError(502, "Invalid Notion guide listing.");
    for (const raw of result.results) {
      const block = record(raw);
      if (block.type === "child_page" && block.archived !== true && block.in_trash !== true &&
          record(block.child_page).title === guideTitle) found.push(notionId(block.id));
    }
    if (result.has_more === false) {
      if (found.length > 1) throw new HttpError(409, "Multiple LLM guides found. Review the Notion parent before retrying.");
      if (found.length === 1) {
        const existing = await client.request("GET", "/pages/" + found[0]);
        if (existing.object !== "page" || notionId(existing.id) !== found[0] || record(existing.parent).page_id !== parent ||
            existing.archived === true || existing.in_trash === true)
          throw new HttpError(409, "The existing LLM guide is no longer under the authorized parent.");
        return { pageId: found[0], created: false };
      }
      const created = await client.request("POST", "/pages", {
        parent: { type: "page_id", page_id: parent },
        properties: { title: { type: "title", title: richText(guideTitle) } },
        children: guideBlocks(),
      });
      if (created.object !== "page" || record(created.parent).page_id !== parent)
        throw new HttpError(502, "Guide creation outcome unknown. Review Notion before retrying.");
      return { pageId: notionId(created.id), created: true };
    }
    if (result.has_more !== true || typeof result.next_cursor !== "string" || !result.next_cursor || cursors.has(result.next_cursor))
      throw new HttpError(502, "Invalid Notion guide pagination.");
    cursor = result.next_cursor;
    cursors.add(cursor);
  }
  throw new HttpError(409, "Notion parent exceeds the guide discovery limit.");
}
