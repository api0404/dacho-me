import { releaseAccess } from "../integrations/release-access.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import type { Scope } from "../integrations/oauth.js";
import { connectionPermissions, permissionConnection } from "./permissions.js";
import type { RunTool } from "../integrations/tool-contract.js";
import { registerTrackerToolset } from "../integrations/tracker-toolset.js";
import { recordsChanged } from "../../shared/record-events.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { notionGrants } from "./authorization.js";
import type { Observation } from "./diagnostics.js";

const toolName = z.string().regex(/^[a-z][a-z0-9_]{0,80}$/);
const envelope = z.strictObject({
  action: toolName,
  requestId: z.uuid(),
  input: z.record(z.string(), z.unknown()).default({}),
});
type RegisteredSchema = Record<string, z.ZodType> | z.ZodType;
const objectSchema = (schema?: RegisteredSchema) =>
  schema instanceof z.ZodType ? schema : z.object(schema ?? {});
type Tool = {
  description: string;
  schema: z.ZodType;
  readOnly: boolean;
  invoke: (input: unknown) => Promise<unknown>;
};

// Notion permits up to 100 rich-text objects of 2,000 characters and a 500KB
// request body. Leave substantial headroom for UTF-8, escaping and properties.
export function boundedInboxResult<T>(result: T): T {
  const serialized = JSON.stringify(result);
  if (
    !serialized ||
    serialized.length > 80_000 ||
    Buffer.byteLength(serialized, "utf8") > 280_000
  )
    throw new HttpError(
      422,
      "Result exceeds the inbox size limit. Narrow the date range or use smaller pages/offsets.",
    );
  return result;
}

// Existing projection policy does not export private free-text notes.
function redactNotes(value: unknown): unknown {
  if (value instanceof Date) return value.toJSON();
  if (Array.isArray(value)) return value.map(redactNotes);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "notes")
        .map(([key, child]) => [key, redactNotes(child)]),
    );
  return value;
}

async function access(user: string, lock = false) {
  const grants = await notionGrants(user, lock);
  const {
    rows: [account],
  } = await postgresConnection().query<{
    role: string | null;
  }>(
    'SELECT u.role FROM identity."user" u WHERE u.id=$1 AND u."emailVerified"',
    [user],
  );
  if (!account)
    throw new HttpError(
      403,
      "Sign in with a verified account before using tracker tools.",
    );
  const policy = connectionPermissions(await permissionConnection(user, lock), grants, releaseAccess(user, account.role), account.role === "admin");
  return { grants, admin: account.role === "admin", ...policy };
}
type Access = Awaited<ReturnType<typeof access>>;

function buildTools(user: string, auth: Access) {
  const tools = new Map<string, Tool>();
  const permitted = (scope: Scope) => auth.effective.includes(scope);
  const run: RunTool = async (required, operation) => {
    const scopes = Array.isArray(required) ? required : [required];
    if (!scopes.some(permitted))
      throw new HttpError(
        403,
        "The required module or consent is not enabled.",
      );
    const result = await operation();
    return { structuredContent: result, content: [] };
  };

  // Capture the existing SDK registrations rather than duplicate their Zod
  // schemas, closures, domain calls, filters, or pagination. This narrowly
  // typed adapter is intentionally not an MCP server or arbitrary dispatcher.
  const registrar = {
    registerTool(
      name: string,
      config: {
        description?: string;
        inputSchema?: RegisteredSchema;
        outputSchema?: RegisteredSchema;
        annotations?: { readOnlyHint?: boolean };
      },
      callback: (
        input: unknown,
      ) => Promise<{ structuredContent?: unknown; isError?: boolean }>,
    ) {
      if (tools.has(name)) throw new Error("Duplicate tracker tool: " + name);
      // The SDK wraps raw registration shapes in a Zod object.
      const schema = objectSchema(config.inputSchema);
      const output = config.outputSchema && objectSchema(config.outputSchema);
      tools.set(name, {
        description: config.description ?? name,
        schema,
        readOnly: config.annotations?.readOnlyHint === true,
        invoke: async (input) => {
          const response = await callback(input);
          if (response.isError || response.structuredContent === undefined)
            throw new HttpError(
              502,
              "The tool did not return structured data.",
            );
          if (
            output &&
            !(await output.safeParseAsync(response.structuredContent)).success
          )
            throw new HttpError(
              502,
              "The tool returned invalid structured data.",
            );
          return response.structuredContent;
        },
      });
    },
  } as unknown as McpServer;
  registerTrackerToolset(registrar, user, run, permitted);
  return tools;
}

