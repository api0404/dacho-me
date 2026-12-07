import { mockNotionClock } from "./notion-clock.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "dacho-weight-"));
process.env.UPLOAD_DIR = path.join(root, "uploads");
process.env.BETTER_AUTH_SECRET = "test-secret-with-at-least-thirty-two-characters";
process.env.EMAIL_TRANSPORT = "test";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { db } = await import(build + "/src/shared/database.js");
const { buildApp } = await import(build + "/src/app.js");
const { hashPassword } = await import(build + "/src/shared/security.js");
const { setModules } = await import(build + "/src/domains/identity/modules.js");
const { seal, ensureConnection } = await import(build + "/src/domains/integrations/connection-store.js");
const { dateValue } = await import(build + "/src/domains/weight/routes.js");
const { marker } = await import(build + "/src/domains/weight/settings.js");
const { today } = await import(build + "/src/domains/nutrition/data.js");

test("Vienna clock conversion handles time zones, missing times and repeated times", () => {
  assert.equal(dateValue("2026-11-23", ""), "2026-11-23");
  assert.equal(dateValue("2026-11-23", "07:30"), "2026-11-23T06:30:00.000Z");
  assert.equal(dateValue("2026-07-01", "07:30"), "2026-07-01T05:30:00.000Z");
  assert.throws(() => dateValue("2026-03-29", "02:30"), /clock change/);
  assert.throws(() => dateValue("2026-10-25", "02:30"), /clock change/);
});

