import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { HttpError } from "../../shared/errors.js";
import { inSavepoint } from "../../shared/postgres.js";
import { shiftDay, today } from "../../shared/calendar.js";
import type { Scope } from "./oauth.js";

export type RunTool = (
  scope: Scope | Scope[],
  action: () => Record<string, unknown> | Promise<Record<string, unknown>>,
) => Promise<CallToolResult>;
export const security = (...scopes: Scope[]) => ({
  securitySchemes: scopes.map((scope) => ({ type: "oauth2", scopes: [scope] })),
});

// How the Notion Command Inbox runs a tool. Declared with the tool, so that a
// renamed or new tool cannot lose its handling.
export interface InboxPolicy {
  /** Pass the command's request ID to the tool as its requestId. */
  commandRequestId?: true;
  /** The tool updates the account row, so lock it before the grant locks. */
  accountLock?: true;
  /** The tool commits by itself and starts work that outlives the call. */
  ownTransaction?: true;
  /** The result only repeats notes from this command, so keep them. */
  returnsOwnNotes?: true;
}
const inboxPolicies = new WeakMap<object, InboxPolicy>();
// Kept outside the metadata itself, which MCP clients receive.
export function withInboxPolicy<T extends object>(
  meta: T,
  policy: InboxPolicy,
) {
  inboxPolicies.set(meta, policy);
  return meta;
}
export const inboxPolicy = (meta: object | undefined): InboxPolicy =>
  (meta && inboxPolicies.get(meta)) ?? {};
export const readHints = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
export class McpToolError extends HttpError {
  constructor(
    status: number,
    message: string,
    readonly code: string,
    readonly recovery?: {
      retryAfterSeconds?: number;
      token?: string;
      target?: "food" | "entry";
    },
  ) {
    super(status, message);
  }
}

export function toolFailure(error: unknown) {
  const status = error instanceof HttpError ? error.status : 502;
  const code =
    error instanceof McpToolError
      ? error.code
      : ((
          {
            400: "invalid_input",
            401: "sign_in_required",
            403: "permission_required",
            404: "not_found",
            409: "conflict",
            422: "invalid_input",
            429: "rate_limited",
          } as Record<number, string>
        )[status] ?? "upstream_error");
  const retryable =
    status >= 500 ||
    status === 429 ||
    (error instanceof McpToolError &&
      error.recovery?.retryAfterSeconds !== undefined);
  return {
    status,
    code,
    retryable,
    error:
      error instanceof HttpError
        ? error.message
        : "The operation could not be confirmed.",
    ...(error instanceof McpToolError && error.recovery
      ? { recovery: error.recovery }
      : {}),
  };
}

export const failureFields = {
  error: z.string(),
  status: z.number().int(),
  code: z.string(),
  retryable: z.boolean(),
  recovery: z
    .object({
      retryAfterSeconds: z.number().int().optional(),
      token: z.string().optional(),
      target: z.enum(["food", "entry"]).optional(),
    })
    .optional(),
};
export const pageInput = {
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).max(1_000_000).default(0),
};
export const day = z.iso
  .date()
  .describe("Inclusive local calendar date (YYYY-MM-DD).");
export const dateRange = {
  start: day
    .optional()
    .describe(
      "Inclusive local calendar date (YYYY-MM-DD). A call covers at most 366 days.",
    ),
  end: day.optional(),
};
export function dates(
  input: { start?: string; end?: string },
  length = 30,
  localToday = today(),
) {
  const end = input.end ?? localToday;
  const start = input.start ?? shiftDay(end, 1 - length);
  if (start > end || end > shiftDay(start, 365))
    throw new HttpError(
      400,
      "Choose an inclusive date range of up to 366 days.",
    );
  return { start, end };
}
export function localDays(start: string, end: string) {
  const result = [];
  for (let date = start; date <= end; date = shiftDay(date, 1))
    result.push(date);
  return result;
}
export function pageOf<T>(
  records: T[],
  { limit, offset }: { limit: number; offset: number },
) {
  const items = records.slice(offset, offset + limit);
  return {
    items,
    total: records.length,
    nextOffset:
      limit > 0 && offset + items.length < records.length
        ? offset + items.length
        : null,
  };
}
export async function itemResults<T>(
  items: T[],
  operation: (item: T, index: number) => Promise<object>,
) {
  const results = [];
  for (const [index, item] of items.entries()) {
    try {
      results.push({
        index,
        ok: true,
        ...(await inSavepoint(() => operation(item, index))),
      });
    } catch (error) {
      if (!(error instanceof HttpError))
        console.error("MCP batch item failed", error);
      results.push({ index, ok: false, ...toolFailure(error) });
    }
  }
  return results;
}
