import { releaseAccess } from "../integrations/release-access.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { connectionPermissions, permissionConnection } from "./permissions.js";
import { captureTrackerTools } from "../integrations/tool-registry.js";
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
  const policy = connectionPermissions(
    await permissionConnection(user, lock),
    grants,
    releaseAccess(user, account.role),
    account.role === "admin",
  );
  return { grants, admin: account.role === "admin", ...policy };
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
  const tools = captureTrackerTools(user, (scope) =>
    auth.effective.includes(scope),
  );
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
  const { commandRequestId, accountLock, ownTransaction, returnsOwnNotes } =
    tool.inbox;
  const supplied = commandRequestId
    ? { ...item.input, requestId: item.requestId }
    : item.input;
  if (
    commandRequestId &&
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
    // Do not export existing free-text notes unless the tool allows it.
    return boundedInboxResult({
      tool: item.action,
      data: returnsOwnNotes ? data : redactNotes(data),
    });
  };
  // These tools handle repeated request IDs themselves and start asynchronous
  // work after committing; never wrap the launch in a transaction.
  if (ownTransaction) {
    const current = await access(user);
    if (JSON.stringify(current) !== JSON.stringify(auth))
      throw new HttpError(409, "Access changed; use a new request ID.");
    return invoke();
  }
  // The transport receipt snapshots the whole response, not just individual
  // native write items. All canonical handlers remain in the shared toolset.
  const result = await inTransaction(postgresPool(), async () => {
    // Check under the account and module locks before both execution and replay.
    if (accountLock)
      await postgresConnection().query(
        'SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE',
        [user],
      );
    const current = await access(user, true);
    if (JSON.stringify(current) !== JSON.stringify(auth))
      throw new HttpError(409, "Access changed; use a new request ID.");
    return postgresWriteReceipt(
      user,
      "notion-tool",
      item.requestId,
      // Preserve the exact historical receipt fingerprint for existing tracker tools.
      {
        ...item,
        authorization: auth.legacy
          ? {
              grants: auth.grants,
              admin: auth.admin,
              sensitive: auth.sensitive,
              journal: auth.journal,
              ...(tool.scopes.some((scope) => scope.startsWith("pages:"))
                ? { pages: auth.pages, pagePublish: auth.pagePublish }
                : {}),
            }
          : {
              grants: auth.grants,
              admin: auth.admin,
              sourceId: auth.sourceId,
              revision: auth.revision,
              scopes: auth.effective,
            },
      },
      invoke,
      () => {
        if (observation) observation.replay = true;
      },
    );
  });
  if (!tool.readOnly) recordsChanged(user);
  return result;
}
