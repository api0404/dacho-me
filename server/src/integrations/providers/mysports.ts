const origin = "https://member.gym-pod.de";
export const directoryTenant = "gympod";
const defaultFacilityGroup = "BRANDEDAPP-A7719B0E9AF04A0EBDA5B35FB1E3AEE0";

export class ProviderError extends Error {
  constructor(
    readonly status: number,
    readonly retryAt: number | null = null,
  ) {
    super("GYMPOD request failed.");
  }
}

export interface StudioIdentity {
  tenant: string;
  external_id: string;
  time_zone: string;
}
type Cookie = { value: string; expires: number | null };
export type MemberSession = Record<string, Cookie>;
export type Hour = {
  start: number;
  end: number;
  percentage: number;
  current: boolean;
};
export type Forecast = { start: number; percentage: number };
const hour = 3_600_000;

function percentage(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 100
  )
    throw new ProviderError(502);
  return value;
}

function time(value: unknown) {
  if (
    typeof value !== "string" ||
    !/(?:Z|[+-]\d\d:\d\d)(?:\[[^\]]+\])?$/.test(value)
  )
    throw new ProviderError(502);
  const parsed = Date.parse(value.replace(/\[[^\]]+\]$/, ""));
  if (!Number.isFinite(parsed)) throw new ProviderError(502);
  return parsed;
}

export function todayHours(value: unknown): Hour[] {
  if (!Array.isArray(value) || value.length > 26) throw new ProviderError(502);
  return value.map((row) => {
    if (!row || typeof row.current !== "boolean") throw new ProviderError(502);
    const start = time(row.startTime);
    const end = time(row.endTime);
    if (start >= end) throw new ProviderError(502);
    return {
      start,
      end,
      current: row.current,
      percentage: percentage(row.percentage),
    };
  });
}

export function currentHour(hours: Hour[], received: number) {
  const matches = hours.filter(
    (row) => row.current && row.start <= received && row.end > received,
  );
  if (matches.length > 1) throw new ProviderError(502);
  return matches[0] ?? null;
}

