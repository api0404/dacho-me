import { setTimeout as delay } from "node:timers/promises";
import { HttpError } from "../../shared/errors.js";

export const notionVersion = "2025-09-03";
type ObjectValue = Record<string, unknown>;
const propertyOptions: Record<string, string[]> = {
  Status: ["Success", "Partial", "Error"],
  Kind: ["Read", "Write", "Unknown"],
  Trigger: ["Webhook", "Polling", "Manual"],
};
function propertyDefinition(name: string, type: string) {
  return {
    [type]:
      type === "select"
        ? { options: (propertyOptions[name] ?? []).map((name) => ({ name })) }
        : {},
  };
}
export function record(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(502, "Unexpected Notion response.");
  return value as ObjectValue;
}
export function notionId(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[a-f0-9]{8}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{12}$/i.test(
      value,
    )
  )
    throw new HttpError(400, "Enter a Notion ID (not a URL).");
  const raw = value.replaceAll("-", "").toLowerCase();
  return [
    raw.slice(0, 8),
    raw.slice(8, 12),
    raw.slice(12, 16),
    raw.slice(16, 20),
    raw.slice(20),
  ].join("-");
}
export class NotionThrottle extends HttpError {
  constructor(readonly retryAfterSeconds: number) {
    super(503, "Notion rate limit reached. Retry later.");
  }
}

export class NotionRequestError extends HttpError {
  constructor(
    status: number,
    message: string,
    readonly reason: string,
    readonly upstreamStatus?: number,
  ) {
    super(status, message);
  }
}

export class NotionPageIdentityError extends HttpError {
  constructor() {
    super(409, "A managed page moved or its identity changed.");
  }
}

const notionErrorCodes = new Set([
  "invalid_json",
  "invalid_request_url",
  "invalid_request",
  "invalid_grant",
  "validation_error",
  "missing_version",
  "unauthorized",
  "restricted_resource",
  "object_not_found",
  "conflict_error",
  "internal_server_error",
  "bad_gateway",
  "service_unavailable",
  "database_connection_unavailable",
  "gateway_timeout",
]);
const networkErrorCodes = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
  "CERT_HAS_EXPIRED",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

