import { mockNotionClock } from "./notion-clock.mjs";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "nutrition-tracker-test-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "test-secret-with-at-least-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { db } = await import(build + "/src/shared/database.js");
const { buildApp } = await import(build + "/src/app.js");
const { hashPassword } = await import(build + "/src/shared/security.js");
const { seal, ensureConnection } = await import(build + "/src/domains/integrations/connection-store.js");
const { catalogFields, entryFields, requestProperty } = await import(build + "/src/domains/nutrition/settings.js");
const { today, shift } = await import(build + "/src/domains/nutrition/data.js");
const host = { host: "dacho.me", origin: "https://dacho.me" };
const password = "a long test password";

function dictionary(spec) {
  return Object.fromEntries(Object.entries(spec).map(([key, type]) => [key, { type }]));
}
const stamp = () => new Date().toISOString();
const title = value => ({ title: [{ type: "text", text: { content: value } }] });
const number = value => ({ number: value });
const entryLinks = "Lebensmittel-Einträge";
const relation = (...ids) => ({ id: "food-links", type: "relation", relation: ids.map(id => ({ id })) });

function setupTenant() {
  const ids = { catalog: randomUUID(), entries: randomUUID(), daily: randomUUID(), goals: null };
  const database = randomUUID();
  const sources = new Map([
    [ids.catalog, { properties: dictionary(catalogFields) }],
    [ids.entries, { properties: { ...dictionary(entryFields),
      Lebensmittel: { type: "relation", relation: { data_source_id: ids.catalog } },
      Tageslog: { type: "relation", relation: { data_source_id: ids.daily } },
    } }],
    [ids.daily, { parent: { database_id: database }, properties: {
      ...dictionary({ Tag: "title", Datum: "date", Vollständigkeit: "select" }),
      [entryLinks]: { type: "relation", relation: { data_source_id: ids.entries } },
    } }],
  ]);
  return { ids, sources, pages: new Map(), database, goalsCreated: 0, bookingCount: 0, createFault: false, rateLimitOnce: false };
}
function addPage(tenant, source, properties) {
  const page = {
    object: "page", id: randomUUID(), properties: source === tenant.ids.daily ? { [entryLinks]: relation(), ...properties } : properties, parent: { type: "data_source_id", data_source_id: source },
    created_time: stamp(), last_edited_time: stamp(), in_trash: false,
  };
  tenant.pages.set(page.id, page);
  return page;
}
function matches(page, filter) {
  if (!filter) return true;
  if (filter.and) return filter.and.every(item => matches(page, item));
  if (filter.or) return filter.or.some(item => matches(page, item));
  const property = page.properties[filter.property];
  if (filter.relation) return property?.relation?.some(item => item.id === filter.relation.contains);
  if (filter.date) return property?.date?.start && Object.entries(filter.date).every(([key, value]) =>
    key === "on_or_after" ? property.date.start >= value : property.date.start <= value);
  for (const type of ["title", "rich_text"])
    if (filter[type]) return property?.[type]?.[0]?.text?.content === filter[type].equals;
  return false;
}
const tenants = new Map([["fixture-owner-token", setupTenant()], ["fixture-other-token", setupTenant()]]);
function fakeNotion(input, init) {
  const url = new URL(input);
  const method = init.method;
  const tenant = tenants.get(init.headers.Authorization.slice(7));
  const reply = (body, status = 200, headers = {}) => Promise.resolve(Response.json(body, { status, headers }));
  assert.equal(url.origin, "https://api.notion.com");
  assert.equal(init.headers["Notion-Version"], "2026-03-11");
  if (!tenant) return reply({}, 401);
  const [, , kind, id, sub] = url.pathname.split("/");
  if (kind === "users" && id === "me") return reply({ object: "user", type: "bot" });
  const payload = init.body ? JSON.parse(init.body) : {};
  if (kind === "databases" && id === tenant.database) return reply({
    data_sources: [...tenant.sources].map(([id, source]) => ({ id, name: source.name })),
  });
  if (kind === "data_sources") {
    const source = tenant.sources.get(id);
    if (!id && method === "POST") {
      assert.equal(payload.parent.database_id, tenant.database);
      const id = randomUUID();
      const properties = Object.fromEntries(Object.entries(payload.properties).map(([key, value]) => [key, { type: Object.keys(value)[0] }]));
      const name = payload.title[0].text.content;
      tenant.sources.set(id, { name, properties });
      tenant.goalsCreated++;
      return reply({ id, name, properties });
    }
    if (!source) return reply({}, 404);
    if (sub === "query") {
      if (tenant.rateLimitOnce) {
        tenant.rateLimitOnce = false;
        return reply({}, 429, { "retry-after": "0" });
      }
      const pages = [...tenant.pages.values()].filter(page => page.parent.data_source_id === id && !page.in_trash && matches(page, payload.filter));
      const offset = Number(payload.start_cursor || 0);
      const next = offset + (tenant.pageSize ?? 1);
      return reply({ results: pages.slice(offset, next), has_more: next < pages.length, next_cursor: String(next) });
    }
    if (method === "PATCH") for (const [name, value] of Object.entries(payload.properties))
      source.properties[name] = { type: Object.keys(value)[0] };
    return reply(source);
  }
  if (kind === "pages") {
    if (method === "POST") {
      const source = payload.parent.data_source_id;
      if (!tenant.sources.has(source)) return reply({}, 404);
      if (source === tenant.ids.entries && tenant.dropNextEntry) {
        tenant.dropNextEntry = false;
        tenant.droppedEntries = (tenant.droppedEntries ?? 0) + 1;
        return reply({}, 503);
      }
      const page = addPage(tenant, source, payload.properties);
      if (source === tenant.ids.entries) {
        tenant.bookingCount++;
        if (tenant.createFault) {
          tenant.createFault = false;
          return reply({}, 503);
        }
      }
      return reply(page);
    }
    const page = tenant.pages.get(id);
    if (!page) return reply({}, 404);
    if (sub === "properties") {
      const cursor = Number(url.searchParams.get("start_cursor") || 0);
      const full = tenant.largeRelations.get(id);
      const end = Math.min(cursor + 25, full.length);
      return reply({ results: full.slice(cursor, end).map(id => ({ type: "relation", relation: { id } })),
        has_more: end < full.length, next_cursor: end < full.length ? String(end) : null });
    }
    if (method === "PATCH") {
      if (payload.properties?.[entryLinks] && tenant.unlinkFault) {
        tenant.unlinkFault = false;
        return reply({}, 503);
      }
      Object.assign(page.properties, payload.properties);
      if (payload.in_trash) {
        page.in_trash = true;
        tenant.trashWrites = (tenant.trashWrites || 0) + 1;
        if (tenant.trashFault) { tenant.trashFault = false; return reply({}, 503); }
      }
      page.last_edited_time = stamp();
    }
    return reply(page);
  }
  return reply({}, 404);
}

