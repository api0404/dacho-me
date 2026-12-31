import { HttpError } from "../../shared/errors.js";
import { NotionClient, notionId, record, richText } from "./remote.js";

export const guideTitle = "START HERE — LLM Instructions";
export const guideSections: [string, (string | [string, string])[]][] = [
  [
    "Start here — source of truth",
    [
      "PostgreSQL in dacho.me is authoritative. Use only the private Command Inbox for tracker reads and writes. Older synchronized tables and LEGACY databases are not authoritative and must not be used.",
      "Find this guide and the Command Inbox by listing/fetching this parent. The inbox title ends with a generated namespace; fetch the inbox database to obtain its actual collection:// data source URL and exact current property names. Never guess IDs or copy example IDs. If a database is absent, it was not provisioned or is unavailable; do not create a replacement.",
      "Only process user-authorized requests. Do not expose private tracking or location data to others. Never request or store integration tokens in the inbox. Personal preferences belong in a user-maintained note, not in this generated guide.",
    ],
  ],
  [
    "MCP tools — reads and writes",
    [
      'Use the private Command Inbox for all typed reads and writes; no projection or SQL query is required. Submit {action,requestId,input} with the native tool name and nested arguments. Use describe_tools with input {} to list enabled tools and input {names:["get_nutrition","search_nutrition_foods"]} for exact schemas. Read Result.data after status=success; join rich-text segments. New request IDs obtain fresh data; reuse the same ID only for a retry of the original snapshot.',
      "Supported families: nutrition, training, Boostcamp import and status, daily brief, body, goals, movement, time series, comparisons, Places, gym occupancy, digital activity, journal and Public Pages. Public Pages require a source-bound grant, and publishing or live edits require a separate publication grant and explicit approval. Create drafts first and read their current revision before making changes. Manage all tool permissions in Settings → Notion adapter → Tool permissions. Journal, Places, Digital Activity and publication are explicit opt-ins bound to the provisioned private inbox. Existing private notes are excluded from queries and corrections; raw digital timelines are excluded. If an output is too large, narrow dates, limits or offsets. See the command reference for details.",
    ],
  ],
  [
    "Freshness and limitations",
    [
      "Command Inbox normally polls every minute; a configured webhook triggers processing on changes with a ten-minute fallback (scheduler checks every 20 seconds). Up to 10 submitted rows are processed per poll; backlogs continue on the next tick. API cooldowns and disabled sync can extend delays. A fresh request ID retrieves the current canonical data.",
      "Use explicit date ranges and pagination. Missing observations are not zero. Command receipts may contain private data; use a private workspace.",
    ],
  ],
  [
    "Command Inbox workflow",
    [
      "Use the same native MCP tool names and input schemas for all operations. The only supported envelope is {action,requestId,input}. Do not use the historical flat commands. Use describe_tools with input {} to discover permitted tools; supply names to get their exact schemas.",
      "Resolve the actual date and canonical record ID first. For edits, read the current revision. Do not invent timing, food IDs, quantities or nutrients. Use explicit user intent for writes and deletes. Generate a new outer UUID per intent and distinct item UUIDs wherever the tool requires them.",
      "Create one page in the actual Command Inbox data source using Name (descriptive title), Arguments (JSON text), Submitted (checked; __YES__ in the Notion connector). Leave Result untouched. Fetch the exact page; concatenate Result segments before parsing. A success envelope means the tool completed; inspect data.results and all per-item outcomes to verify writes. A pending result is not confirmation.",
      "For log_nutrition, data.results contains each saved entry or its error, and data.balances contains current day totals, effective targets and signed remaining amounts. A negative remainder means over target. Do not rebook successful items. Reuse the same request IDs and identical arguments on uncertain retries; use new IDs for new intents or fresh reads.",
      "For “What should I eat?” call suggest_meals, which writes nothing. After the user chose a plan, pass its items to log_meal with a new requestId inside input. It logs all foods or none. Nothing shows whether an ingredient is at home; suggest again with excludeFoodIds if one is missing, or with lockedFoods if the user wants a certain amount of a food. If no calories are left, plans is empty and note says so.",
      "For an unknown food use the native newFood profile instead of foodId in a log_nutrition item. Choose source label, reference or estimate; provide the macro reference quantity or use the default per 100 g/ml. The food and its first entry are created in one transaction. For corrections and deletes use the native correction tools. Milestone deletion requires its preview confirmation.",
      [
        "json",
        '{"action":"log_nutrition","requestId":"<outer UUID>","input":{"day":"2026-01-15","items":[{"requestId":"<item UUID>","foodId":"<canonical ID>","quantity":{"value":200,"unit":"ml","estimated":true}}]}}',
      ],
      "Examples use placeholders; never submit them as actual commands. The canonical reference is https://github.com/api0404/dacho-me/blob/main/docs/notion-command-reference.md.",
    ],
  ],
  [
    "Personal tracking conventions — user maintained",
    [
      "Use actual user preferences when available; do not assume goals, dietary restrictions, preferred foods or training targets. Read current configured targets using the tools. Preserve estimates and missing values as such. If a separate Personal Tracking Conventions page exists under this parent, read it as user context; current explicit user instructions and live data take priority.",
    ],
  ],
];

