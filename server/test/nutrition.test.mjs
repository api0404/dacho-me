import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
function setupTenant() {
  const ids = { catalog: randomUUID(), entries: randomUUID(), daily: randomUUID(), goals: null };
  const database = randomUUID();
  const sources = new Map([
    [ids.catalog, { properties: dictionary(catalogFields) }],
    [ids.entries, { properties: { ...dictionary(entryFields),
      Lebensmittel: { type: "relation", relation: { data_source_id: ids.catalog } },
      Tageslog: { type: "relation", relation: { data_source_id: ids.daily } },
    } }],
    [ids.daily, { parent: { database_id: database }, properties: dictionary({ Tag: "title", Datum: "date", Vollständigkeit: "select" }) }],
  ]);
  return { ids, sources, pages: new Map(), database, goalsCreated: 0, bookingCount: 0, createFault: false, rateLimitOnce: false };
}
function addPage(tenant, source, properties) {
  const page = {
    object: "page", id: randomUUID(), properties, parent: { type: "data_source_id", data_source_id: source },
    created_time: stamp(), last_edited_time: stamp(), in_trash: false,
  };
  tenant.pages.set(page.id, page);
  return page;
}
function matches(page, filter) {
  if (!filter) return true;
  if (filter.and) return filter.and.every(item => matches(page, item));
  const property = page.properties[filter.property];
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
      return reply({ results: pages.slice(offset, offset + 1), has_more: offset + 1 < pages.length, next_cursor: String(offset + 1) });
    }
    if (method === "PATCH") for (const [name, value] of Object.entries(payload.properties))
      source.properties[name] = { type: Object.keys(value)[0] };
    return reply(source);
  }
  if (kind === "pages") {
    if (method === "POST") {
      const source = payload.parent.data_source_id;
      if (!tenant.sources.has(source)) return reply({}, 404);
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
    if (method === "PATCH") {
      Object.assign(page.properties, payload.properties);
      if (payload.in_trash) page.in_trash = true;
      page.last_edited_time = stamp();
    }
    return reply(page);
  }
  return reply({}, 404);
}

test("authenticated Nutrition reads live Notion shapes and keeps records and targets scoped", async t => {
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
  const remove = await request("DELETE", "/nutrition/entries/" + entry.id + "?revision=" + encodeURIComponent(edit.json().revision), owner);
  assert.equal(remove.statusCode, 204);
  assert.equal((await request("GET", dateQuery, owner)).json().totals.kcal, null);

  const goals = await request("PUT", "/nutrition/goals", owner, { kcal: 3250, protein: 180, fat: 100 });
  assert.equal(goals.statusCode, 200, goals.body);
  assert.equal(goals.json().goals.carbs, 408);
  const editGoals = await request("PUT", "/nutrition/goals", owner, { kcal: 3300, protein: 185, fat: 95 });
  assert.equal(editGoals.statusCode, 200, editGoals.body);
  assert.equal(primary.goalsCreated, 1);
  assert.equal((await request("GET", "/nutrition/goals", owner)).json().kcal, 3300);
  assert.equal((await request("GET", "/nutrition/goals", other)).json().kcal, 3250);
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