test("authenticated Nutrition reads live Notion shapes and keeps records and targets scoped", async t => {
  await mockNotionClock(t);
  const prior = global.fetch;
  global.fetch = fakeNotion;
  const app = await buildApp();
  t.after(async () => { global.fetch = prior; await app.close(); db.close(); await rm(root, { recursive: true, force: true }); });
  const request = (method, url, cookie, payload) => app.inject({
    method, url, headers: { ...host, ...(cookie && { cookie }) }, payload,
  });
  async function session(id) {
    const email = id + "@example.test", now = Date.now();
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, email, 1, now, now, "user");
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, "credential", id, await hashPassword(password), now, now);
    db.prepare("INSERT INTO user_modules (user_id,files,atlas,boostcamp,nutrition) VALUES (?,0,0,1,1)").run(id);
    ensureConnection(id);
    db.prepare("UPDATE boostcamp_connections SET notion_secret=? WHERE user_id=?")
      .run(seal(id, "notion", "fixture-" + id + "-token"), id);
    const signedIn = await request("POST", "/auth/sign-in/email", null, { email, password });
    assert.equal(signedIn.statusCode, 200, signedIn.body);
    return signedIn.cookies.map(cookie => cookie.name + "=" + cookie.value).join("; ");
  }
  const owner = await session("owner"), other = await session("other");
  const primary = tenants.get("fixture-owner-token"), secondary = tenants.get("fixture-other-token");
  const anonymous = await request("GET", "/nutrition/foods");
  assert.equal(anonymous.headers["x-robots-tag"], "noindex, nofollow");
  assert.equal(anonymous.statusCode, 401);
  assert.equal((await request("GET", "/nutrition/foods", owner)).statusCode, 409);
  assert.equal((await request("PUT", "/nutrition/settings", other, primary.ids)).statusCode, 409);
  for (const [session, tenant] of [[owner, primary], [other, secondary]]) {
    const result = await request("PUT", "/nutrition/settings", session, tenant.ids);
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual(result.json().sources, tenant.ids);
  }
  const duplicate = await request("PUT", "/nutrition/settings", other, primary.ids);
  assert.equal(duplicate.statusCode, 409);
  assert.match(duplicate.json().error, /already assigned/);
  assert.deepEqual((await request("GET", "/nutrition/settings", other)).json().sources, secondary.ids);

  const foodInput = {
    name: "Yogurt", brand: "Test", category: "Dairy", unit: "g", source: "Etikett", notes: "", favorite: true,
    typical: 200, macros: { kcal: 75, protein: 9.5, carbs: 4.5, fat: 2 },
  };
  const firstFood = await request("POST", "/nutrition/foods", owner, foodInput);
  assert.equal(firstFood.statusCode, 200, firstFood.body);
  const food = firstFood.json();
  assert.equal((await request("POST", "/nutrition/foods", owner, { ...foodInput, name: "Milk", unit: "ml" })).statusCode, 200);
  primary.rateLimitOnce = true;
  const foods = await request("GET", "/nutrition/foods", owner);
  assert.equal(foods.statusCode, 200, foods.body);
  assert.equal(foods.json().foods.length, 2);
  assert.deepEqual((await request("GET", "/nutrition/foods", other)).json().foods, []);
  assert.equal((await request("PATCH", "/nutrition/foods/" + food.id, other, foodInput)).statusCode, 404);

  const day = today(), dateQuery = "/nutrition/day?date=" + day;
  assert.equal((await request("GET", dateQuery, owner)).json().totals.kcal, null);
  const booking = { day, foodId: food.id, quantity: 800, bookingId: randomUUID() };
  primary.createFault = true;
  const attempts = await Promise.all([
    request("POST", "/nutrition/entries", owner, booking),
    request("POST", "/nutrition/entries", owner, booking),
  ]);
  for (const response of attempts) assert.equal(response.statusCode, 200, response.body);
  const entry = attempts[0].json();
  assert.equal(attempts[1].json().id, entry.id);
  assert.equal(primary.bookingCount, 1);
  const raw = primary.pages.get(entry.id);
  assert.equal(raw.properties[requestProperty].rich_text[0].text.content, booking.bookingId);
  const dailyPageId = raw.properties.Tageslog.relation[0].id;
  assert.equal(primary.pages.get(dailyPageId).parent.data_source_id, primary.ids.daily);
  assert.equal(entry.macros.kcal, 600);
  assert.equal(entry.macros.protein, 76);
  assert.equal((await request("GET", dateQuery, owner)).json().totals.kcal, 600);

  await request("PATCH", "/nutrition/foods/" + food.id, owner, { ...foodInput, macros: { kcal: 100, protein: 10, carbs: 7, fat: 4 } });
  const edit = await request("PATCH", "/nutrition/entries/" + entry.id, owner, { quantity: 400, notes: "Half", revision: entry.revision });
  assert.equal(edit.statusCode, 200, edit.body);
  assert.equal(edit.json().macros.kcal, 300);
  assert.equal((await request("PATCH", "/nutrition/entries/" + entry.id, other, { quantity: 400, notes: "", revision: entry.revision })).statusCode, 404);

  // A Notion edit made outside the website must be visible on the next read.
  raw.properties["Kalorien (kcal)"] = number(320);
  assert.equal((await request("GET", dateQuery, owner)).json().totals.kcal, 320);
  const history = (await request("GET", "/nutrition/history?days=7", owner)).json().days;
  assert.equal(history.length, 7);
  assert.equal((await request("GET", "/nutrition/history?days=98", owner)).json().days.length, 98);
  assert.equal(history[0].completeness, "Vollständig");
  assert.equal(history[0].partial, false);
  const daily = primary.pages.get(dailyPageId);
  daily.properties.Vollständigkeit.select.name = "Teilweise";
  assert.equal((await request("GET", dateQuery, owner)).json().completeness, "Vollständig");
  const completion = "/nutrition/day/completion";
  assert.equal((await request("PUT", completion, owner, { day, complete: "true" })).statusCode, 400);
  assert.equal((await request("PUT", completion, owner, { day, complete: true })).statusCode, 204);
  const completedDay = (await request("GET", dateQuery, owner)).json();
  assert.equal(completedDay.completeness, "Vollständig");
  assert.equal(completedDay.partial, false);
  assert.equal((await request("GET", "/nutrition/history?days=7", owner)).json().days[0].partial, false);
  assert.equal((await request("PUT", completion, owner, { day, complete: false })).statusCode, 204);
  const excludedDay = (await request("GET", dateQuery, owner)).json();
  assert.equal(excludedDay.completeness, "Unvollständig");
  assert.equal(excludedDay.partial, true);
  assert.equal((await request("PUT", completion, owner, { day, complete: true })).statusCode, 204);
  assert.equal((await request("GET", dateQuery, owner)).json().completeness, "Vollständig");
  assert.equal((await request("PUT", completion, owner, { day: "2020-01-01", complete: true })).statusCode, 422);

  assert.equal(history[1].day, shift(day, -1));
  assert.equal(history[1].totals.kcal, null);
  const deletion = "/nutrition/entries/" + entry.id + "?revision=" + encodeURIComponent(edit.json().revision);
  const old = addPage(primary, primary.ids.entries, {
    Datum: { date: { start: day } }, "Kalorien (kcal)": number(939),
  });
  old.archived = true; // An individual Notion GET can still expose archived properties.
  daily.properties[entryLinks] = relation(entry.id, old.id);
  const otherDay = addPage(primary, primary.ids.daily, { Datum: { date: { start: shift(day, -2) } } });
  const neighbor = addPage(primary, primary.ids.entries, { Datum: { date: { start: shift(day, -2) } } });
  const unverified = randomUUID();
  otherDay.properties[entryLinks] = relation(neighbor.id, old.id, unverified);

  assert.equal((await request("GET", dateQuery, owner)).json().totals.kcal, 320);
  assert.equal((await request("DELETE", deletion, other)).statusCode, 404);
  assert.equal((await request("DELETE", "/nutrition/entries/" + entry.id + "?revision=wrong", owner)).statusCode, 409);
  assert.equal(raw.in_trash, false);

  primary.trashFault = true; // Notion committed the archive but lost the response.
  primary.unlinkFault = true; // The following relation patch must be safely retryable.
  const interrupted = await request("DELETE", deletion, owner);
  assert.equal(interrupted.statusCode, 503);
  assert.match(interrupted.json().error, /in Notion trash/);
  assert.equal(raw.in_trash, true);
  assert.deepEqual(daily.properties[entryLinks].relation, [{ id: entry.id }, { id: old.id }]);
  assert.equal((await request("GET", dateQuery, owner)).json().totals.kcal, null);

  assert.equal((await request("DELETE", deletion, owner)).statusCode, 204);
  assert.equal((await request("DELETE", deletion, owner)).statusCode, 204);
  assert.equal(primary.trashWrites, 1);
  assert.deepEqual(daily.properties[entryLinks].relation, [{ id: old.id }]);
  const finalDay = (await request("GET", dateQuery, owner)).json();
  assert.deepEqual(finalDay.totals, { kcal: null, protein: null, carbs: null, fat: null });
  assert.equal(finalDay.count, 0);
  assert.equal((await request("GET", "/nutrition/history?days=98", owner)).json().days[0].totals.kcal, null);

  const paginated = Array.from({ length: 26 }, () =>
    addPage(primary, primary.ids.entries, { Datum: { date: { start: shift(day, -3) } } }).id);
  const crowdedLog = addPage(primary, primary.ids.daily, { Datum: { date: { start: shift(day, -3) } } });
  crowdedLog.properties[entryLinks] = { ...relation(...paginated.slice(0, 25)), has_more: true };
  primary.largeRelations = new Map([[crowdedLog.id, [...paginated, old.id]]]);

  const repaired = await request("POST", "/nutrition/repair", owner);
  assert.equal(repaired.statusCode, 200, repaired.body);
  assert.deepEqual(repaired.json(), { removed: 3, unverified: 1 });
  assert.deepEqual(daily.properties[entryLinks].relation, []);
  assert.deepEqual(otherDay.properties[entryLinks].relation, [{ id: neighbor.id }, { id: unverified }]);
  assert.deepEqual(crowdedLog.properties[entryLinks].relation, paginated.map(id => ({ id })));
  assert.deepEqual((await request("POST", "/nutrition/repair", owner)).json(), { removed: 0, unverified: 1 });

  const goals = await request("PUT", "/nutrition/goals", owner, { kcal: 3250, protein: 180, fat: 100 });
  assert.equal(goals.statusCode, 200, goals.body);
  assert.equal(goals.json().goals.carbs, 408);
  const editGoals = await request("PUT", "/nutrition/goals", owner, { kcal: 3300, protein: 185, fat: 95 });
  assert.equal(editGoals.statusCode, 200, editGoals.body);
  assert.equal(primary.goalsCreated, 1);
  assert.equal((await request("GET", "/nutrition/goals", owner)).json().kcal, 3300);
  assert.equal((await request("GET", "/nutrition/goals", other)).json().kcal, 3250);
  await t.test("Nutrition MCP shares the web data, supports mixed batches, and isolates OAuth scopes", async () => {
    const issuer = "https://app.dacho.me";
    const callback = "https://claude.ai/api/mcp/auth_callback";
    const resource = issuer + "/mcp";
    const clientId = "https://claude.ai/oauth/mcp-oauth-client-metadata";
    const mcpRequest = (url, options = {}) => app.inject({ url, ...options, headers: { host: "app.dacho.me", ...options.headers } });
    const form = (url, payload, headers = {}) => mcpRequest(url, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      payload: new URLSearchParams(payload).toString(),
    });
    async function connect(permission, allowOptionalWrite = false) {
      const verifier = randomBytes(32).toString("base64url");
      const query = new URLSearchParams({
        client_id: clientId, response_type: "code", redirect_uri: callback, resource, code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      });
      if (permission) query.set("scope", permission);
      const consent = await mcpRequest("/oauth/authorize?" + query, { headers: { cookie: other } });
      assert.equal(consent.statusCode, 200, consent.body);
      if (allowOptionalWrite) assert.match(consent.body, /name="nutrition:write"/);
      const approved = await form("/oauth/authorize", {
        consent: consent.body.match(/name="consent" value="([^"]+)"/)[1], decision: "allow",
        ...(allowOptionalWrite && { "nutrition:write": "yes" }),
      }, { cookie: other, origin: issuer });
      assert.equal(approved.statusCode, 200, approved.body);
      const returned = new URL(approved.body.match(/<a href="([^"]+)" rel="noreferrer">Return to /)[1].replaceAll("&amp;", "&"));
      const token = await form("/oauth/token", {
        client_id: clientId, grant_type: "authorization_code", resource, redirect_uri: callback,
        code: returned.searchParams.get("code"), code_verifier: verifier,
      });
      assert.equal(token.statusCode, 200, token.body);
      assert.equal(token.json().scope, permission || "nutrition:read nutrition:write");

      const mcp = new Client({ name: "nutrition-test", version: "1" });
      await mcp.connect(new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { authorization: `Bearer ${token.json().access_token}` } },
        fetch: async (input, init) => {
          const request = new Request(input, init);
          const url = new URL(request.url);
          const body = await request.text();
          const response = await mcpRequest(url.pathname, { method: request.method, headers: Object.fromEntries(request.headers),
            ...(body && { payload: body }) });
          return new Response(response.rawPayload, { status: response.statusCode, headers: response.headers });
        },
      }));
      t.after(() => mcp.close());
      return mcp;
    }
    const reader = await connect("nutrition:read");
    const writer = await connect(undefined, true);
    const readTools = (await reader.listTools()).tools.map(tool => tool.name);
    assert.ok(readTools.includes("get_nutrition"));
    assert.ok(!readTools.includes("log_nutrition"));
    assert.ok(!readTools.includes("set_nutrition_day_status"));
    assert.ok(!readTools.includes("create_short_link"));
    const definitions = (await writer.listTools()).tools;
    const tools = definitions.map(tool => tool.name);
    for (const name of ["search_nutrition_foods", "get_nutrition", "log_nutrition", "save_nutrition_food",
      "correct_nutrition_entries", "set_nutrition_day_status"]) assert.ok(tools.includes(name));
    for (const name of ["get_nutrition", "log_nutrition", "correct_nutrition_entries", "get_timeseries", "compare_periods"])
      assert.equal(definitions.find(tool => tool.name === name).outputSchema.type, "object");
    const invoke = async (name, args) => {
      const result = await writer.callTool({ name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result));
      return result.structuredContent;
    };
    assert.equal((await reader.callTool({ name: "set_nutrition_day_status", arguments: { complete: false } })).isError, true);
    secondary.pageSize = 100;
    const profile = (name, unit = "g") => ({ name, unit, source: "label", macros: { kcal: 100, protein: 5, carbs: 10, fat: 4 } });
    const save = async input => (await invoke("save_nutrition_food", { change: {
      action: "create", requestId: randomUUID(), profile: input,
    } })).food;
    const juice = await save(profile("SPAR Orange Juice", "ml"));
    const dates = await save({ ...profile("Deri Dates"), amountPerPiece: 10 });
    const rice = await save(profile("White Rice"));
    const alternate = await save(profile("Other Orange Juice", "ml"));
    const loggedDate = today();
    const item = (foodId, value, unit) => ({ foodId, requestId: randomUUID(), quantity: { value, unit } });
    const first = { day: loggedDate, items: [item(juice.id, 0.1, "l")] };
    await invoke("log_nutrition", first);
    const search = await invoke("search_nutrition_foods", { queries: ["orange juice", "Deri dates", "rice"], foodIds: [food.id] });
    assert.deepEqual(search.searches[0].items.map(item => item.id), [juice.id, alternate.id]);
    assert.equal(search.searches[0].items[0].recentCount, 1);
    assert.equal(search.searches[1].items[0].amountPerPiece, 10);
    assert.deepEqual(search.missingIds, [food.id]);

    const batch = { day: loggedDate, items: [
      item(juice.id, 1, "l"), item(dates.id, 15, "piece"), item(rice.id, 0.1, "kg"),
      { requestId: randomUUID(), newFood: { ...profile("Homemade Beef Goulash"), source: "estimate", notes: "Thick sauce, estimated from photo" },
        quantity: { value: 1, unit: "serving", baseAmountPerUnit: 300, estimated: true } },
      { requestId: randomUUID(), newFood: profile("Carrots"), quantity: { value: 220, unit: "g" } },
    ] };
    secondary.createFault = true; // An entry was persisted before Notion lost its response.
    const logged = (await invoke("log_nutrition", batch)).results;
    assert.deepEqual(logged.map(item => item.entry.quantity), [1000, 150, 100, 300, 220]);
    assert.deepEqual(logged[1].entry.loggedQuantity, { value: 15, unit: "piece", baseAmountPerUnit: 10, estimated: false });
    assert.equal(logged[3].entry.source, "Schätzung");
    assert.equal(logged[3].entry.quantityStatus, "Geschätzt");
    assert.deepEqual((await invoke("log_nutrition", batch)).results, logged);
    assert.equal(secondary.bookingCount, 6);
    assert.equal(secondary.pages.get(juice.id).properties["Kalorien (kcal)"], undefined);

    const uncertain = { day: loggedDate, items: [item(rice.id, 2, "piece"), item(juice.id, 5, "ml")] };
    secondary.dropNextEntry = true;
    const failures = (await invoke("log_nutrition", uncertain)).results;
    assert.deepEqual(failures.map(item => item.status), [422, 503]);
    assert.match((await invoke("log_nutrition", uncertain)).results[1].error, /unconfirmed/);
    assert.equal(secondary.droppedEntries, 1);
    assert.equal(secondary.bookingCount, 6);

    const dayView = await invoke("get_nutrition", {});
    assert.equal(dayView.days[0].totals.kcal, 1870);
    assert.equal(dayView.days[0].remaining.kcal, dayView.targets.kcal - 1870);
    assert.equal(dayView.frequentFoods[0].id, juice.id);
    assert.equal(dayView.foodTotals.find(food => food.foodId === juice.id).totalQuantity, 1100);
    const series = await invoke("get_timeseries", { metrics: ["calories", "protein"], start: loggedDate, end: loggedDate });
    assert.equal(series.series.find(metric => metric.metric === "calories").points[0].value, 1870);
    const unauthorized = await writer.callTool({ name: "get_timeseries", arguments: { metrics: ["weight"] } });
    assert.equal(unauthorized.isError, true);
    assert.equal((await request("GET", "/nutrition/day?date=" + loggedDate, other)).json().totals.kcal, 1870);

    const previousDay = shift(loggedDate, -1);
    const dateEntry = logged[1].entry, riceEntry = logged[2].entry;
    const correction = { items: [
      { action: "update", entryId: dateEntry.id, revision: dateEntry.revision, quantity: { value: 19, unit: "piece" }, notes: "At school" },
      { action: "update", entryId: riceEntry.id, revision: riceEntry.revision, foodId: juice.id, quantity: { value: 0.25, unit: "l" },
        day: previousDay, consumedAt: previousDay + "T09:00:00+01:00" },
    ] };
    const oldLog = secondary.pages.get(secondary.pages.get(riceEntry.id).properties.Tageslog.relation[0].id);
    oldLog.properties[entryLinks] = relation(riceEntry.id, dateEntry.id);
    secondary.unlinkFault = true;
    const corrected = (await invoke("correct_nutrition_entries", correction)).results;
    assert.equal(corrected[0].entry.quantity, 190);
    assert.match(corrected[1].error, /entry was saved/);
    const retried = (await invoke("correct_nutrition_entries", correction)).results;
    assert.equal(retried[1].entry.foodId, juice.id);
    assert.equal(retried[1].entry.day, previousDay);
    assert.equal(retried[1].entry.consumedAt, previousDay + "T08:00:00.000Z");
    assert.deepEqual(oldLog.properties[entryLinks].relation, [{ id: dateEntry.id }]);
    const timed = await invoke("get_nutrition", { start: previousDay, end: loggedDate,
      consumedAfter: previousDay + "T08:00:00Z", consumedBefore: previousDay + "T09:00:00Z" });
    assert.equal(timed.entryCount, 1);
    assert.equal(timed.foodTotals[0].totalQuantity, 250);
    const targetChange = { requestId: randomUUID(), kcal: 3800 };
    const target = await invoke("set_nutrition_targets", targetChange);
    assert.equal(target.targets.kcal, 3800);
    assert.equal(target.targets.protein, target.previous.protein);
    assert.deepEqual(await invoke("set_nutrition_targets", targetChange), target);

    assert.equal((await request("GET", "/nutrition/day?date=" + previousDay, other)).json().totals.kcal, 250);
    assert.equal((await request("GET", "/nutrition/day?date=" + loggedDate, other)).json().totals.kcal, 1810);

    const remove = { items: [{ action: "delete", entryId: logged[4].entry.id, revision: logged[4].entry.revision }] };
    assert.equal((await invoke("correct_nutrition_entries", remove)).results[0].deleted, true);
    assert.equal((await invoke("correct_nutrition_entries", remove)).results[0].deleted, true);
    await invoke("set_nutrition_day_status", { day: loggedDate, complete: false });
    const history = await invoke("get_nutrition", { start: shift(loggedDate, -13), end: loggedDate, includeEntries: true });
    assert.equal(history.days.length, 14);
    assert.deepEqual(history.days.slice(0, 3).map(day => day.status), ["incomplete", "complete", "untracked"]);
    assert.equal(history.averages.completed.kcal.average, 250);
    assert.equal(history.days[2].totals.kcal, null);
    assert.equal(history.entries.some(entry => entry.notes === "At school" && entry.quantity === 190), true);
    await invoke("set_nutrition_day_status", { day: loggedDate, complete: true });
    assert.equal((await invoke("get_nutrition", {})).days[0].status, "complete");

    const saved = await invoke("save_nutrition_food", { change: { action: "update", foodId: dates.id, revision: dates.revision,
      profile: { ...profile("Deri Dates"), amountPerPiece: 11 } } });
    assert.equal(saved.food.amountPerPiece, 11);
    const preserved = (await invoke("get_nutrition", {})).entries.find(entry => entry.id === dateEntry.id);
    assert.equal(preserved.quantity, 190);
    assert.equal(preserved.loggedQuantity.value, 19);
    assert.equal(preserved.loggedQuantity.baseAmountPerUnit, 10);

    oldLog.properties.Vollständigkeit = { type: "select", select: { name: "Wahrscheinlich vollständig" } };
    const range = { start: loggedDate, end: loggedDate };
    const probable = await invoke("get_nutrition", { ...range, includeFrequent: false });
    assert.equal(probable.days[0].status, "probably_complete");
    const comparison = await invoke("compare_periods", {
      metrics: ["calories"], baseline: { start: previousDay, end: previousDay }, comparison: range,
    });
    assert.equal(comparison.metrics[0].comparison.comparableDays, 1);
    assert.equal(comparison.metrics[0].comparison.comparableAverage, probable.averages.completed.kcal.average);

    const pending = uncertain.items[1];
    db.prepare("DELETE FROM nutrition_mcp_booking_attempts WHERE booking=?").run(pending.requestId);
    const retry = recovery => invoke("log_nutrition", { day: loggedDate,
      items: [{ ...pending, ...(recovery && { recovery }) }] }).then(result => result.results[0]);
    const legacy = await retry();
    assert.equal(legacy.code, "booking_unconfirmed");
    assert.ok(legacy.recovery.retryAfterSeconds > 0);
    db.prepare("UPDATE nutrition_mcp_booking_attempts SET attempted_at=? WHERE booking=?")
      .run(Date.now() - 301_000, pending.requestId);
    const confirmation = await retry();
    assert.equal(confirmation.code, "booking_recovery_confirmation_required");
    assert.equal(confirmation.recovery.target, "entry");
    assert.equal((await retry({ target: "entry", token: "A".repeat(43) })).ok, false);
    const recovered = await retry(confirmation.recovery);
    assert.equal(recovered.entry.quantity, 5);
    assert.equal((await retry(confirmation.recovery)).entry.id, recovered.entry.id);
    assert.equal(secondary.bookingCount, 7);
    db.prepare("UPDATE user_modules SET nutrition=0 WHERE user_id='other'").run();
    try { await assert.rejects(() => writer.listTools(), { code: 403 }); }
    finally { db.prepare("UPDATE user_modules SET nutrition=1 WHERE user_id='other'").run(); }
  });

  const replacement = "fixture-owner-replacement-token";
  tenants.set(replacement, primary);
  const changed = await request("PUT", "/account/notion", owner, { token: replacement });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.deepEqual(changed.json(), { connected: true });
  assert.ok(!changed.body.includes(replacement));
  await request("DELETE", "/boostcamp/connection", owner);
  assert.equal((await request("GET", "/nutrition/foods", owner)).json().foods.length, 2);
  assert.equal((await request("DELETE", "/account/notion", owner)).json().connected, false);
  assert.equal((await request("GET", "/nutrition/foods", owner)).statusCode, 409);
  assert.equal((await request("GET", "/nutrition/settings", owner)).json().sources.catalog, primary.ids.catalog);
  assert.deepEqual((await request("GET", "/account/notion", other)).json(), { connected: true });
});