export function guideBlocks() {
  return guideSections.flatMap(([heading, items]) => [
    {
      object: "block",
      type: "heading_2",
      heading_2: { rich_text: richText(heading) },
    },
    ...items.map((item) =>
      typeof item === "string"
        ? {
            object: "block",
            type: "paragraph",
            paragraph: { rich_text: richText(item) },
          }
        : {
            object: "block",
            type: "code",
            code: { language: item[0], rich_text: richText(item[1]) },
          },
    ),
  ]);
}

// Never edit the user's parent or existing guides. Read before creating so an
// uncertain previous request can be reconciled on an explicit retry.
export async function ensureNotionGuide(client: NotionClient, parent: string) {
  const page = await client.request("GET", "/pages/" + parent);
  if (
    page.object !== "page" ||
    notionId(page.id) !== parent ||
    page.in_trash === true ||
    page.archived === true
  )
    throw new HttpError(409, "Notion parent page is unavailable.");
  const found: string[] = [],
    cursors = new Set<string>();
  let cursor: string | undefined;
  for (let i = 0; i < 30; i++) {
    const result = await client.request(
      "GET",
      "/blocks/" +
        parent +
        "/children?page_size=100" +
        (cursor ? "&start_cursor=" + encodeURIComponent(cursor) : ""),
    );
    if (!Array.isArray(result.results))
      throw new HttpError(502, "Invalid Notion guide listing.");
    for (const raw of result.results) {
      const block = record(raw);
      if (
        block.type === "child_page" &&
        block.archived !== true &&
        block.in_trash !== true &&
        record(block.child_page).title === guideTitle
      )
        found.push(notionId(block.id));
    }
    if (result.has_more === false) {
      if (found.length > 1)
        throw new HttpError(
          409,
          "Multiple LLM guides found. Review the Notion parent before retrying.",
        );
      if (found.length === 1) {
        const existing = await client.request("GET", "/pages/" + found[0]);
        if (
          existing.object !== "page" ||
          notionId(existing.id) !== found[0] ||
          record(existing.parent).page_id !== parent ||
          existing.archived === true ||
          existing.in_trash === true
        )
          throw new HttpError(
            409,
            "The existing LLM guide is no longer under the authorized parent.",
          );
        return { pageId: found[0], created: false };
      }
      const created = await client.request("POST", "/pages", {
        parent: { type: "page_id", page_id: parent },
        properties: { title: { type: "title", title: richText(guideTitle) } },
        children: guideBlocks(),
      });
      if (
        created.object !== "page" ||
        record(created.parent).page_id !== parent
      )
        throw new HttpError(
          502,
          "Guide creation outcome unknown. Review Notion before retrying.",
        );
      return { pageId: notionId(created.id), created: true };
    }
    if (
      result.has_more !== true ||
      typeof result.next_cursor !== "string" ||
      !result.next_cursor ||
      cursors.has(result.next_cursor)
    )
      throw new HttpError(502, "Invalid Notion guide pagination.");
    cursor = result.next_cursor;
    cursors.add(cursor);
  }
  throw new HttpError(409, "Notion parent exceeds the guide discovery limit.");
}
