import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { registerNutritionTools } from "../nutrition/mcp-tools.js";
import { registerTrainingTools } from "../training/mcp-tools.js";
import { registerBoostcampTools } from "../boostcamp/mcp-tools.js";
import { registerTrackerTools } from "../integrations/tracker-tools.js";
import { registerBodyTools } from "../weight/mcp-tools.js";
import { registerGoalTools } from "../goals/mcp-tools.js";
import { registerPlacesTools } from "../places/mcp-tools.js";
import { scopeEnabled, type Scope } from "../integrations/oauth.js";
import { pageInput, pageOf, type RunTool } from "../integrations/tool-contract.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { notionGrants } from "./authorization.js";
import { overview as gymOverview, occupancyRange } from "../occupancy/storage.js";
import { overview as digitalOverview } from "../digital-activity/analytics.js";
import { settings as digitalSettings } from "../digital-activity/store.js";

const nativeNames = [
  "search_nutrition_foods", "get_nutrition",
  "get_exercise_progress", "get_training_overview", "list_training_sessions", "get_training_session",
  "search_training_exercises", "get_training_program", "start_boostcamp_sync", "get_boostcamp_sync",
  "get_daily_brief", "get_body", "get_timeseries", "compare_periods", "get_goals", "get_tracker_status",
  "get_movement", "get_places_overview", "get_time_distribution", "get_mobility_summary", "list_zones",
] as const;
const supplementalNames = ["get_gym_forecast", "get_gym_occupancy_history", "get_gym_model_evaluation",
  "get_digital_activity", "get_digital_activity_breakdown"] as const;
export const inboxToolNames = ["describe_tools", ...nativeNames, ...supplementalNames] as const;
const envelope = z.strictObject({
  action: z.enum(inboxToolNames), requestId: z.uuid(), input: z.record(z.string(), z.unknown()).default({}),
});
const allowed = new Set<string>(nativeNames);
type Shape = Record<string, z.ZodType>;
type Tool = { description: string; schema: z.ZodType; invoke: (input: unknown) => Promise<unknown> };

// Notion permits up to 100 rich-text objects of 2,000 characters and a 500KB
// request body. Leave substantial headroom for UTF-8, escaping and properties.
export function boundedInboxResult<T>(result: T): T {
  const serialized = JSON.stringify(result);
  if (!serialized || serialized.length > 80_000 || Buffer.byteLength(serialized, "utf8") > 280_000)
    throw new HttpError(422, "Result exceeds the inbox size limit. Narrow the date range or use smaller pages/offsets.");
  return result;
}

// Existing projection policy does not export private free-text notes.
function redactNotes(value: unknown): unknown {
  if (value instanceof Date) return value.toJSON();
  if (Array.isArray(value)) return value.map(redactNotes);
  if (value && typeof value === "object") return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== "notes").map(([key, child]) => [key, redactNotes(child)]));
  return value;
}

async function access(user: string, lock = false) {
  const grants = await notionGrants(user, lock);
  const { rows: [account] } = await postgresConnection().query<{ role: string | null; command_source_id: string | null }>(
    'SELECT u.role,c.command_source_id FROM identity."user" u LEFT JOIN core.notion_connections c ON c.user_id=u.id WHERE u.id=$1', [user]);
  // Explicit deployment opt-in to a single provisioned inbox, independently of
  // projections. Never grant sensitive reads simply because a module exists.
  const source = process.env.DACHO_NOTION_SENSITIVE_READ_SOURCE_ID?.replace(/-/g, "").toLowerCase();
  const sensitive = !!source && !!account?.command_source_id &&
    source === account.command_source_id.replace(/-/g, "").toLowerCase();
  return { grants, admin: account?.role === "admin", sensitive };
}
type Access = Awaited<ReturnType<typeof access>>;

