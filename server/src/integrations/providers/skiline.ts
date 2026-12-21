import { z } from "zod";
import { ProviderFailure, type PullAdapter } from "../runtime/registry.js";
import {
  snapshotSchema,
  graphSchema,
  type SkiSnapshot,
} from "./skiline-model.js";
const origin = "https://app.skiline.cc";
const base = "https://skiline-myskiline-widget.destos01.prod.alturos.com/api/";
const MAX_BYTES = 8 * 1024 * 1024;
type Route =
  | "getUser"
  | "getTickets"
  | "getData"
  | "getTicketGraph"
  | "requestLogin"
  | "login";
const object = z.record(z.string(), z.unknown());
const rows = z.array(object);
const id = z
  .union([z.string().min(1).max(200), z.number().int().safe()])
  .transform(String);
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ProviderFailure("invalid_response");
  return result.data;
}
function retryDate(value: string | null) {
  if (!value) return null;
  const stamp = /^\d{1,9}$/.test(value)
    ? Date.now() + Number(value) * 1000
    : Date.parse(value);
  return Number.isFinite(stamp) ? new Date(stamp) : null;
}
export function validSession(token: string) {
  if (token.length > 16384 || !/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token))
    throw new ProviderFailure("auth_required");
  try {
    const claims = JSON.parse(
      Buffer.from(token.split(".")[1], "base64url").toString("utf8"),
    ) as { exp?: unknown };
    if (
      typeof claims.exp !== "number" ||
      !Number.isFinite(claims.exp) ||
      claims.exp * 1000 <= Date.now()
    )
      throw Error();
  } catch {
    throw new ProviderFailure("auth_required");
  }
  return token;
}
class Client {
  private last = 0;
  constructor(
    private readonly token?: string,
    private readonly transport = globalThis.fetch,
  ) {}
  async read(
    route: Route,
    params: Record<string, string> = {},
    authenticated = true,
  ) {
    if (authenticated && !this.token)
      throw new ProviderFailure("auth_required");
    const query = new URLSearchParams({ config: "skiline", ...params });
    if (authenticated) query.set("authToken", validSession(this.token!));
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, 1000 - (Date.now() - this.last))),
    );
    this.last = Date.now();
    // Fixed upstream and no redirects: credentials cannot follow a provider redirect.
    // Never log URL, token, email/code or response body.
    try {
      const response = await this.transport(base + route + "?" + query, {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
        headers: {
          Accept: "application/json",
          Origin: origin,
          Referer: origin + "/",
          "Cache-Control": "no-store",
        },
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 429)
          throw new ProviderFailure(
            "rate_limited",
            retryDate(response.headers.get("Retry-After")),
          );
        if (authenticated && [401, 403].includes(response.status))
          throw new ProviderFailure("auth_required");
        throw new ProviderFailure("unavailable");
      }
      if (!response.body) throw new ProviderFailure("invalid_response");
      const reader = response.body.getReader(),
        chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_BYTES) {
            await reader.cancel();
            throw new ProviderFailure("invalid_response");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const data = parse(
        object,
        JSON.parse(Buffer.concat(chunks).toString("utf8")),
      );
      if (data.errorCode === "AUTHTOKEN_INVALID")
        throw new ProviderFailure("auth_required");
      if (data.key === "RATE_LIMITED" || data.key === "TOO_MANY_ATTEMPTS")
        throw new ProviderFailure("rate_limited");
      if (
        data.isError ||
        data.errorCode ||
        data.error ||
        typeof data.key === "string"
      )
        throw new ProviderFailure(
          authenticated ? "invalid_response" : "auth_required",
        );
      return data;
    } catch (error) {
      if (error instanceof ProviderFailure) throw error;
      throw new ProviderFailure("unavailable");
    }
  }
  async account() {
    const profile = await this.read("getUser", { locale: "en" });
    const user = parse(object, profile.user);
    if (user.id === null || user.id === undefined)
      throw new ProviderFailure("auth_required");
    return parse(id, user.id);
  }
}
export async function requestCode(email: string) {
  const value = await new Client().read(
    "requestLogin",
    {
      email,
      url: origin + "/en/pages/myskiline",
      title: "Skiline",
      locale: "en",
    },
    false,
  );
  if (!(Number(value.timeout) > 0))
    throw new ProviderFailure("invalid_response");
  return { sent: true };
}
export async function exchangeCode(email: string, code: string) {
  const value = await new Client().read(
    "login",
    { email, code, locale: "en" },
    false,
  );
  if (!value.userExists || typeof value.authToken !== "string")
    throw new ProviderFailure("auth_required");
  return validSession(value.authToken);
}
const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(
    keys
      .filter((k) => o[k] !== undefined && o[k] !== null)
      .map((k) => [k, o[k]]),
  );
