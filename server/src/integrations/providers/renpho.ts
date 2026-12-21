import { createCipheriv, createDecipheriv } from "node:crypto";
import { z } from "zod";
import { ProviderFailure, type PullAdapter } from "../runtime/registry.js";
import {
  transport,
  object,
  rows,
  number,
  identity,
  parseProviderJson,
  ProviderHttpError,
  type JsonObject,
  type Transport,
} from "./http.js";

const accountId = z.string().regex(/^\d{1,40}$/);
const token = z.string().min(1).max(16384);
const credential = z.object({ accountId, token });
const metrics = z.strictObject({
  bmi: z.number().min(0).max(200).optional(),
  bodyfat: z.number().min(0).max(100).optional(),
  water: z.number().min(0).max(100).optional(),
  muscle: z.number().min(0).max(100).optional(),
  bmr: z.number().min(0).max(20000).optional(),
  visfat: z.number().min(0).max(1000).optional(),
  subfat: z.number().min(0).max(100).optional(),
  protein: z.number().min(0).max(100).optional(),
  bodyage: z.number().min(0).max(150).optional(),
  fatFreeWeight: z.number().min(0).max(1000).optional(),
});
export const renphoReading = z.object({
  id: z.string().min(1).max(200),
  at: z.iso.datetime({ offset: true }),
  kg: z.number().min(1).max(1000),
  metrics,
});
export type RenphoReading = z.infer<typeof renphoReading>;

// RENPHO's public app protocol uses AES-128-ECB over TLS. This is wire
// compatibility, not the encryption used for stored account credentials.
const protocolKey = Buffer.from("ed*wijdi$h6fe3ew", "utf8");
const root = "https://cloud.renpho.com/";
const paths = {
  login: "renpho-aggregation/user/login",
  device: "renpho-aggregation/device/count",
  composition: "RenphoHealth/scale/queryBodyCompositionMeasureData",
  weight: "RenphoHealth/scale/queryAllMeasureDataList",
} as const;
type Session = z.infer<typeof credential>;
const parseSecret = (secret: string) => {
  try {
    return credential.parse(JSON.parse(secret));
  } catch {
    throw new ProviderFailure("auth_required");
  }
};
export function encryptRenpho(value: unknown, emptyBytes = false) {
  const cipher = createCipheriv("aes-128-ecb", protocolKey, null);
  return Buffer.concat([
    cipher.update(emptyBytes ? "" : JSON.stringify(value), "utf8"),
    cipher.final(),
  ]).toString("base64");
}
export function decryptRenpho(value: string): unknown {
  const cipher = createDecipheriv("aes-128-ecb", protocolKey, null);
  return parseProviderJson(
    Buffer.concat([
      cipher.update(Buffer.from(value, "base64")),
      cipher.final(),
    ]).toString("utf8"),
  );
}
function ensureSession(session: Session) {
  try {
    const claim = object(
      JSON.parse(
        Buffer.from(session.token.split(".")[1] ?? "", "base64url").toString(
          "utf8",
        ),
      ),
    );
    const expiry = number(claim.exp);
    if (expiry !== null && expiry > 0 && expiry * 1000 <= Date.now())
      throw new ProviderFailure("auth_required");
  } catch (error) {
    if (error instanceof ProviderFailure) throw error;
  }
}
function failure(error: unknown, diagnostic?: Diagnostic): ProviderFailure {
  if (error instanceof ProviderFailure) return error;
  if (error instanceof ProviderHttpError) {
    if (error.status === 401 || error.status === 403)
      return new ProviderFailure("auth_required");
    if (error.status === 429) return new ProviderFailure("rate_limited");
    return new ProviderFailure("unavailable");
  }
  return new ProviderFailure("invalid_response", null, diagnostic);
}
type Diagnostic =
  | "login_response"
  | "device_list"
  | "measurement_history"
  | "measurement_record"
  | "pagination"
  | "owner";
const invalidResponse = (diagnostic: Diagnostic) =>
  new ProviderFailure("invalid_response", null, diagnostic);