const formats = new Map<string, Intl.DateTimeFormat>();
export function localHour(timestamp: number, zone: string) {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formats.set(zone, format);
  }
  const parts = Object.fromEntries(
    format.formatToParts(timestamp).map((item) => [item.type, item.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday.toUpperCase(),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

export function nextLocalHour(after: number, zone: string) {
  const minute = 60_000;
  const candidate =
    Math.floor(after / minute) * minute +
    (60 - localHour(after, zone).minute) * minute;
  const offset = localHour(candidate, zone).minute;
  if (!offset) return candidate;
  // A fractional DST shift can move the estimated boundary off the hour.
  const earlier = candidate - offset * minute;
  return earlier > after && localHour(earlier, zone).minute === 0
    ? earlier
    : candidate + (60 - offset) * minute;
}

export function weeklyForecast(
  value: unknown,
  now: number,
  slot: number,
  zone: string,
): Forecast[] {
  const days = (value as { days?: Record<string, unknown> } | null)?.days;
  if (!days || typeof days !== "object") throw new ProviderError(502);
  const profile = new Map<string, number>();
  for (const [weekday, values] of Object.entries(days)) {
    if (
      !/^(MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY)$/.test(
        weekday,
      ) ||
      !Array.isArray(values) ||
      values.length > 24
    )
      throw new ProviderError(502);
    for (const row of values) {
      if (
        !row ||
        typeof row.startTime !== "string" ||
        !/^(?:[01]\d|2[0-3]):00:00$/.test(row.startTime)
      )
        throw new ProviderError(502);
      profile.set(
        `${weekday}-${Number(row.startTime.slice(0, 2))}`,
        percentage(row.percentage),
      );
    }
  }
  const result: Forecast[] = [];
  for (
    let start = nextLocalHour(slot, zone);
    start < slot + 7 * 24 * hour;
    start = nextLocalHour(start, zone)
  ) {
    if (start <= now) continue;
    const local = localHour(start, zone);
    const pct = profile.get(`${local.weekday}-${local.hour}`);
    if (pct !== undefined) result.push({ start, percentage: pct });
  }
  return result;
}

export function retryAt(value: string | null, now: number) {
  if (!value) return null;
  if (/^\d+$/.test(value)) {
    const result = now + Number(value) * 1000;
    return Number.isSafeInteger(result) ? result : null;
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(now, date) : null;
}

function cookieHeader(session: MemberSession, now: number) {
  return Object.entries(session)
    .filter(([, cookie]) => cookie.expires === null || cookie.expires > now)
    .map(([name, cookie]) => `${name}=${cookie.value}`)
    .join("; ");
}

function acceptCookies(session: MemberSession, headers: Headers, now: number) {
  for (const cookie of headers.getSetCookie()) {
    const [pair, ...attributes] = cookie
      .split(";")
      .map((value) => value.trim());
    const match =
      /^([!#$%&'*+\-.^_`|~0-9A-Za-z]+)=([\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*)$/.exec(
        pair ?? "",
      );
    if (!match) continue;
    const [, name, value] = match;
    const path = attributes
      .find((attribute) => /^path=/i.test(attribute))
      ?.slice(5);
    if (path && path !== "/" && path !== "/nox") continue;
    const seconds = attributes.find((attribute) =>
      /^max-age=-?\d+$/i.test(attribute),
    );
    const until = attributes.find((attribute) => /^expires=/i.test(attribute));
    const parsed = seconds
      ? now + Number(seconds.slice(8)) * 1000
      : until
        ? Date.parse(until.slice(8))
        : NaN;
    const expires = Number.isSafeInteger(parsed) ? parsed : null;
    if (!value || (expires !== null && expires <= now)) delete session[name];
    else session[name] = { value, expires };
  }
}

export class MySports {
  constructor(
    readonly session: MemberSession,
    private readonly transport = globalThis.fetch,
  ) {}

  get hasSession() {
    return !!cookieHeader(this.session, Date.now());
  }

  private async request(
    tenant: string,
    pathname: string,
    options: RequestInit = {},
    studioId?: string,
  ) {
    const headers = new Headers(options.headers);
    headers.set("Accept", "*/*");
    headers.set("Accept-Language", "en-GB");
    headers.set("X-Tenant", tenant);
    headers.set("X-Nox-Client-Type", "WEB");
    headers.set(
      "X-Public-Facility-Group",
      process.env.GYMPOD_PUBLIC_FACILITY_GROUP?.trim() || defaultFacilityGroup,
    );
    const studioContext = studioId
      ? `/studio/${encodeURIComponent(Buffer.from(`${tenant}:${studioId}`).toString("base64"))}`
      : "";
    headers.set("X-MS-Web-Context", studioContext);
    headers.set("X-Nox-Web-Context", studioId ? "v=1" : "");
    const cookie = cookieHeader(this.session, Date.now());
    if (cookie) headers.set("Cookie", cookie);
    const response = await this.transport(origin + pathname, {
      ...options,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(12_000),
    });
    acceptCookies(this.session, response.headers, Date.now());
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProviderError(
        response.status,
        retryAt(response.headers.get("Retry-After"), Date.now()),
      );
    }
    return response;
  }

  async login(tenant: string, username: string, password: string) {
    const response = await this.request(tenant, "/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
      },
      body: JSON.stringify({ username, password }),
    });
    await response.body?.cancel();
    if (!this.hasSession) throw new ProviderError(401);
  }

  async publicStudios(): Promise<unknown> {
    const response = await this.request(
      directoryTenant,
      "/nox/public/v1/studios",
    );
    try {
      return await response.json();
    } catch {
      throw new ProviderError(502);
    }
  }

  async utilization(
    studio: StudioIdentity,
    resource: "reveal" | "v2/today" | "v2/historic/week",
  ) {
    if (
      !/^[a-z0-9-]{1,60}$/.test(studio.tenant) ||
      !/^\d{1,20}$/.test(studio.external_id)
    )
      throw new ProviderError(400);
    const path = `/nox/v1/studios/${studio.external_id}/utilization/${resource}`;
    const response = await this.request(
      studio.tenant,
      path,
      {},
      studio.external_id,
    );
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new ProviderError(502);
    }
  }
}
