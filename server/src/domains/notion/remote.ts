import { setTimeout as delay } from "node:timers/promises";
import { HttpError } from "../../shared/errors.js";
import { projections, schemaAdditions, projectionSchemaVersion, type Kind, type Field } from "./projections.js";

export const notionVersion = "2025-09-03";
type ObjectValue = Record<string, unknown>;
export function record(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(502, "Unexpected Notion response.");
  return value as ObjectValue;
}
export function notionId(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9]{8}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{12}$/i.test(value))
    throw new HttpError(400, "Enter a Notion ID (not a URL).");
  const raw = value.replaceAll("-", "").toLowerCase();
  return [raw.slice(0,8),raw.slice(8,12),raw.slice(12,16),raw.slice(16,20),raw.slice(20)].join("-");
}
export class NotionThrottle extends HttpError {
  constructor(readonly retryAfterSeconds: number) {
    super(503, "Notion rate limit reached. Retry later.");
  }
}

type Fetch = typeof fetch;
export class NotionClient {
  private lastRequest = 0;
  constructor(private token: string, private fetcher: Fetch = fetch,
    private onThrottle?: (seconds: number) => Promise<void>,
    private waitForRequestSlot?: () => Promise<void>) {}
  async request(method: string, path: string, body?: unknown): Promise<ObjectValue> {
    if (this.waitForRequestSlot) await this.waitForRequestSlot();
    else {
      await delay(Math.max(0, 350 - (Date.now() - this.lastRequest)));
      this.lastRequest = Date.now();
    }
    let response: Response;
    try {
      response = await this.fetcher("https://api.notion.com/v1" + path, {
        method, redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { Authorization: "Bearer " + this.token, "Notion-Version": notionVersion, "Content-Type": "application/json" },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new HttpError(502, "Notion request failed; remote outcome may be unknown."); }
    if (!response.ok) {
      // Never include upstream messages or payloads (they can contain personal data).
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 429) {
        const retryAfter = response.headers.get("Retry-After");
        const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 30;
        const wait = Number.isSafeInteger(seconds) && seconds > 0 ? Math.min(seconds, 2147483647) : 30;
        await this.onThrottle?.(wait);
        throw new NotionThrottle(wait);
      }
      if ([401,403,404].includes(response.status))
        throw new HttpError(409, "Check the Notion token and managed destination permissions.");
      throw new HttpError(502, "Notion returned HTTP " + response.status + ".");
    }
    try { return record(await response.json()); }
    catch { throw new HttpError(502, "Unexpected Notion response."); }
  }
  async provision(parent: string, kind: Kind, namespace: string) {
    return this.provisionProperties(parent,"dacho.me — " + projections[kind].title + " (" + namespace.slice(0,8) + ")",schema(kind));
  }
  async provisionProperties(parent:string,title:string,fields:Record<string,string>) {
    const result = await this.request("POST", "/databases", {
      parent: { type: "page_id", page_id: parent },
      title: richText(title),
      initial_data_source: { properties: Object.fromEntries(Object.entries(fields).map(([name,type]) => [name,{ [type]: {} }])) },
    });
    const sources = result.data_sources;
    if (result.object !== "database" || record(result.parent).page_id !== parent || !Array.isArray(sources) || sources.length !== 1)
      throw new HttpError(502, "Could not identify the new Notion data source.");
    return { database: notionId(result.id), source: notionId(record(sources[0]).id) };
  }
  async assertDatabaseParent(database: string, parent: string) {
    const data = await this.request("GET", "/databases/" + database);
    if (data.object !== "database" || data.id !== database || record(data.parent).page_id !== parent || data.in_trash === true || data.archived === true)
      throw new HttpError(409, "The managed database is no longer under the authorized parent.");
    return data;
  }
  async assertSchema(source: string, database: string, kind: Kind, parent?:string) {
    const fields=schema(kind), additions=schemaAdditions[kind];
    if(!parent||!additions)return this.assertProperties(source,database,fields);
    const properties=await this.sourceProperties(source,database);
    const missing:Record<string,unknown>={};
    for(const [name,type] of Object.entries(fields)){
      if(Object.hasOwn(properties,name)){
        if(record(properties[name]).type!==type)throw new HttpError(409,"Notion schema changed. Restore the managed properties before syncing.");
      }else if(Object.hasOwn(additions,name)){
        missing[name]={[type]:{}};
      }else throw new HttpError(409,"Notion schema changed. Restore the managed properties before syncing.");
    }
    if(!Object.keys(missing).length)return;
    await this.assertDatabaseParent(database,parent);
    // PATCH only newly introduced properties, never existing property types or IDs.
    await this.request("PATCH","/data_sources/"+source,{properties:missing});
    await this.assertDatabaseParent(database,parent);
    await this.assertProperties(source,database,fields);
  }
  private async sourceProperties(source:string,database:string) {
    const data = await this.request("GET", "/data_sources/" + source);
    if (data.object !== "data_source" || data.id !== source || record(data.parent).database_id !== database || data.in_trash === true || data.archived === true)
      throw new HttpError(409, "Notion data source ownership changed.");
    return record(data.properties);
  }
  async assertProperties(source:string,database:string,fields:Record<string,string>) {
    const properties=await this.sourceProperties(source,database);
    for (const [name, type] of Object.entries(fields)) {
      if (!properties[name] || record(properties[name]).type !== type)
        throw new HttpError(409, "Notion schema changed. Restore the managed properties before syncing.");
    }
  }
  async pageInSource(id: string, source: string) {
    const page = await this.request("GET", "/pages/" + id);
    if (page.object !== "page" || page.id !== id || record(page.parent).data_source_id !== source)
      throw new HttpError(409, "A managed page moved or its identity changed.");
    return page;
  }
  async managedPage(id: string, source: string, key: string) {
    const page = await this.pageInSource(id, source);
    if (textValue(record(record(page.properties)["Record key"]).rich_text) !== key)
      throw new HttpError(409, "The managed record key changed.");
    return page;
  }
  async list(source: string, prefix: string) {
    const pages = new Map<string, { id: string; properties: ObjectValue }>();
    const cursors = new Set<string>();
    const ids = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 30; page++) {
      const result = await this.request("POST", "/data_sources/" + source + "/query", {
        page_size: 100, filter: { property: "Record key", rich_text: { starts_with: prefix } },
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      if (!Array.isArray(result.results)) throw new HttpError(502, "Invalid Notion page list.");
      for (const raw of result.results) {
        const p = record(raw), properties = record(p.properties);
        if (p.object !== "page" || record(p.parent).data_source_id !== source)
          throw new HttpError(409, "Unexpected Notion page parent.");
        const key = textValue(record(properties["Record key"]).rich_text);
        const id = notionId(p.id);
        if (p.in_trash === true || p.archived === true) continue;
        if (!key.startsWith(prefix) || pages.has(key) || ids.has(id)) throw new HttpError(409, "Duplicate or invalid managed record key.");
        ids.add(id);
        pages.set(key, { id, properties });
      }
      if (result.has_more === false) return pages;
      if (result.has_more !== true || typeof result.next_cursor !== "string" || !result.next_cursor || cursors.has(result.next_cursor)) throw new HttpError(502, "Invalid Notion pagination.");
      cursor = result.next_cursor;
      cursors.add(cursor);
    }
    throw new HttpError(409, "Notion source exceeds the reconciliation limit.");
  }
}

export const richText = (value: string) => value ? [{ type: "text", text: { content: value.slice(0,2000) } }] : [];
export function textValue(value: unknown) {
  if (!Array.isArray(value)) throw new HttpError(502, "Invalid Notion text property.");
  return value.map(part => {
    const p = record(part);
    return typeof p.plain_text === "string" ? p.plain_text : String(record(p.text).content ?? "");
  }).join("");
}
export function schema(kind: Kind): Record<string, Field | "title"> {
  return { Name: "title", "Record key": "rich_text", "Canonical ID": "rich_text", "Schema version": "number", ...projections[kind].fields };
}
type Scalar = string | number | boolean | null;
export function notionProperties(kind: Kind, key: string, name: string, fields: Record<string, Scalar>) {
  if (key.length > 2000) throw new HttpError(409, "Record key exceeds Notion limits.");
  const output: Record<string, ObjectValue> = { Name: { title: richText(name || key) },
    "Record key": { rich_text: richText(key) }, "Canonical ID": { rich_text: richText(key.split(":").slice(2).join(":") || key) }, "Schema version": { number: projectionSchemaVersion(kind) } };
  for (const [field, type] of Object.entries(projections[kind].fields) as [string,Field][]) {
    const value = fields[field] ?? null;
    if (type === "rich_text") output[field] = { rich_text: richText(value === null ? "" : String(value)) };
    if (type === "date") output[field] = { date: value === null ? null : { start: String(value) } };
    if (type === "number") output[field] = { number: typeof value === "number" && Number.isFinite(value) ? value : null };
    if (type === "checkbox") output[field] = { checkbox: value === true };
  }
  return output;
}
export function sameProperties(actual: ObjectValue, expected: Record<string,ObjectValue>) {
  return Object.entries(expected).every(([name, value]) => {
    if(!Object.hasOwn(actual,name))return false;
    const current = record(actual[name]);
    const type = Object.keys(value)[0];
    const a = current[type], b = value[type];
    if (type === "title" || type === "rich_text") return textValue(a) === textValue(b);
    if (type === "date") {
      if (a !== null && record(a).end != null) return false;
      const x = a === null ? null : record(a).start;
      const y = b === null ? null : record(b).start;
      if (typeof x === "string" && typeof y === "string" && x.includes("T") && y.includes("T"))
        return Date.parse(x) === Date.parse(y);
      return x === y;
    }
    return a === b;
  });
}
