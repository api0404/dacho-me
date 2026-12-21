import {
  object,
  type JsonObject,
  type Transport,
  ProviderHttpError,
} from "./http.js";
const field = /^[A-Za-z_][A-Za-z_0-9]{0,47}$/;
const statusFields = new Set([
  "status",
  "state",
  "is_active",
  "active",
  "is_current",
  "current",
  "archived",
  "is_archived",
  "completed",
  "is_completed",
  "hasMore",
]);
const statusValues = new Set([
  "active",
  "current",
  "doing",
  "done",
  "completed",
  "archived",
  "draft",
  "published",
  "started",
  "not_started",
  "pending",
  "paused",
  "in_progress",
  "finished",
  "inactive",
  "deleted",
  "scheduled",
]);
export function shape(value: unknown, limit = 90) {
  const fields = new Map<
    string,
    { types: Set<string>; counts: Set<number>; states: Set<string> }
  >();
  let visited = 0;
  function visit(item: unknown, path: string, depth: number, key = "") {
    if (visited++ >= 2500 || depth > 9) return;
    const kind =
      item === null || item === undefined
        ? "null"
        : Array.isArray(item)
          ? "array"
          : typeof item;
    if (!fields.has(path)) {
      if (fields.size >= limit) return;
      fields.set(path, {
        types: new Set(),
        counts: new Set(),
        states: new Set(),
      });
    }
    const row = fields.get(path)!;
    row.types.add(kind);
    if (Array.isArray(item)) {
      row.counts.add(item.length);
      for (const v of item.length > 6
        ? [...item.slice(0, 4), ...item.slice(-2)]
        : item)
        visit(v, path + "[]", depth + 1);
    } else if (item && typeof item === "object") {
      for (const [raw, v] of Object.entries(item).slice(0, 80)) {
        const safe = field.test(raw) ? raw : "*";
        visit(v, path + "." + safe, depth + 1, safe);
      }
    } else if (
      statusFields.has(key) &&
      (typeof item === "boolean" ||
        (typeof item === "string" && statusValues.has(item.toLowerCase())))
    )
      row.states.add(String(item).toLowerCase());
  }
  visit(value, "$", 0);
  return [...fields].map(([path, row]) => ({
    path,
    types: [...row.types].sort(),
    ...(row.counts.size
      ? { counts: [...row.counts].sort((a, b) => a - b).slice(0, 8) }
      : {}),
    ...(row.states.size ? { states: [...row.states].sort().slice(0, 20) } : {}),
  }));
}
export function pullProgramSections(payload: JsonObject) {
  const result: JsonObject = {};
  let data: JsonObject;
  try {
    data = object(payload.data);
  } catch {
    return result;
  }
  for (const [key, value] of Object.entries(data)) {
    if (
      ["paged", "unpaged"].includes(key) &&
      value &&
      typeof value === "object" &&
      !Array.isArray(value)
    ) {
      const tables: JsonObject = {};
      for (const [name, section] of Object.entries(value)) {
        if (!field.test(name)) continue;
        if (!/program|routine|template/i.test(name)) {
          tables[name] = null;
          continue;
        }
        if (/log/i.test(name)) continue;
        if (name === "user_program" && section && typeof section === "object") {
          const r = object(section),
            decoded: JsonObject[] = [];
          if (Array.isArray(r.updated))
            for (const item of r.updated.slice(0, 8)) {
              if (!item || typeof item !== "object" || Array.isArray(item))
                continue;
              const plan: JsonObject = {};
              for (const k of ["weeks", "weekdays", "variations"]) {
                let v = item[k];
                if (typeof v === "string" && v.length <= 8000000)
                  try {
                    v = JSON.parse(v);
                  } catch {}
                plan[k] = v ?? null;
              }
              decoded.push(plan);
            }
          tables[name] = { decoded, hasMore: r.hasMore ?? null };
        } else tables[name] = section;
      }
      result[key] = tables;
    } else if (field.test(key))
      result[key] = /program/i.test(key) && !/log/i.test(key) ? value : null;
  }
  return result;
}
export function detailCandidates(payload: JsonObject) {
  let items: unknown;
  try {
    items = object(payload.data).rows;
  } catch {
    return [];
  }
  if (!Array.isArray(items)) return [];
  const found = new Map<string, boolean>();
  for (const row of items.slice(0, 200)) {
    if (
      !row ||
      typeof row !== "object" ||
      typeof row.program_id !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(row.program_id)
    )
      continue;
    const active =
      row.is_active === true ||
      row.active === true ||
      ["active", "doing", "in_progress", "current"].includes(
        String(row.status ?? "").toLowerCase(),
      );
    found.set(row.program_id, (found.get(row.program_id) ?? false) || active);
  }
  return [...found]
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 2)
    .map(([id]) => id);
}
export const boostcampHeaders = (token: string) => ({
  Authorization: "FirebaseIdToken:" + token,
  Origin: "https://www.boostcamp.app",
  Referer: "https://www.boostcamp.app/",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  Accept: "*/*",
  "Content-Type": "application/json; charset=UTF-8",
});
export async function inspectProgramApi(
  send: Transport,
  token: string,
  pull: JsonObject,
  discovery: boolean,
  onHome: (home: JsonObject) => void,
) {
  const sources: {
    source: string;
    status: string;
    fields: ReturnType<typeof shape>;
  }[] = [];
  const deadline = Date.now() + 40000;
  let blocked = false;
  const add = (source: string, value: JsonObject) => {
    if (discovery)
      sources.push({
        source,
        status: value.success === false || value.error ? "invalid" : "ok",
        fields: value.success === false || value.error ? [] : shape(value),
      });
  };
  if (discovery) add("sync_pull_program_tables", pullProgramSections(pull));
  async function get(source: string, path: string, body: unknown) {
    if (blocked || Date.now() >= deadline) {
      if (discovery)
        sources.push({ source, status: "not_available", fields: [] });
      return {};
    }
    try {
      const result = await send(
        "https://newapi.boostcamp.app/api/www/" + path,
        body,
        boostcampHeaders(token),
        {
          attempts: 1,
          timeout: Math.min(8000, Math.max(1, deadline - Date.now())),
          retry: false,
        },
      );
      add(source, result);
      return result;
    } catch (error) {
      if (error instanceof ProviderHttpError && error.status === 429)
        blocked = true;
      if (discovery)
        sources.push({ source, status: "unavailable", fields: [] });
      return {};
    }
  }
  const home = await get("home_programs", "home/programs", {
    timezone_offset: 0,
  });
  onHome(home);
  if (discovery) {
    const enrolled = await get("enrolled_programs", "user_programs/list", {});
    for (const [i, id] of detailCandidates(enrolled).entries())
      await get("program_details_" + (i + 1), "programs/get", { id });
  }
  return {
    checkedAt: new Date().toISOString(),
    state: "discovery_only" as const,
    sources,
  };
}