function client(send: Transport, session?: Session) {
  return async (
    path: keyof typeof paths,
    payload: unknown,
    emptyBytes = false,
  ) => {
    if (session) ensureSession(session);
    const headers: Record<string, string> = {
      appVersion: "6.6.0",
      platform: "android",
    };
    if (session) {
      headers.token = session.token;
      headers.userId = session.accountId;
    }
    const diagnostic =
      path === "login"
        ? "login_response"
        : path === "device"
          ? "device_list"
          : "measurement_history";
    try {
      const result = await send(
        root + paths[path],
        { encryptData: encryptRenpho(payload, emptyBytes) },
        headers,
        { attempts: 1, timeout: 35000 },
      );
      const code = String(result.code);
      if (["401", "403"].includes(code))
        throw new ProviderFailure("auth_required");
      if (code === "429") throw new ProviderFailure("rate_limited");
      const message = result.msg ?? result.message;
      if (
        !["0", "101", "200", "20000"].includes(code) &&
        !(
          typeof message === "string" &&
          message.trim().toLowerCase() === "success"
        )
      ) {
        if (path === "login") throw new ProviderFailure("auth_required");
        throw invalidResponse(diagnostic);
      }
      if (result.data == null || result.data === "") return null;
      if (typeof result.data !== "string") throw invalidResponse(diagnostic);
      return decryptRenpho(result.data);
    } catch (error) {
      if (
        error instanceof ProviderFailure ||
        error instanceof ProviderHttpError
      )
        throw error;
      throw invalidResponse(diagnostic);
    }
  };
}
type Call = ReturnType<typeof client>;
export async function connectRenpho(
  email: string,
  password: string,
  send: Transport,
): Promise<Session> {
  try {
    const data = await client(send)("login", {
      questionnaire: {},
      login: {
        password,
        areaCode: "US",
        appRevision: "6.6.0",
        cellphoneType: "PythonScript",
        systemType: "11",
        email,
        platform: "android",
      },
      bindingList: {
        deviceTypes: Array.from({ length: 20 }, (_, i) =>
          (i + 1).toString(16).toUpperCase().padStart(2, "0"),
        ),
      },
    });
    const login = object(object(data).login);
    return credential.parse({
      accountId: identity(login.id),
      token: login.token,
    });
  } catch (error) {
    throw failure(error, "login_response");
  }
}
async function deviceInfo(call: Call) {
  for (let i = 0; i < 2; i++) {
    let data: unknown;
    try {
      data = await call("device", {}, i === 0);
    } catch (error) {
      if (
        i === 0 &&
        ((error instanceof ProviderHttpError &&
          ![401, 403, 429].includes(error.status ?? 0)) ||
          (error instanceof ProviderFailure &&
            error.diagnostic === "device_list"))
      )
        continue;
      throw error;
    }
    try {
      const scales = rows(object(data).scale ?? []);
      return scales.map((scale) => {
        const ids = scale.userIds ?? [];
        const list =
          typeof ids === "string" || typeof ids === "number" ? [ids] : ids;
        if (!Array.isArray(list) || list.some((id) => !identity(id)))
          throw new Error("Malformed scale");
        return {
          table: typeof scale.tableName === "string" ? scale.tableName : "",
          ids: list.map((id) => identity(id)),
        };
      });
    } catch {
      if (i === 1) throw invalidResponse("device_list");
    }
  }
  throw invalidResponse("device_list");
}
function extract(value: unknown): JsonObject[] {
  if (value === null) return [];
  if (Array.isArray(value)) return rows(value);
  const r = object(value);
  for (const key of ["list", "data", "records", "measurements"])
    if (Array.isArray(r[key])) return rows(r[key]);
  if (Object.hasOwn(r, "weight")) return [r];
  if (!Object.keys(r).length) return [];
  throw invalidResponse("measurement_history");
}
const maxRows = 10000;
function fingerprint(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(fingerprint).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ":" + fingerprint(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value) ?? "null";
}
async function page(
  call: Call,
  kind: "composition" | "weight",
  owner: string,
  table: string,
  pageNum: number,
  pageSize: number,
) {
  const data = await call(kind, {
    pageNum,
    pageSize,
    userIds: [owner],
    tableName: table,
  });
  try {
    return extract(data);
  } catch {
    throw invalidResponse("measurement_history");
  }
}
async function readTable(
  call: Call,
  kind: "composition" | "weight",
  owner: string,
  table: string,
) {
  const result: JsonObject[] = [],
    seen = new Set<string>();
  for (let n = 1; n <= 201; n++) {
    const items = await page(call, kind, owner, table, n, 50);
    if (!items.length) return result;
    const keys = items.map(fingerprint);
    if (keys.every((k) => seen.has(k))) throw invalidResponse("pagination");
    for (const key of keys) seen.add(key);
    result.push(...items);
    if (result.length > maxRows) throw invalidResponse("pagination");
    if (items.length < 50) return result;
  }
  throw invalidResponse("pagination");
}
async function discover(call: Call, owner: string) {
  const preferred = Number(BigInt(owner) % 24n);
  async function hasData(table: string) {
    let rejected: unknown;
    for (const kind of ["composition", "weight"] as const) {
      try {
        if ((await page(call, kind, owner, table, 1, 1)).length) return true;
      } catch (error) {
        const reason = failure(error);
        if (reason.code === "auth_required" || reason.code === "rate_limited")
          throw reason;
        rejected = reason;
      }
    }
    if (rejected) throw rejected;
    return false;
  }
  const expected = "measurements_info_" + preferred;
  if (await hasData(expected)) return [expected];
  const found: string[] = [];
  for (let i = 0; i < 24; i++)
    if (i !== preferred && (await hasData("measurements_info_" + i)))
      found.push("measurements_info_" + i);
  return found;
}
export function normalizeRenpho(
  row: JsonObject,
  owner: string,
  now = Date.now(),
): RenphoReading {
  if (identity(row.bUserId || row.userId) !== owner)
    throw new ProviderFailure("account_mismatch");
  let ts = number(row.timeStamp || row.time_stamp);
  const kg = number(row.weight);
  if (ts === null || kg === null || kg < 1 || kg > 1000)
    throw invalidResponse("measurement_record");
  if (ts > 1e12) ts /= 1000;
  if (ts < 946684800 || ts > now / 1000 + 300)
    throw invalidResponse("measurement_record");
  const at = new Date(ts * 1000).toISOString(),
    data: Record<string, number> = {};
  for (const key of Object.keys(metrics.shape)) {
    const value = number(row[key]);
    if (value !== null && value > 0) data[key] = value;
  }
  const id = row.id != null ? String(row.id).slice(0, 200) : at;
  const parsed = renphoReading.safeParse({ id, at, kg, metrics: data });
  if (!parsed.success) throw invalidResponse("measurement_record");
  return parsed.data;
}
export async function fetchRenpho(session: Session, send: Transport) {
  try {
    const call = client(send, session),
      scales = await deviceInfo(call);
    let tables = [
      ...new Set(
        scales
          .filter((s) => s.table && s.ids.includes(session.accountId))
          .map((s) => s.table),
      ),
    ];
    if (!tables.length) tables = await discover(call, session.accountId);
    const measurements = new Map<string, JsonObject>();
    let receivedRecords = false;
    for (const table of tables.sort()) {
      let data = await readTable(call, "composition", session.accountId, table);
      if (!data.length)
        data = await readTable(call, "weight", session.accountId, table);
      receivedRecords ||= data.length > 0;
      for (const row of data) {
        if (identity(row.bUserId || row.userId) !== session.accountId) continue;
        const key =
          table + ":" + fingerprint(row.id ?? [row.timeStamp, row.weight]);
        measurements.set(key, row);
        if (measurements.size > maxRows) throw invalidResponse("pagination");
      }
    }
    if (receivedRecords && !measurements.size) throw invalidResponse("owner");
    return [...measurements.values()]
      .map((row) => normalizeRenpho(row, session.accountId))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  } catch (error) {
    throw failure(error);
  }
}
export async function loginRenpho(email: string, password: string) {
  return JSON.stringify(
    await connectRenpho(email, password, transport(AbortSignal.timeout(90000))),
  );
}
export const renphoAdapter: PullAdapter<RenphoReading[], { sync: true }> = {
  id: "renpho",
  async account(secret) {
    const session = parseSecret(secret);
    try {
      await deviceInfo(client(transport(AbortSignal.timeout(90000)), session));
      return session.accountId;
    } catch (error) {
      throw failure(error);
    }
  },
  async pull(secret, expectedAccount) {
    const session = parseSecret(secret);
    if (session.accountId !== expectedAccount)
      throw new ProviderFailure("account_mismatch");
    return {
      value: await fetchRenpho(session, transport(AbortSignal.timeout(480000))),
      partial: false,
    };
  },
};