function buildTools(user: string, auth: Access) {
  const tools = new Map<string, Tool>();
  const permitted = (scope: Scope) => scopeEnabled(auth.grants, scope) && (scope !== "places:summary" || auth.sensitive);
  const run: RunTool = async (required, operation) => {
    const scopes = Array.isArray(required) ? required : [required];
    if (!scopes.some(permitted)) throw new HttpError(403, "The required module or consent is not enabled.");
    const result = await operation();
    return { structuredContent: result, content: [] };
  };

  // Capture the existing SDK registrations rather than duplicate their Zod
  // schemas, closures, domain calls, filters, or pagination. This narrowly
  // typed adapter is intentionally not an MCP server or arbitrary dispatcher.
  const registrar = {
    registerTool(name: string, config: { description?: string; inputSchema?: Shape },
      callback: (input: unknown) => Promise<{ structuredContent?: unknown; isError?: boolean }>) {
      if (!allowed.has(name)) return;
      const schema = z.strictObject(config.inputSchema ?? {});
      tools.set(name, { description: config.description ?? name, schema, invoke: async input => {
        const response = await callback(input);
        if (response.isError || response.structuredContent === undefined)
          throw new HttpError(502, "The tool did not return structured data.");
        return response.structuredContent;
      } });
    },
  } as unknown as McpServer;
  if (permitted("nutrition:read")) registerNutritionTools(registrar, user, run, permitted);
  if (permitted("training:read")) registerTrainingTools(registrar, user, run);
  if (permitted("training:read") || permitted("training:sync")) registerBoostcampTools(registrar, user, run, permitted);
  if (permitted("body:read")) registerBodyTools(registrar, user, run, permitted);
  if (permitted("goals:read")) registerGoalTools(registrar, user, run, permitted);
  if (permitted("places:summary")) registerPlacesTools(registrar, user, run);
  if ((["nutrition:read", "body:read", "activity:read", "training:read", "goals:read"] as const).some(permitted))
    registerTrackerTools(registrar, user, run, permitted, permitted);

  // The supplemental tools do not yet have native MCP registrations. Reuse
  // the existing web application's authorized domain services, never its raw SQL.
  function add<S extends Shape>(name: string, description: string, shape: S,
    fn: (input: z.output<z.ZodObject<S>>) => Promise<unknown>) {
    const schema = z.strictObject(shape);
    tools.set(name, { description, schema, invoke: input => fn(schema.parse(input)) });
  }
  if (permitted("training:read")) {
    const studioId = z.number().int().positive();
    const range = { studioId, from: z.iso.date(), to: z.iso.date(), leadMinutes: z.union([z.literal(55), z.literal(175)]).default(55) };
    async function history(input: { studioId: number; from: string; to: string; leadMinutes: number }) {
      const days = (Date.parse(input.to) - Date.parse(input.from)) / 86_400_000;
      if (days < 0 || days >= 31) throw new HttpError(400, "Choose an inclusive date range of up to 31 days.");
      const result = await occupancyRange(input.studioId, auth.admin, input.from, input.to, input.leadMinutes, Date.now());
      if (!result) throw new HttpError(404, "Gym is unavailable.");
      return result;
    }
    add("get_gym_forecast", "Current observed occupancy, forecast, recommendation and accuracy for an accessible gym.", { studioId: studioId.optional() }, async input => {
      const result = await gymOverview(user, auth.admin, Date.now(), input.studioId);
      if (input.studioId !== undefined && !result.studio) throw new HttpError(404, "Gym is unavailable.");
      return result;
    });
    add("get_gym_occupancy_history", "Hourly observed occupancy, sample count and reconstructed forecasts; bounded range and pagination.",
      { ...range, ...pageInput }, async input => {
        const result = await history(input);
        return { studio: result.studio, from: input.from, to: input.to, leadMinutes: input.leadMinutes,
          modelSource: "reconstructed", ...pageOf(result.slots, input) };
      });
    add("get_gym_model_evaluation", "Compare reconstructed model errors and actual archived model-version scores; these are distinct.",
      range, async input => {
        const result = await history(input);
        const errors = result.slots.flatMap(slot => slot.error === null ? [] : [slot.error]);
        const n = errors.length;
        return { studio: result.studio, from: input.from, to: input.to, leadMinutes: input.leadMinutes,
          reconstructed: { count: n, mae: n ? errors.reduce((a, e) => a + Math.abs(e), 0) / n : null,
            rmse: n ? Math.sqrt(errors.reduce((a, e) => a + e * e, 0) / n) : null,
            bias: n ? errors.reduce((a, e) => a + e, 0) / n : null },
          archivedScores: result.archivedScores };
      });
  }
  if (auth.grants.digital_activity && auth.sensitive) {
    const digitalRange = { from: z.iso.date().optional(), to: z.iso.date().optional() };
    const report = async (input: { from?: string; to?: string }) =>
      digitalOverview(user, input, (await digitalSettings(user)).timezone);
    add("get_digital_activity", "AFK-aware aggregate digital activity, coverage and daily time in milliseconds; excludes raw device timelines.",
      digitalRange, async input => {
        const { from, to, timezone, unique, deviceTime, afk, unknown, sessions, switches, daily, hasObservations } = await report(input);
        return { from, to, timezone, unique, deviceTime, afk, unknown, sessions, switches, daily, hasObservations };
      });
    add("get_digital_activity_breakdown", "Paginated aggregate application, domain or category time in milliseconds, not raw events.",
      { ...digitalRange, groupBy: z.enum(["apps", "domains", "categories"]).default("categories"), ...pageInput }, async input => {
        const data = await report({ from: input.from, to: input.to });
        return { from: data.from, to: data.to, timezone: data.timezone, groupBy: input.groupBy,
          hasObservations: data.hasObservations, ...pageOf(data[input.groupBy], input) };
      });
  }
  return tools;
}

