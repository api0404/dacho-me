import { createDecipheriv, createHmac } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import BetterSqlite3 from "better-sqlite3";

const [sqlitePath, priorPath, outputPath] = process.argv.slice(2);
if (!sqlitePath || !priorPath || !outputPath || !process.env.BETTER_AUTH_SECRET)
  throw new Error("Provide the frozen SQLite snapshot, prior Notion export, output path, and deployment auth secret.");
const source = new BetterSqlite3(sqlitePath, { readonly: true, fileMustExist: true });
const old = JSON.parse(await readFile(priorPath, "utf8"));
const startedAt = new Date().toISOString();
const key = createHmac("sha256", process.env.BETTER_AUTH_SECRET).update("dacho:boostcamp:credentials:v1").digest();
const canonicalId = id => typeof id === "string" && /^[0-9a-f]{32}$/i.test(id.replaceAll("-","")) ? id.toLowerCase() : null;
const bindings = new Map();
function accept(owner, raw, purpose, prior) {
  const id = canonicalId(raw);
  if (!id) return;
  const key = owner + ":" + id.replaceAll("-","");
  const current = bindings.get(key) ?? { owner, source: id, purposes: new Set(), prior };
  current.purposes.add(purpose);
  bindings.set(key, current);
}
for (const row of old.results) for (const purpose of row.purposes) accept(row.owner,row.source,purpose,row);
const fieldBindings = [
  ["nutrition_settings","catalog","food_catalog"],["nutrition_settings","entries","nutrition_entries"],
  ["nutrition_settings","daily","nutrition_daily"],["nutrition_settings","goals","nutrition_targets"],
  ["nutrition_target_history","source","nutrition_target_history"],["boostcamp_connections","notion_source","training_log"],
  ["training_settings","plan_source","training_plan"],["weight_settings","source","weight"],["body_measurement_sources","source","body"],
  ["body_measurement_bookings","source","body_history"],["activity_settings","source","activity"],
  ["activity_days","source","activity_history"],["goal_sources","goals","goals"],
  ["goal_sources","milestones","milestones"],["notion_ai_activity","source_id","assistant_activity"],
];
for (const [table,column,purpose] of fieldBindings) {
  if (source.pragma("table_info("+table+")").some(row => row.name === column))
    for (const row of source.prepare('SELECT DISTINCT user_id, "'+column+'" AS source FROM "'+table+'"').all())
      accept(row.user_id,row.source,purpose);
}
const secrets = new Map(source.prepare("SELECT user_id,notion_secret FROM boostcamp_connections WHERE notion_secret IS NOT NULL")
  .all().map(row => [row.user_id,row.notion_secret]));
source.close();
function decrypt(owner, sealed) {
  const bytes = Buffer.from(sealed,"base64url");
  const cipher = createDecipheriv("aes-256-gcm",key,bytes.subarray(0,12));
  cipher.setAAD(Buffer.from(JSON.stringify([owner,"notion"])));
  cipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString("utf8");
}

class ProviderError extends Error {
  constructor(status) { super("Notion request failed"); this.status = status; }
}
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve,milliseconds));
let lastRequest = 0;
async function request(token, endpoint, body) {
  for (let attempt=0;attempt<5;attempt++) {
    await sleep(Math.max(0,lastRequest + 360 - Date.now()));
    lastRequest = Date.now();
    const response = await fetch("https://api.notion.com/v1" + endpoint, {
      method: body === undefined ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(12_000),
      headers: { Authorization: "Bearer " + token, "Notion-Version": "2026-03-11", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => null);
    if (response?.ok) return response.json();
    const status = response?.status ?? 0;
    const delay = Math.min(20,Number(response?.headers.get("retry-after")) || 2 ** attempt);
    await response?.body?.cancel().catch(() => {});
    if (attempt === 4 || (status > 0 && status < 500 && status !== 429)) throw new ProviderError(status);
    await sleep(delay * 1000);
  }
  throw new ProviderError(0);
}

async function list(token, endpoint, sendCursor) {
  const rows = [], seen = new Set();
  let cursor;
  do {
    const reply = await sendCursor(token,endpoint,cursor);
    if (!Array.isArray(reply.results)) throw new Error("Invalid Notion list.");
    rows.push(...reply.results);
    cursor = reply.has_more ? reply.next_cursor : undefined;
    if (reply.has_more && (!cursor || seen.has(cursor))) throw new Error("Invalid Notion pagination.");
    seen.add(cursor);
  } while (cursor);
  return rows;
}
const results = [];
for (const { owner, source, purposes, prior } of bindings.values()) {
  const sealed = secrets.get(owner);
  if (!sealed) {
    if (prior?.problem) { results.push(prior); continue; }
    throw new Error("A previously accessible Notion source lacks credentials.");
  }
  try {
    const token = decrypt(owner,sealed);
    const schema = await request(token,"/data_sources/"+source);
    const pages = await list(token,"/data_sources/"+source+"/query",(token, url, cursor) =>
      request(token,url,{ page_size: 100, ...(cursor && { start_cursor: cursor }) }));
    const expandedRelations = [];
    for (const page of pages) for (const [property, value] of Object.entries(page.properties ?? {})) {
      if (value.type !== "relation" || !value.has_more) continue;
      const rows = await list(token,"/pages/"+page.id+"/properties/"+encodeURIComponent(decodeURIComponent(value.id)),
        (token,url,cursor) => request(token,url+"?page_size=100"+(cursor ? "&start_cursor="+encodeURIComponent(cursor) : "")));
      expandedRelations.push({ page:page.id, property, ids:rows.flatMap(row=>row.relation?.id?[row.relation.id]:[]) });
    }
    results.push({ owner, source, purposes:[...purposes], schema, pages, expandedRelations });
  } catch (error) {
    if (error instanceof ProviderError && error.status === 404 && prior?.problem) {
      results.push({ owner, source, purposes:[...purposes], problem:"http_404" });
    } else {
      console.error("Could not export a previously accessible or newly configured source (" + [...purposes].join(",") + ").");
      throw error;
    }
  }
}
await writeFile(outputPath, JSON.stringify({ startedAt, finishedAt:new Date().toISOString(), results }), { flag:"wx",mode:0o600 });
console.log(JSON.stringify({ sources:results.length, accessible:results.filter(row=>!row.problem).length,
  unavailable:results.filter(row=>row.problem).length }));