const discovery = z.strictObject({
  names: z.array(toolName).max(50).optional(),
});

export async function executeInboxTool(
  user: string,
  raw: unknown,
  observation?: Observation,
) {
  const parsed = envelope.safeParse(raw);
  if (!parsed.success)
    throw new HttpError(
      400,
      "Invalid tool command envelope. Use action, requestId and input.",
    );
  const item = parsed.data;
  const auth = await access(user);
  const tools = buildTools(user, auth);
  if (item.action === "describe_tools") {
    if (observation) observation.readOnly = true;
    const query = discovery.safeParse(item.input);
    if (!query.success)
      throw new HttpError(400, "Invalid discovery arguments.");
    return boundedInboxResult({
      tool: item.action,
      data: {
        tools: [...tools.entries()]
          .filter(
            ([name]) => !query.data.names || query.data.names.includes(name),
          )
          .map(([name, tool]) => ({
            name,
            description: tool.description,
            readOnly: tool.readOnly,
            ...(query.data.names && {
              inputSchema: z.toJSONSchema(tool.schema, {
                io: "input",
                unrepresentable: "any",
              }),
            }),
          })),
      },
    });
  }
  const tool = tools.get(item.action);
  if (!tool)
    throw new HttpError(
      403,
      "Unsupported tool or required module or explicit sensitive read consent is not enabled.",
    );
  if (observation) observation.readOnly = tool.readOnly;
  const pageWrite = ["create_public_page", "update_public_page", "publish_public_page", "unpublish_public_page", "edit_page_blocks"].includes(item.action);
  const pageTool = pageWrite || ["list_public_pages", "get_public_page", "list_page_assets"].includes(item.action);
  const usesRequestId = pageWrite || item.action === "start_boostcamp_sync" || item.action === "create_place_zone";
  const supplied = usesRequestId ? { ...item.input, requestId: item.requestId } : item.input;
  if (
    usesRequestId &&
    item.input.requestId !== undefined &&
    item.input.requestId !== item.requestId
  )
    throw new HttpError(400, "Use the command requestId for this operation.");
  const validated = await tool.schema.safeParseAsync(supplied);
  if (!validated.success)
    throw new HttpError(
      400,
      "Invalid tool input. Call describe_tools with the tool name for its schema.",
    );
  const invoke = async () => {
    const data = await tool.invoke(validated.data);
    // Do not export existing free-text notes in queries or corrections.
    const redact = tool.readOnly || item.action.startsWith("correct_");
    return boundedInboxResult({
      tool: item.action,
      data: redact ? redactNotes(data) : data,
    });
  };
  // Starting an import has its own durable request-ID handling and starts
  // asynchronous work after committing; never wrap the launch in a transaction.
  if (item.action === "start_boostcamp_sync" || item.action === "deploy_release") {
    const current = await access(user);
    if (JSON.stringify(current) !== JSON.stringify(auth))
      throw new HttpError(409, "Access changed; use a new request ID.");
    return invoke();
  }
  // The transport receipt snapshots the whole response, not just individual
  // native write items. All canonical handlers remain in the shared toolset.
  const result = await inTransaction(postgresPool(), async () => {
    // Check under the account and module locks before both execution and replay.
    // Page and digital rule mutations need an exclusive account lock before the shared grant lock.
    if (pageWrite || ["upsert_digital_activity_rules", "delete_digital_activity_rules", "rename_digital_activity_category", "update_account_preferences"].includes(item.action)) await postgresConnection().query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [user]);
    const current = await access(user, true);
    if (JSON.stringify(current) !== JSON.stringify(auth))
      throw new HttpError(409, "Access changed; use a new request ID.");
    return postgresWriteReceipt(
      user,
      "notion-tool",
      item.requestId,
      // Preserve the exact historical receipt fingerprint for existing tracker tools.
      { ...item, authorization: auth.legacy ? {
        grants: auth.grants, admin: auth.admin, sensitive: auth.sensitive, journal: auth.journal,
        ...(pageTool ? { pages: auth.pages, pagePublish: auth.pagePublish } : {}),
      } : {
        grants: auth.grants, admin: auth.admin, sourceId: auth.sourceId,
        revision: auth.revision, scopes: auth.effective,
      } },
      invoke,
      () => {
        if (observation) observation.replay = true;
      },
    );
  });
  if (!tool.readOnly) recordsChanged(user);
  return result;
}
