import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { browser, seedAccount, signIn } from "./accounts.mjs";
import { oauth, rpc } from "./oauth.mjs";

let fixture, pool, app, headers, others, today, shiftDay, token;
const user = "nutrient-view-owner";
const value = (amount, unit) => ({ value: amount, unit, ...(amount === null && { raw: "-" }) });
const reference = (vitaminD, epa, dha, b6) => ({ VITD: value(vitaminD, "µg"), "F20:5CN3": value(epa, "g"),
  "F22:6CN3": value(dha, "g"), VITB6: value(b6, "µg"), NA: value(500, "mg"), FD: value(null, "µg"), CLD: value(1, "mg") });
const get = async (url, as = headers) => {
  const response = await app.inject({ url: "/nutrition/" + url, headers: as });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
};
const put = (url, payload) => app.inject({ method: "PUT", url, headers: { ...browser, ...headers }, payload });
const setSource = source => put("/nutrition/nutrient-profile", { source });
const setPerson = (birthDate, sex) => put("/account/personal-details", { birthDate, sex });
const view = async (days = 7) => {
  const result = await get("nutrients?days=" + days);
  return { ...result, by: Object.fromEntries(result.nutrients.map(item => [item.id, item])) };
};
const tool = async (args = {}) => {
  const response = await rpc(app, token, "tools/call", { name: "get_nutrients", arguments: args });
  assert.equal(response.statusCode, 200, response.body);
  const { result } = response.json();
  assert.ok(result.structuredContent, response.body);
  return { ...result.structuredContent, text: response.body,
    by: Object.fromEntries(result.structuredContent.nutrients.map(item => [item.code, item])) };
};
// The page and the tool must agree in every status, target and reason.
async function sameVerdicts(source) {
  await setSource(source);
  const page = await view();
  // The tool also covers today here, which must not change the assessment.
  const report = await tool({ start: page.start, end: today });
  assert.deepEqual([report.assessment.source, report.assessment.ageGroup, report.assessment.completeDays],
    [page.profile.sourceName, page.profile.group, page.completeDays], source);
  assert.deepEqual([report.assessment.covered, report.assessment.rated], [page.covered, page.rated], source);
  const compared = page.nutrients.flatMap(item => {
    const other = item.id === "EPADHA" ? report.epaDha : report.by[item.id];
    if (!other) return [];
    const { status, reason, target, upperLimit, guideline, averagePerDay } = other.assessment;
    assert.deepEqual([status, reason], [item.status, item.reason], source + " " + item.id);
    const factor = item.unit === other.unit ? 1 : 1000;
    for (const [mine, theirs] of [[target, item.target], [upperLimit, item.limit], [guideline, item.guideline], [averagePerDay, item.amount]])
      assert.equal(mine, theirs === null ? null : Number((theirs * factor).toPrecision(6)), source + " " + item.id);
    return [item.id];
  });
  assert.deepEqual(compared, ["EPADHA", "VITD", "VITB6", "NA"]);
  return report;
}
async function food(id, code) {
  await pool.query(`INSERT INTO nutrition.foods (user_id,id,name,unit,kcal,protein,carbs,fat,source,revision)
    VALUES ($1,$2,$3,'g',100,1,1,1,'Etikett','r')`, [user, id, "Fixture " + code]);
  if (!code) return;
  await pool.query("INSERT INTO nutrition.food_mappings (user_id,food_id,unit,status,revision) VALUES ($1,$2,'g','verified','r')", [user, id]);
  await pool.query("INSERT INTO nutrition.food_components VALUES ($1,$2,$3,100)", [user, id, code]);
}
async function log(day, foodId, quantity) {
  const response = await app.inject({ method: "POST", url: "/nutrition/entries", headers: { ...browser, ...headers },
    payload: { bookingId: randomUUID(), foodId, quantity, day } });
  assert.equal(response.statusCode, 200, response.body);
}
const oats = randomUUID(), fish = randomUUID(), unlinked = randomUUID();

before(async () => {
  fixture = await disposablePostgres();
  ({ pool } = fixture);
  app = await fixture.startApp();
  ({ headers } = await signIn(app, await seedAccount(pool, user, { nutrition: true })));
  ({ headers: others } = await signIn(app, await seedAccount(pool, "nutrient-view-none", {})));
  ({ shiftDay } = await import("../../dist/src/shared/calendar.js"));
  ({ today } = await get("nutrient-profile"));
  ({ access_token: token } = await oauth(app).connect(headers, "nutrition:read"));
});
after(() => fixture?.close());

