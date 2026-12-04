import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { HttpError } from "../../shared/errors.js";
import { shift, today } from "../../shared/notion-data.js";
import type { Scope } from "./oauth.js";

export type RunTool = (scope: Scope | Scope[], action: () => Record<string, unknown> | Promise<Record<string, unknown>>) => Promise<CallToolResult>;
export const security = (...scopes: Scope[]) => ({
  securitySchemes: scopes.map(scope => ({ type: "oauth2", scopes: [scope] })),
});
export const readHints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const pageInput = {
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).max(1_000_000).default(0),
};
export const day = z.iso.date().describe("Inclusive local calendar date (YYYY-MM-DD).");
export const dateRange = { start: day.optional(), end: day.optional() };
export function dates(input: { start?: string; end?: string }, length = 30, localToday = today()) {
  const end = input.end ?? localToday;
  const start = input.start ?? shift(end, 1 - length);
  if (start > end || end > shift(start, 365)) throw new HttpError(400, "Choose an inclusive date range of up to 366 days.");
  return { start, end };
}
export function localDays(start: string, end: string) {
  const result = [];
  for (let date = start; date <= end; date = shift(date, 1)) result.push(date);
  return result;
}
export function pageOf<T>(records: T[], { limit, offset }: { limit: number; offset: number }) {
  const items = records.slice(offset, offset + limit);
  return { items, total: records.length, nextOffset: limit > 0 && offset + items.length < records.length ? offset + items.length : null };
}
export async function itemResults<T>(items: T[], operation: (item: T, index: number) => Promise<object>) {
  const results = [];
  for (const [index, item] of items.entries()) {
    try { results.push({ index, ok: true, ...await operation(item, index) }); }
    catch (error) {
      if (!(error instanceof HttpError)) console.error("MCP batch item failed", error);
      const status = error instanceof HttpError ? error.status : 502;
      results.push({ index, ok: false, status, retryable: status >= 500 || status === 429,
        error: error instanceof HttpError ? error.message : "The operation could not be confirmed." });
    }
  }
  return results;
}