type Fetch = typeof fetch;
export class NotionClient {
  private lastRequest = 0;
  constructor(
    private token: string,
    private fetcher: Fetch = fetch,
    private onThrottle?: (seconds: number) => Promise<void>,
    private waitForRequestSlot?: () => Promise<void>,
  ) {}
  async request(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<ObjectValue> {
    if (this.waitForRequestSlot) await this.waitForRequestSlot();
    else {
      await delay(Math.max(0, 350 - (Date.now() - this.lastRequest)));
      this.lastRequest = Date.now();
    }
    let response: Response;
    try {
      response = await this.fetcher("https://api.notion.com/v1" + path, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: "Bearer " + this.token,
          "Notion-Version": notionVersion,
          "Content-Type": "application/json",
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const cause = error instanceof Error ? error.cause : undefined;
      const code =
        cause && typeof cause === "object" && "code" in cause
          ? cause.code
          : undefined;
      const reason =
        error instanceof Error && error.name === "TimeoutError"
          ? "request_timeout"
          : typeof code === "string" && networkErrorCodes.has(code)
            ? code
            : "request_failed";
      throw new NotionRequestError(
        502,
        "Notion request failed; remote outcome may be unknown.",
        reason,
      );
    }
    if (!response.ok) {
      // Never include upstream messages or payloads (they can contain personal data).
      if (response.status === 429) {
        await response.body?.cancel().catch(() => undefined);
        const retryAfter = response.headers.get("Retry-After");
        const seconds =
          retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 30;
        const wait =
          Number.isSafeInteger(seconds) && seconds > 0
            ? Math.min(seconds, 2147483647)
            : 30;
        await this.onThrottle?.(wait);
        throw new NotionThrottle(wait);
      }
      const upstream = await response.json().catch(() => null);
      const reason = notionErrorCodes.has(upstream?.code)
        ? upstream.code
        : "upstream_http_error";
      if ([401, 403, 404].includes(response.status))
        throw new NotionRequestError(
          409,
          "Check the Notion token and managed destination permissions.",
          reason,
          response.status,
        );
      throw new NotionRequestError(
        502,
        "Notion returned HTTP " + response.status + ".",
        reason,
        response.status,
      );
    }
    try {
      return record(await response.json());
    } catch {
      throw new NotionRequestError(
        502,
        "Unexpected Notion response.",
        "invalid_response",
        response.status,
      );
    }
  }
  async provisionProperties(
    parent: string,
    title: string,
    fields: Record<string, string>,
  ) {
    const result = await this.request("POST", "/databases", {
      parent: { type: "page_id", page_id: parent },
      title: richText(title),
      initial_data_source: {
        properties: Object.fromEntries(
          Object.entries(fields).map(([name, type]) => [
            name,
            propertyDefinition(name, type),
          ]),
        ),
      },
    });
    const sources = result.data_sources;
    if (
      result.object !== "database" ||
      record(result.parent).page_id !== parent ||
      !Array.isArray(sources) ||
      sources.length !== 1
    )
      throw new HttpError(
        502,
        "Could not identify the new Notion data source.",
      );
    return {
      database: notionId(result.id),
      source: notionId(record(sources[0]).id),
    };
  }
  async assertDatabaseParent(database: string, parent: string) {
    const data = await this.request("GET", "/databases/" + database);
    if (
      data.object !== "database" ||
      data.id !== database ||
      record(data.parent).page_id !== parent ||
      data.in_trash === true ||
      data.archived === true
    )
      throw new HttpError(
        409,
        "The managed database is no longer under the authorized parent.",
      );
    return data;
  }
  private async sourceProperties(source: string, database: string) {
    const data = await this.request("GET", "/data_sources/" + source);
    if (
      data.object !== "data_source" ||
      data.id !== source ||
      record(data.parent).database_id !== database ||
      data.in_trash === true ||
      data.archived === true
    )
      throw new HttpError(409, "Notion data source ownership changed.");
    return record(data.properties);
  }
  async ensureProperties(
    source: string,
    database: string,
    fields: Record<string, string>,
  ) {
    const existing = await this.sourceProperties(source, database),
      missing: Record<string, unknown> = {};
    for (const [name, type] of Object.entries(fields)) {
      if (existing[name]) {
        if (record(existing[name]).type !== type)
          throw new HttpError(
            409,
            "A diagnostics property has an incompatible type.",
          );
      } else missing[name] = propertyDefinition(name, type);
    }
    if (Object.keys(missing).length)
      await this.request("PATCH", "/data_sources/" + source, {
        properties: missing,
      });
  }
  async assertProperties(
    source: string,
    database: string,
    fields: Record<string, string>,
  ) {
    const properties = await this.sourceProperties(source, database);
    for (const [name, type] of Object.entries(fields)) {
      if (!properties[name] || record(properties[name]).type !== type)
        throw new HttpError(
          409,
          "Notion schema changed. Restore the managed properties before syncing.",
        );
    }
  }
  async pageInSource(id: string, source: string) {
    const page = await this.request("GET", "/pages/" + id);
    if (
      page.object !== "page" ||
      page.id !== id ||
      record(page.parent).data_source_id !== source
    )
      throw new NotionPageIdentityError();
    return page;
  }
}

export const richText = (value: string) =>
  value ? [{ type: "text", text: { content: value.slice(0, 2000) } }] : [];
export function textValue(value: unknown) {
  if (!Array.isArray(value))
    throw new HttpError(502, "Invalid Notion text property.");
  return value
    .map((part) => {
      const p = record(part);
      return typeof p.plain_text === "string"
        ? p.plain_text
        : String(record(p.text).content ?? "");
    })
    .join("");
}