test("weight CRUD is authenticated, idempotent, tenant scoped, and preserves optional Notion properties", async t => {
  await mockNotionClock(t);
  const app = await buildApp(), prior = global.fetch;
  t.after(async () => { global.fetch = prior; await app.close(); db.close(); await rm(root, { recursive: true, force: true }); });
  const ownerSource = randomUUID(), otherSource = randomUUID();
  const schemas = new Map([ownerSource, otherSource].map(id => [id, {
    Messung: { type: "title" }, Datum: { type: "date" }, "Gewicht (kg)": { type: "number" }, Quelle: { type: "select" },
  }]));
  const records = new Map();
  let fault = true, posts = 0;
  const reply = (body, status = 200) => Response.json(body, { status });
  global.fetch = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://api.notion.com");
    assert.equal(init.headers["Notion-Version"], "2026-03-11");
    assert.ok(["Bearer fixture-secret-owner", "Bearer fixture-secret-other"].includes(init.headers.Authorization));
    const [, , kind, id, sub] = url.pathname.split("/");
    const body = init.body ? JSON.parse(init.body) : {};
    if (kind === "data_sources") {
      const properties = schemas.get(id);
      if (!properties) return reply({}, 404);
      if (sub === "query") {
        let pages = [...records.values()].filter(value => value.parent.data_source_id === id && !value.in_trash);
        if (body.filter) {
          assert.equal(body.filter.property, marker);
          pages = pages.filter(page => page.properties[marker]?.rich_text?.[0]?.text?.content === body.filter.rich_text.equals);
        }
        const index = Number(body.start_cursor ?? 0);
        return reply({ results: pages.slice(index, index + 1), has_more: index + 1 < pages.length, next_cursor: String(index + 1) });
      }
      if (init.method === "PATCH") properties[marker] = { type: "rich_text" };
      return reply({ id, properties });
    }
    if (kind === "pages" && init.method === "POST") {
      assert.equal(body.parent.type, "data_source_id");
      const id = randomUUID();
      const page = { id, object: "page", parent: body.parent, properties: body.properties,
        created_time: new Date().toISOString(), last_edited_time: new Date().toISOString() };
      records.set(id, page);
      posts++;
      if (fault) { fault = false; return reply({}, 503); }
      return reply(page);
    }
    if (kind === "pages") {
      const page = records.get(id);
      if (!page) return reply({}, 404);
      if (init.method === "PATCH") {
        if (body.in_trash) page.in_trash = true;
        Object.assign(page.properties, body.properties);
      }
      return reply(page);
    }
    return reply({}, 404);
  };

  const password = "long test password";
  async function session(id, allowed = true) {
    const email = id + "@example.test", now = Date.now();
    db.prepare("INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, email, 1, now, now, "user");
    db.prepare("INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)")
      .run(id, id, "credential", id, await hashPassword(password), now, now);
    setModules(id, { weight: allowed });
    ensureConnection(id);
    db.prepare("UPDATE boostcamp_connections SET notion_secret=? WHERE user_id=?")
      .run(seal(id, "notion", "fixture-secret-" + id), id);
    const auth = await request("POST", "/auth/sign-in/email", null, { email, password });
    assert.equal(auth.statusCode, 200, auth.body);
    return auth.cookies.map(item => item.name + "=" + item.value).join("; ");
  }
  const request = (method, url, cookie, payload) => app.inject({
    url, method, headers: { host: "dacho.me", origin: "https://dacho.me", ...(cookie && { cookie }) }, payload,
  });
  const owner = await session("owner"), other = await session("other"), denied = await session("denied", false);
  const api = "/weight/measurements";
  const anonymous = await request("GET", api);
  assert.equal(anonymous.statusCode, 401);
  assert.equal(anonymous.headers["x-robots-tag"], "noindex, nofollow");
  assert.equal((await request("GET", api, denied)).statusCode, 403);
  assert.equal((await request("GET", api, owner)).statusCode, 409);
  assert.equal((await request("GET", "/weight/settings", owner)).json().target, 85);
  assert.equal((await request("PUT", "/weight/settings", owner, { source: ownerSource })).statusCode, 200);
  assert.equal((await request("PUT", "/weight/settings", other, { source: ownerSource })).statusCode, 409);
  assert.equal((await request("PUT", "/weight/settings", other, { source: otherSource })).statusCode, 200);
  assert.deepEqual((await request("GET", api, owner)).json().measurements, []);
  const values = { kg: 76.25, day: today(), time: "", booking: randomUUID() };
  const one = await request("POST", api, owner, values);
  assert.equal(one.statusCode, 200, one.body);
  const first = one.json();
  const duplicate = await request("POST", api, owner, values);
  assert.equal(duplicate.json().id, first.id);
  assert.equal(posts, 1);
  const two = await request("POST", api, owner, { ...values, kg: 75.9, time: "07:30", booking: randomUUID() });
  assert.equal(two.statusCode, 200, two.body);
  assert.equal(two.json().time, "07:30");
  assert.equal((await request("GET", api, owner)).json().measurements.length, 2);
  assert.equal((await request("GET", api, other)).json().measurements.length, 0);

  const raw = records.get(first.id);
  raw.properties["Körperfett (%)"] = { number: 17 };
  raw.properties.Waage = { rich_text: [{ text: { content: "Test scale" } }] };
  const patch = { ...values, kg: 76.3, revision: first.revision };
  assert.equal((await request("PATCH", api + "/" + first.id, other, patch)).statusCode, 404);
  const edited = await request("PATCH", api + "/" + first.id, owner, patch);
  assert.equal(edited.statusCode, 200, edited.body);
  assert.equal(edited.json().kg, 76.3);
  assert.equal(raw.properties["Körperfett (%)"].number, 17);
  assert.equal(raw.properties.Waage.rich_text[0].text.content, "Test scale");
  assert.equal((await request("PATCH", api + "/" + first.id, owner, patch)).statusCode, 409);
  assert.equal((await request("DELETE", api + "/" + first.id + "?revision=" + edited.json().revision, owner)).statusCode, 204);
  assert.equal((await request("GET", api, owner)).json().measurements.length, 1);

  // An external Notion measurement is visible on the next fetch.
  const external = structuredClone(records.get(two.json().id));
  external.id = randomUUID();
  external.properties["Gewicht (kg)"].number = 77;
  records.set(external.id, external);
  assert.equal((await request("GET", api, owner)).json().measurements.length, 2);
  assert.equal((await request("PUT", "/weight/target", owner, { target: 84.5 })).json().target, 84.5);
  assert.equal((await request("GET", "/weight/settings", owner)).json().target, 84.5);
  assert.equal((await request("GET", "/weight/settings", other)).json().target, 85);

  const body = "/weight/body";
  const bodySource = randomUUID();
  schemas.set(bodySource, { Measurement: { type: "title" }, Date: { type: "date" },
    "Height (cm)": { type: "number" }, "Custom width (mm)": { type: "number" }, Notes: { type: "rich_text" } });
  assert.equal((await request("GET", body + "/settings")).statusCode, 401);
  assert.equal((await request("GET", body + "/settings", denied)).statusCode, 403);
  assert.equal((await request("PUT", body + "/settings", owner, { source: ownerSource })).statusCode, 422);
  assert.equal((await request("PUT", body + "/settings", owner, { source: bodySource })).statusCode, 200);
  assert.equal((await request("PUT", body + "/settings", other, { source: bodySource })).statusCode, 409);
  const readingInput = { field: "Custom width (mm)", value: 451.25, day: today(), booking: randomUUID() };
  const savedReading = await request("POST", body + "/readings", owner, readingInput);
  assert.equal(savedReading.statusCode, 200, savedReading.body);
  const reading = savedReading.json();
  assert.equal((await request("POST", body + "/readings", owner, readingInput)).json().id, reading.id);
  assert.equal((await request("GET", body + "/readings", other)).statusCode, 409);
  const readings = (await request("GET", body + "/readings", owner)).json();
  assert.deepEqual(readings.fields, ["Height (cm)", "Custom width (mm)"]);
  assert.deepEqual(readings.rows[0].values, [{ field: readingInput.field, value: 451.25 }]);
  const modify = { ...readingInput, value: 452.5, revision: reading.revision };
  assert.equal((await request("PATCH", body + "/readings/" + reading.id, owner, modify)).json().values[0].value, 452.5);
  assert.equal((await request("PATCH", body + "/readings/" + reading.id, owner, modify)).statusCode, 409);
  const groupInput = { values: { "Height (cm)": 181.2, "Custom width (mm)": 450.5 }, notes: "Morning", day: today(), booking: randomUUID() };
  const group = (await request("POST", body + "/readings", owner, groupInput)).json();
  assert.equal(group.notes, "Morning");
  assert.equal(group.values.length, 2);
  assert.equal(records.get(group.id).properties.Measurement.title[0].text.content, today());
  assert.equal(schemas.get(bodySource)[marker], undefined);
  const groupPath = body + "/readings/" + group.id;
  const changed = (await request("PATCH", groupPath, owner, { ...groupInput, notes: "", values: { "Height (cm)": null }, revision: group.revision })).json();
  assert.equal(changed.values.length, 1);
  assert.equal(changed.notes, "");
  assert.equal((await request("DELETE", groupPath + "?revision=" + group.revision, owner)).statusCode, 409);
  assert.equal((await request("DELETE", groupPath + "?revision=" + changed.revision, owner)).statusCode, 204);
  assert.equal((await request("GET", api, owner)).json().measurements.length, 2);
  assert.equal((await request("PUT", body + "/settings", owner, { source: null })).json().source, null);
  assert.equal(records.get(reading.id).in_trash, undefined);

});
