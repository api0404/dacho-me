import { setTimeout as sleep } from "node:timers/promises";
import { createHash } from "node:crypto";
import { HttpError } from "../../../shared/errors.js";

export type Json = Record<string, unknown>;
type Text = { plain_text?: string; text?: { content: string } };
export interface Property {
  id?: string;
  has_more?: boolean;
  type: string;
  title?: Text[];
  rich_text?: Text[];
  number?: number | null;
  select?: { name: string } | null;
  checkbox?: boolean;
  date?: { start: string } | null;
  relation?: Array<{ id: string }> | { data_source_id?: string; database_id?: string };
}
export interface Page {
  id: string;
  object: "page";
  in_trash?: boolean;
  is_archived?: boolean;
  archived?: boolean;
  parent: { type: string; data_source_id?: string };
  properties: Record<string, Property>;
  created_time: string;
  last_edited_time: string;
}
interface Source {
  id: string;
  parent: { database_id?: string };
  properties: Record<string, Property>;
}
interface Listed { results: Page[]; has_more: boolean; next_cursor: string | null }
export const isActivePage = (page: Page) => !page.in_trash && !page.is_archived && !page.archived;
type Related = { results: { type: string; relation?: { id: string } }[]; has_more: boolean; next_cursor: string | null };
const limits = new Map<string, number>();

// Injectable timing for deterministic tests; production uses the real clock.
export const notionTiming = {
  now: () => Date.now(),
  sleep: (ms: number) => sleep(ms),
  random: () => Math.random(),
};

export class NotionError extends HttpError {
  constructor(readonly upstreamStatus: number, readonly uncertain = false) {
    super(upstreamStatus === 429 ? 503 : upstreamStatus === 401 || upstreamStatus === 403 || upstreamStatus === 404
      ? 409 : upstreamStatus === 400 ? 422 : 502,
    upstreamStatus === 401 ? "The saved Notion integration was rejected. Check the existing integration in Account."
      : upstreamStatus === 403 || upstreamStatus === 404 ? "Notion cannot access this data source. Share it with your existing integration and check the ID."
      : upstreamStatus === 400 ? "Notion rejected the data or schema. Check your nutrition settings."
      : upstreamStatus === 429 ? "Notion is busy. Try again shortly."
      : "Notion did not confirm the request. Try again shortly.");
  }
}

export class Notion {
  private readonly rateKey: string;
  constructor(private readonly token: string) {
    this.rateKey = createHash("sha256").update(token).digest("hex");
  }

  async request<T>(endpoint: string, method = "GET", body?: Json, read = method === "GET"): Promise<T> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const now = notionTiming.now();
      const at = Math.max(now, limits.get(this.rateKey) ?? 0);
      if (at - now > 7_000) throw new NotionError(429);
      limits.set(this.rateKey, at + 355);
      if (at > now) await notionTiming.sleep(at - now);
      let status = 0;
      let retryDelay = 350 * 2 ** attempt;
      try {
        const response = await fetch("https://api.notion.com/v1" + endpoint, {
          method, redirect: "error", signal: AbortSignal.timeout(9_000),
          headers: { Authorization: "Bearer " + this.token, "Notion-Version": "2026-03-11", "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        });
        if (response.ok) return await response.json() as T;
        status = response.status;
        if (status === 429) {
          const delay = Number(response.headers.get("retry-after"));
          if (Number.isFinite(delay) && delay > 0) retryDelay = delay * 1000;
          limits.set(this.rateKey, Math.max(limits.get(this.rateKey) ?? 0, notionTiming.now() + retryDelay));
        }
        await response.body?.cancel().catch(() => {});
      } catch {
        if (!status) status = 0;
      }
      const uncertain = !read && (status === 0 || status >= 500 || status === 409);
      const retry = status === 429 || (read && (status === 0 || status >= 500 || status === 409));
      if (!retry || attempt === 3 || retryDelay > 5_000) throw new NotionError(status, uncertain);
      await notionTiming.sleep(retryDelay + notionTiming.random() * 100);
    }
    throw new NotionError(0);
  }

  source(id: string) { return this.request<Source>("/data_sources/" + id); }
  page(id: string) { return this.request<Page>("/pages/" + id); }
  create(source: string, properties: Json) {
    return this.request<Page>("/pages", "POST", {
      parent: { type: "data_source_id", data_source_id: source }, properties,
    });
  }
  patch(id: string, body: Json) { return this.request<Page>("/pages/" + id, "PATCH", body); }

  async relationIds(page: Page, name: string): Promise<string[]> {
    const value = page.properties[name];
    if (!Array.isArray(value?.relation))
      throw new HttpError(502, "Notion did not return the configured relation.");
    if (!value.has_more) return value.relation.map(item => uuid(item.id));
    if (!value.id) throw new HttpError(502, "Notion did not return the relation property ID.");

    const endpoint = "/pages/" + page.id + "/properties/" + encodeURIComponent(decodeURIComponent(value.id));
    const ids: string[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const params = new URLSearchParams({ page_size: "100" });
      if (cursor) params.set("start_cursor", cursor);
      const result: Related = await this.request(endpoint + "?" + params);
      if (!Array.isArray(result.results) || (result.has_more && (!result.next_cursor || seen.has(result.next_cursor))))
        throw new HttpError(502, "Notion returned an incomplete relation.");
      for (const item of result.results) {
        if (item.type !== "relation" || !item.relation)
          throw new HttpError(502, "Notion returned an invalid relation item.");
        ids.push(uuid(item.relation.id));
      }
      cursor = result.has_more ? result.next_cursor : null;
      if (cursor) seen.add(cursor);
    } while (cursor);
    return ids;
  }

  async query(id: string, filter?: Json, sorts?: Json[]): Promise<Page[]> {
    const pages: Page[] = [];
    let cursor: string | null = null;
    do {
      const result: Listed = await this.request("/data_sources/" + id + "/query", "POST", {
        page_size: 100, ...(filter && { filter }), ...(sorts && { sorts }), ...(cursor && { start_cursor: cursor }),
      }, true);
      if (!Array.isArray(result.results) || (result.has_more && (!result.next_cursor || result.next_cursor === cursor)))
        throw new HttpError(502, "Notion returned incomplete pagination.");
      pages.push(...result.results.filter(page => page.object === "page" && isActivePage(page)));
      cursor = result.has_more ? result.next_cursor : null;
    } while (cursor);
    return pages;
  }
}

export function uuid(value: unknown): string {
  if (typeof value !== "string" || !/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(value.trim()))
    throw new HttpError(400, "Enter a valid Notion ID.");
  const raw = value.trim().toLowerCase().replaceAll("-", "");
  return [raw.slice(0, 8), raw.slice(8, 12), raw.slice(12, 16), raw.slice(16, 20), raw.slice(20)].join("-");
}
export const text = (value: string) => [{ type: "text", text: { content: value } }];
export const plain = (value?: Text[]) => value?.map(part => part.plain_text ?? part.text?.content ?? "").join("") ?? "";
export const number = (value: number) => ({ number: value });
export const select = (name: string) => ({ select: name ? { name } : null });
export const relation = (id: string) => ({ relation: [{ id }] });
export const dateFilter = (operation: string, value: string) => ({ property: "Datum", date: { [operation]: value } });