test("the profile starts empty, is validated and never stores the age group", async () => {
  const empty = await get("nutrient-profile");
  assert.deepEqual([empty.source, empty.birthDate, empty.sex, empty.group], ["dge", null, null, null]);
  assert.deepEqual(empty.sources.map(source => source.id), ["dge", "efsa", "nasem"]);
  assert.equal((await setSource("who")).statusCode, 400);
  const blank = await app.inject({ url: "/account/personal-details", headers });
  assert.deepEqual(blank.json(), { birthDate: null, sex: null });
  for (const change of [{ sex: "x" }, { sex: undefined }, { birthDate: "2020-02-30" }, { birthDate: shiftDay(today, 1) }, { birthDate: "1800-01-01" }])
    assert.equal((await put("/account/personal-details", { birthDate: "2000-01-01", sex: "male", ...change })).statusCode, 400, JSON.stringify(change));
  const group = async birthDate => {
    assert.deepEqual((await setPerson(birthDate, "male")).json(), { birthDate, sex: "male" });
    return (await get("nutrient-profile")).group;
  };
  const birthday = Number(today.slice(0, 4)) - 19 + today.slice(4);
  const eve = Number(today.slice(0, 4)) - 19 + shiftDay(today, 1).slice(4);
  if (!today.endsWith("12-31") && !/02-2[89]$/.test(today)) {
    assert.deepEqual(await group(eve), { from: 15, to: 18 });
    assert.deepEqual(await group(birthday), { from: 19, to: 24 });
  }
  await group("1990-05-05");
  const saved = (await setSource("efsa")).json();
  assert.deepEqual([saved.source, saved.group], ["efsa", { from: 25, to: null }], "a new source keeps the personal details");
  const columns = async table => (await pool.query("SELECT * FROM " + table)).fields.map(field => field.name).sort();
  assert.deepEqual(await columns("nutrition.reference_profiles"), ["source", "user_id"]);
  assert.deepEqual(await columns("identity.personal_details"), ["birth_date", "sex", "user_id"]);
  const exported = await app.inject({ url: "/account/export/account", headers });
  assert.deepEqual(exported.json().data.personalDetails, { birthDate: "1990-05-05", sex: "male" });
  await setPerson(null, null);
  assert.equal((await get("nutrient-profile")).group, null);
});

test("personal details work without any tracker and need a session", async () => {
  assert.equal((await app.inject({ url: "/account/personal-details", headers: others })).statusCode, 200);
  assert.equal((await app.inject({ url: "/account/personal-details", headers: browser })).statusCode, 401);
});

test("the module is required and only offered periods are accepted", async () => {
  assert.equal((await app.inject({ url: "/nutrition/nutrients", headers: others })).statusCode, 403);
  assert.equal((await app.inject({ url: "/nutrition/nutrients", headers: browser })).statusCode, 401);
  assert.equal((await app.inject({ url: "/nutrition/nutrients?days=14", headers })).statusCode, 400);
});

test("accounts without reference data, complete days or links get a reason instead of numbers", async () => {
  const none = await view();
  assert.deepEqual([none.referenceRelease, none.nutrients, none.portions], [null, [], []]);
  const insert = (code, nutrients) => pool.query("INSERT INTO nutrition.bls_foods VALUES ($1,$1,$1,$1,'4.0',100,1,1,1,$2)", [code, JSON.stringify(nutrients)]);
  await insert("C100000", reference(1, null, 0.1, 500));
  await insert("T410100", reference(4, 0.5, 1, 1000));
  await insert("T102100", reference(16, 0.75, 1.25, 400));
  await insert("T107100", reference(8, 0.5, null, 600));
  await food(oats, "C100000");
  await food(fish, "T410100");
  await food(unlinked);
  await log(today, oats, 100);
  const running = await view();
  assert.deepEqual([running.referenceRelease, running.completeDays, running.nutrients], ["4.0", 0, []], "today is never included");
  await log(shiftDay(today, -8), unlinked, 100);
  assert.deepEqual([(await view(30)).completeDays, (await view(30)).linkedFoods], [1, 0]);
});