export type SkiSelection = {
  season: number;
  graphReads: { id: string; at: string | null }[];
  refreshSince?: string;
};
export const skilineAdapter: PullAdapter<SkiSnapshot, SkiSelection> = {
  id: "skiline",
  account: (secret) => new Client(secret).account(),
  async pull(secret, expectedAccount, { season, graphReads, refreshSince }) {
    const c = new Client(secret),
      accountId = await c.account();
    if (accountId !== expectedAccount)
      throw new ProviderFailure("account_mismatch");
    const ticketData = await c.read("getTickets", { locale: "en" });
    const tickets = parse(rows, ticketData.tickets).map((t) =>
      pick(t, ["id", "resortId", "validFrom", "validUntil", "createdDate"]),
    );
    const data = await c.read("getData", {
      locale: "en",
      season: String(season),
    });
    const details = new Map(
      parse(rows, data.skiingDays ?? []).map((d) => [parse(id, d.id), d]),
    );
    const resorts = new Map(
      parse(rows, data.resorts ?? []).map((r) => [parse(id, r.id), r]),
    );
    const days = parse(rows, data.items)
      .filter((i) => i.type === "SkiingDay")
      .map((i) => {
        const dayId = parse(id, i.id),
          detail = details.get(dayId) ?? {};
        const resortId = i.origin ?? detail.resortId;
        const stats = parse(
          object,
          typeof i.data === "string" ? JSON.parse(i.data) : (i.data ?? {}),
        );
        return {
          ...pick(i, ["date", "duration"]),
          id: dayId,
          ticketId: detail.ticketId,
          resortId,
          resort: pick(resorts.get(String(resortId)) ?? {}, [
            "name",
            "timeZoneId",
          ]),
          ...pick(stats, ["liftCount", "verticalMeters", "slopeDistance"]),
        };
      });
    // Validate before requesting IDs; no IDs supplied by the browser are used for graph reads.
    const normalized = parse(snapshotSchema, {
      accountId,
      tickets,
      seasons: [{ season, days, graphs: [] }],
    });
    const previous = new Map(graphReads.map((g) => [g.id, g.at]));
    // Missing graphs first, then least recently checked. A later pull advances coverage.
    const needsGraph = (id: string) =>
      !previous.get(id) ||
      (refreshSince !== undefined && previous.get(id)! < refreshSince);
    const candidates = [...normalized.seasons[0].days]
      .filter((d) => refreshSince === undefined || needsGraph(d.id))
      .sort(
        (a, b) =>
          (previous.get(a.id) ?? "").localeCompare(previous.get(b.id) ?? "") ||
          b.date.localeCompare(a.date) ||
          a.id.localeCompare(b.id),
      );
    const graphs = [];
    let graphFailure: ProviderFailure | undefined;
    for (const d of candidates.slice(0, 12)) {
      try {
        const data = await c.read("getTicketGraph", { skiingDayId: d.id });
        const g = parse(object, data.ticketGraph);
        const detail = parse(graphSchema, {
          skiingDayId: d.id,
          ...pick(g, [
            "minX",
            "maxX",
            "stepX",
            "minY",
            "maxY",
            "stepY",
            "skiingDay",
            "graphData",
          ]),
        });
        if (detail.skiingDay.id !== undefined && detail.skiingDay.id !== d.id)
          throw new ProviderFailure("invalid_response");
        graphs.push({ detail });
      } catch (error) {
        graphFailure =
          error instanceof ProviderFailure
            ? error
            : new ProviderFailure("invalid_response");
        // A malformed individual profile must not prevent later profiles from being fetched.
        if (graphFailure.code !== "invalid_response") break;
      }
    }
    const value = parse(snapshotSchema, {
      accountId,
      tickets,
      seasons: [{ season, days, graphs }],
    });
    const fetched = new Set(graphs.map((g) => String(g.detail.skiingDayId)));
    const missing = candidates.some(
      (d) => needsGraph(d.id) && !fetched.has(d.id),
    );
    return { value, partial: !!graphFailure || missing, failure: graphFailure };
  },
};