const discovery = z.strictObject({ names: z.array(z.enum(inboxToolNames)).max(27).optional() });

export async function executeInboxTool(user: string, raw: unknown) {
  const parsed = envelope.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, "Invalid tool command envelope. Use action, requestId and input.");
  const item = parsed.data;
  const auth = await access(user);
  const tools = buildTools(user, auth);
  if (item.action === "describe_tools") {
    const query = discovery.safeParse(item.input);
    if (!query.success) throw new HttpError(400, "Invalid discovery arguments.");
    return boundedInboxResult({ tool: item.action, data: { tools: [...tools.entries()]
      .filter(([name]) => !query.data.names || query.data.names.some(value => value === name))
      .map(([name, tool]) => ({ name, description: tool.description,
        ...(query.data.names && { inputSchema: z.toJSONSchema(tool.schema, { io: "input", unrepresentable: "any" }) }) })) } });
  }
  const tool = tools.get(item.action);
  if (!tool) throw new HttpError(403, "The required module or explicit sensitive read consent is not enabled.");
  const supplied = item.action === "start_boostcamp_sync" ? { ...item.input, requestId: item.requestId } : item.input;
  if (item.action === "start_boostcamp_sync" && item.input.requestId !== undefined && item.input.requestId !== item.requestId)
    throw new HttpError(400, "Use the command requestId for the import.");
  const validated = tool.schema.safeParse(supplied);
  if (!validated.success) throw new HttpError(400, "Invalid tool input. Call describe_tools with the tool name for its schema.");
  const invoke = async () => boundedInboxResult({ tool: item.action, data: redactNotes(await tool.invoke(validated.data)) });
  // The native Boostcamp launch uses its own durable request-ID handling and
  // account write lock; do not hold a read receipt transaction around it.
  if (item.action === "start_boostcamp_sync") {
    const current = await access(user);
    if (JSON.stringify(current) !== JSON.stringify(auth)) throw new HttpError(409, "Access changed; use a new request ID.");
    return invoke();
  }
  // Read results are snapshots for replay. Include current authorization in
  // the fingerprint so revocation cannot replay a broader prior response.
  return postgresWriteReceipt(user, "notion-tool-read", item.requestId, { ...item, authorization: auth }, async () => {
    const current = await access(user, true);
    if (JSON.stringify(current) !== JSON.stringify(auth)) throw new HttpError(409, "Access changed; use a new request ID.");
    return invoke();
  });
}