test("amounts, sums, weeks, sources and texts come from complete days before today", async () => {
  await setSource("efsa");
  await setPerson("1990-05-05", "male");
  await log(shiftDay(today, -1), oats, 200);
  await log(shiftDay(today, -2), oats, 400);
  await log(shiftDay(today, -3), oats, 5000);
  await app.inject({ method: "PUT", url: "/nutrition/day/completion", headers: { ...browser, ...headers }, payload: { day: shiftDay(today, -3), complete: false } });
  const first = await view();
  assert.equal(first.completeDays, 2);
  const { VITD, VITB6, EPADHA } = first.by;
  assert.deepEqual([VITD.amount, VITD.coveragePercent, VITD.target, VITD.limit, VITD.status], [3, 100, 15, 100, "low"]);
  assert.equal(VITD.text, "Top source: Fixture C100000 (100%). No fish logged.");
  assert.deepEqual([VITB6.amount, VITB6.unit], [1.5, "mg"], "the reference lists B6 in µg");
  assert.equal(EPADHA.amount, 300, "the known part of the sum in mg");
  assert.equal(EPADHA.coveragePercent, 0, "EPA is unknown, so the sum is only a minimum");
  assert.deepEqual([first.by.NA.guideline, first.by.NA.status], [2000, "ok"]);
  assert.equal(first.by.VITC.amount, null, "missing stays unknown");
  assert.equal(first.unrated.find(item => item.id === "VITC").reason, "Not enough data in this period");
  assert.equal(first.unrated.find(item => item.id === "CR").reason, "No target in this profile");
  assert.equal(first.unrated.find(item => item.name === "Fluoride").reason, "Only 0% has values, tap water is missing");

  assert.equal(VITD.weeks.length, 5);
  assert.deepEqual([VITD.weeks[4].end, VITD.weeks[4].amount, VITD.weeks[4].days], [shiftDay(today, -1), 3, 2]);
  assert.equal(VITD.weeks[0].start, shiftDay(today, -35));
  assert.deepEqual([VITD.weeks[0].amount, VITD.weeks[3].amount], [null, null], "no entries and no links both stay unknown");

  assert.deepEqual(first.portions.map(portion => portion.code), ["T410100", "T102100"], "an unknown value hides the portion");
  assert.deepEqual(first.portions[0].adds, { VITD: 6, EPADHA: 2250 });

  await log(shiftDay(today, -4), fish, 100);
  const second = await view();
  assert.equal(second.by.VITD.text.includes("No fish"), false);
  assert.deepEqual(second.by.EPADHA.sources.map(source => source.foodId), [fish, oats]);
  assert.equal(second.by.EPADHA.coveragePercent < 100, true);

  for (const source of ["dge", "nasem"]) await sameVerdicts(source);
  const rated = await sameVerdicts("efsa");
  assert.deepEqual([rated.by.VITB6.unit, rated.by.VITB6.assessment.target], ["µg", 1700], "in the unit of the nutrient");
  assert.deepEqual([rated.by.NA.assessment.guideline, rated.by.NA.assessment.percentOfTarget], [2000, null]);
  assert.equal(rated.by["F20:5CN3"].assessment.reason, "Rated together, see epaDha");
  assert.match(rated.by.CLD.assessment.reason, /salt/);
  assert.match(rated.by.FD.assessment.reason, /tap water/);
  assert.doesNotMatch(rated.text, /1990|birthDate|"male"/, "personal details stay in dacho.me");
  const chosen = await tool({ start: rated.start, end: today, nutrients: ["VITD"] });
  assert.deepEqual([Object.keys(chosen.by), chosen.assessment], [["VITD"], rated.assessment], "a selection does not change the counts");
  const running = await tool({ start: today, end: today });
  assert.equal(running.by.VITD.completeDays.days, 1, "existing fields still include today");
  assert.deepEqual([running.assessment.completeDays, running.by.VITD.assessment.status, running.by.VITD.assessment.reason],
    [0, null, "Not enough data in this period"]);

  await setPerson(null, null);
  const bare = await tool({ start: rated.start, end: today });
  assert.ok(bare.nutrients.every(item => item.assessment === null));
  assert.deepEqual(bare.nutrients.map(({ assessment, ...item }) => item), rated.nutrients.map(({ assessment, ...item }) => item), "amounts stay the same");
  assert.deepEqual([bare.epaDha.averagePerDay, bare.epaDha.assessment], [rated.epaDha.averagePerDay, null]);
  assert.deepEqual([bare.assessment.source, bare.assessment.ageGroup, bare.assessment.covered, bare.assessment.rated], ["EFSA", null, null, null]);
  assert.match(bare.assessment.note, /Date of birth and sex are missing/);
  await setPerson(shiftDay(today, -365 * 10), "female");
  assert.match((await tool()).assessment.note, /no group for this age/);
  await setPerson(null, null);
  const unrated = await view();
  assert.ok(unrated.nutrients.every(item => item.status === null && item.target === null && item.text === ""));
  assert.equal(unrated.by.VITD.amount !== null, true);
  assert.equal(unrated.unrated.length, 3);
});

test("deleting the account removes source and personal details", async () => {
  await pool.query("INSERT INTO nutrition.reference_profiles (user_id) VALUES ('nutrient-view-none')");
  await pool.query("INSERT INTO identity.personal_details (user_id,sex) VALUES ('nutrient-view-none','female')");
  await pool.query(`DELETE FROM identity."user" WHERE id='nutrient-view-none'`);
  assert.deepEqual((await pool.query("SELECT user_id FROM nutrition.reference_profiles")).rows, [{ user_id: user }]);
  assert.deepEqual((await pool.query("SELECT user_id FROM identity.personal_details")).rows, [{ user_id: user }]);
});
