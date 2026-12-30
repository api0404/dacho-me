import {mkdir} from "node:fs/promises";
await mkdir("/tmp/dacho-refinement",{recursive:true});
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const browser = await (process.env.WEIGHT_TEST_WEBKIT ? webkit : chromium).launch();
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const daysAgo = days => new Date(Date.parse(today + "T00:00:00Z") - days * 86400000).toISOString().slice(0, 10);
let settings = { source: "421c198e-f614-8192-a4e5-000b6efd64cc", target: 85, connected: true };
let nextId = 1;
let bodySettings = { source: null, connected: true };
let bodyRows = [];
const bodyFields = ["Height (cm)", "Waist circumference (cm)", "Shoulder circumference (cm)", "Custom width (mm)", "Systolic blood pressure (mmHg)", "Diastolic blood pressure (mmHg)", "Heart rate (bpm)"];
let records = [];
const create = ({ kg, day, time = "", notes = "" }) => ({
  id: String(nextId++), kg, day, time, notes, stamp: day, revision: "v1", source: "Manuell", recordedAt: new Date().toISOString(),
});
async function open(width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, locale: "en-GB" });
  await page.route("**/auth/get-session", route => route.fulfill({ json: { user: { id: "owner", role: "admin", name: "Test" } } }));
  await page.route("**/api/account/export/*", route => route.fulfill({
    json: { scope: new URL(route.request().url()).pathname.split("/").at(-1), exportedAt: "2026-11-30T08:00:00Z" },
  }));
  await page.route("**/api/weight/**", route => {
    const request = route.request(), parts = new URL(request.url()).pathname.split("/");
    const type = parts[3], id = parts[4];
    const method = request.method();
    if (type === "body") {
      if (id === "settings") {
        if (method === "PUT") bodySettings = { ...bodySettings, ...request.postDataJSON() };
        return route.fulfill({ json: bodySettings });
      }
      if (method === "GET") return route.fulfill({ json: { fields: bodyFields, notes: true, rows: bodyRows } });
      if (method === "DELETE") {
        bodyRows = bodyRows.filter(row => row.id !== parts[5]);
        return route.fulfill({ status: 204 });
      }
      const { day, notes, values, time } = request.postDataJSON();
      const row = { id: parts[5] ?? String(nextId++), day, notes, time: time ?? "", measuredAt: time ? day + "T" + time + ":00+01:00" : day, recordedAt: new Date().toISOString(),
        values: Object.entries(values).filter(([, value]) => value !== null).map(([field, value]) => ({ field, value })), revision: "fixture" };
      bodyRows = [row, ...bodyRows.filter(item => item.id !== row.id)];
      return route.fulfill({ json: row });
    }
    if (type === "settings") return route.fulfill({ json: settings });
    if (type === "target") return route.fulfill({status:409,json:{error:"Manage goals instead"}});
    if (method === "POST") {
      const values = request.postDataJSON();
      assert.match(values.booking, /^[0-9a-f-]{36}$/);
      const entry = create(values);
      records.push(entry);
      return route.fulfill({ json: entry });
    }
    if (method === "PATCH") {
      const entry = { ...request.postDataJSON(), revision: "v2" };
      records = records.map(item => item.id === id ? entry : item);
      return route.fulfill({ json: entry });
    }
    if (method === "DELETE") {
      records = records.filter(item => item.id !== id);
      return route.fulfill({ status: 204, body: "" });
    }
    return route.fulfill({ json: { measurements: records, omitted: 0 } });
  });
  await page.goto(base + "/weight");
  return page;
}

async function assertHeaderExport(page, scope) {
  if (page.viewportSize().width < 740) {
    await page.getByRole("button", { name: "Body actions", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Body actions" });
    const menuExport = sheet.getByRole("button", { name: "Export JSON" });
    const style = await menuExport.evaluate(button => ({ height: button.getBoundingClientRect().height, border: getComputedStyle(button).borderTopWidth, background: getComputedStyle(button).backgroundColor }));
    assert.ok(style.height >= 44);
    assert.equal(style.border, "0px");
    assert.equal(style.background, "rgba(0, 0, 0, 0)");
    const [download] = await Promise.all([page.waitForEvent("download"), sheet.getByRole("button", { name: "Export JSON" }).click()]);
    assert.equal(download.suggestedFilename(), "dacho-" + scope + "-2026-11-30.json");
    await sheet.getByRole("button", { name: "Close", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
    return;
  }
  const heading = page.locator(".page-heading");
  const button = heading.getByRole("button", { name: "Export JSON" });
  const [title, action] = await Promise.all([heading.getByRole("heading", { level: 1 }).boundingBox(), button.boundingBox()]);
  assert.ok(action.x >= title.x + title.width && action.y < title.y + title.height, "Export aligns with the title");
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  assert.equal(download.suggestedFilename(), "dacho-" + scope + "-2026-11-30.json");
}

async function assertPanelSpacing(page) {
  const insets = page.locator(".weight-page .page-body > .dashboard-panel.dashboard-inset");
  await insets.first().waitFor();
  for (const width of [320, 375, 390, 430, 1138, 1295]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await insets.evaluateAll(panels => panels.every(panel => {
      const style = getComputedStyle(panel);
      return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]
        .every(value => parseFloat(value) >= 11);
    })), true, `Inset cards should have padding at ${width}px`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.setViewportSize({ width: 390, height: 900 });
}

async function assertAlignedAddButton(page, withTime) {
  const form = page.locator(".weight-log .weight-log-form");
  const add = await form.getByRole("button", { name: "Add", exact: true }).boundingBox();
  const date = await form.getByLabel("Date", { exact: true }).boundingBox();
  const weight = await form.getByLabel("Weight (kg)", { exact: true }).boundingBox();
  const formBounds = await form.boundingBox();
  const lastField = withTime ? await form.getByLabel("Time (or now)").boundingBox() : date;
  assert.ok(add && date && weight && lastField && formBounds);
  assert.ok(Math.abs(date.y - weight.y) < 1, "Weight and Date should share a top edge");
  for (const field of [weight, date, lastField]) {
    assert.ok(Math.abs(field.height - add.height) < 1, "Inputs and Add should share a height");
  }
  assert.ok(weight.x + weight.width < date.x, "Weight and Date must have a gap");
  if((page.viewportSize().width<=600&&withTime)||(page.viewportSize().width<=360&&!withTime)){
    assert.ok(add.y>date.y+date.height,'Add uses its own row');
    if(withTime){
      const note=await form.getByLabel('Note (optional)').boundingBox();
      assert.ok(Math.abs(lastField.y-note.y)<1&&add.y>note.y+note.height,'time and note share the second row');
    }
    assert.ok(date.width>=132,'native date value is not clipped');
  }else{
    assert.ok(Math.abs(add.y-date.y)<1,'default form stays on one compact row');
    assert.ok(date.x+date.width<add.x,'Date and Add remain separate');
  }
  assert.ok(Math.abs(add.x + add.width - formBounds.x - formBounds.width) < 1,
    "Add should align with the form edge: "+JSON.stringify({add,formBounds}));
}

try {
  const mobile = await open(320);
  await mobile.getByText("No measurements recorded yet.").waitFor();
  await assertHeaderExport(mobile, "weight");
  await assertAlignedAddButton(mobile, false);
  assert.equal(await mobile.getByLabel("Date", { exact: true }).inputValue(), today);
  await mobile.getByRole("spinbutton", { name: "Weight (kg)", exact: true }).fill("76.25");
  await mobile.getByRole("button", { name: "Add", exact: true }).click();
  await mobile.getByText("Measurement saved.").waitFor();
  const mobileChart = mobile.getByRole("img", { name: /Weight in kilograms/ });
  await mobileChart.focus();
  await mobile.keyboard.press("Home");
  await mobile.locator(".weight-tooltip").waitFor();
  const darkChart = await mobileChart.evaluate(canvas => canvas.toDataURL());
  const appearance = async mode => {
    const tabs = mobile.getByRole("navigation", { name: "Application tabs" });
    await mobile.getByRole("button", { name: "Account menu", exact: true }).click();
    await mobile.getByRole("link", { name: "Settings", exact: true }).click();
    await mobile.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link", { name: /^Appearance/ }).click();
    await mobile.getByRole("button", { name: mode, exact: true }).click();
    await tabs.getByRole("link", { name: "Body", exact: true }).click();
  };
  await appearance("Light");
  assert.notEqual(await mobileChart.evaluate(canvas => canvas.toDataURL()), darkChart);
  await appearance("Dark");
  await mobile.getByRole("combobox", { name: "Projection", exact: true }).selectOption("30");
  await mobile.getByText("Not enough recent trend data for a projection.").waitFor();
  assert.equal(await mobile.locator(".key-projection").count(), 0);
  await mobile.locator(".weight-goal").getByText("Not enough recent measurements for a reliable estimate.").waitFor();
  await mobile.getByRole("combobox", { name: "Projection", exact: true }).selectOption("0");

  await mobile.getByRole("img", { name: /Weight in kilograms/ }).focus();
  await mobile.keyboard.press("Home");
  await mobile.locator(".weight-tooltip").getByText("76.25 kg", { exact: true }).waitFor();
  await mobile.getByRole("img", { name: /Weight in kilograms/ }).dispatchEvent("pointerleave", { pointerType: "touch" });
  assert.equal(await mobile.locator(".weight-tooltip").count(), 1);
  await mobile.keyboard.press("Escape");
  assert.equal(await mobile.locator(".weight-tooltip").count(), 0);
  await mobile.getByRole("button", { name: "Add time or note" }).click();
  await assertAlignedAddButton(mobile, true);
  await mobile.getByLabel("Time (or now)").fill("07:30");
  await mobile.getByLabel("Note (optional)").fill("After a run");
  await mobile.getByRole("spinbutton", { name: "Weight (kg)", exact: true }).fill("76.5");
  await mobile.getByRole("button", { name: "Add", exact: true }).click();
  await mobile.getByText("2 logged").waitFor();
  const list = mobile.getByRole("region", { name: "Recorded measurements" });
  await list.getByRole("button", { name: /^Actions for 76.5 kg/ }).click();
  await list.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = list.locator(".weight-edit");
  assert.equal(await editor.getByLabel("Note (optional)").inputValue(), "After a run");
  await editor.getByLabel("Weight (kg)").fill("77");
  await editor.getByLabel("Note (optional)").fill("After a long run");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await mobile.getByText("Measurement updated.").waitFor();
  await list.getByText("After a long run", { exact: true }).waitFor();
  await list.getByRole("button", { name: /^Actions for 77.0 kg/ }).click();
  await mobile.keyboard.press("Escape");
  assert.equal(await list.getByRole("button", { name: "Remove", exact: true }).count(), 0);
  await list.getByRole("button", { name: /^Actions for 77.0 kg/ }).click();
  mobile.once("dialog", dialog => dialog.accept());
  await list.getByRole("button", { name: "Remove", exact: true }).click();
  await mobile.getByText("Measurement removed.").waitFor();
  assert.equal(await mobile.getByRole("button", {name:"Edit target weight"}).count(),0);
  assert.equal(await mobile.getByRole("link", {name:"Manage goals",exact:true}).getAttribute("href"),"/goals");
  const timeOrigin = await mobile.evaluate(() => performance.timeOrigin);
  const nav = mobile.getByRole("navigation", { name: "Body" });
  await mobile.getByRole("button", { name: "Body actions" }).click();
  assert.equal(await mobile.getByRole("link", { name: "Weight goals" }).getAttribute("href"), "/goals");
  await mobile.keyboard.press("Escape");
  await mobile.getByRole("heading", { name: "Overview" }).waitFor();
  assert.equal(await mobile.evaluate(() => performance.timeOrigin), timeOrigin);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await mobile.close();

  records.push(create({ day: daysAgo(60), kg: 79 }));
  for (const offset of [3, 5, 9, 15, 19, 24]) records.push(create({ day: daysAgo(offset), kg: 76 + offset / 10 }));
  const desktop = await open(1280);
  const chart = desktop.getByRole("img", { name: /Weight in kilograms/ });
  const key = desktop.locator(".weight-chart-key");
  await key.getByText("7-day average").waitFor();
  await assertAlignedAddButton(desktop, false);
  await desktop.getByRole("button", { name: "Add time or note" }).click();
  await assertAlignedAddButton(desktop, true);
  const projection = desktop.getByRole("combobox", { name: "Projection", exact: true });
  await projection.selectOption("30");
  await key.getByText("Projection", { exact: true }).waitFor();
  const estimate = desktop.locator(".weight-projection-note strong");
  await estimate.waitFor();
  const firstEstimate = await estimate.textContent();
  await projection.selectOption("60");
  await desktop.waitForFunction(previous =>
    document.querySelector(".weight-projection-note strong")?.textContent !== previous, firstEstimate);
  assert.equal(await desktop.locator(".weight-projection-note").locator("strong").count(), 1);
  await projection.selectOption("0");
  assert.equal(await desktop.locator(".key-projection").count(), 0);

  const ranges = desktop.getByRole("combobox", { name: "Chart range" });
  await chart.focus();
  await desktop.keyboard.press("Home");
  await desktop.locator(".weight-tooltip strong").getByText("78.4 kg", { exact: true }).waitFor();
  await ranges.selectOption("90D");
  await chart.focus();
  await desktop.keyboard.press("Home");
  await desktop.locator(".weight-tooltip strong").getByText("79.0 kg", { exact: true }).waitFor();
  await ranges.selectOption("7D");
  assert.equal(await ranges.inputValue(), "7D");
  assert.equal(await desktop.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await desktop.close();

  settings = { ...settings, target: 84.2 };
  records = [0, 3, 6, 9, 12, 15, 18, 21, 24].map(offset =>
    create({ day: daysAgo(offset), kg: 77 - 0.06 * offset }));
  const targetPage = await open(320);
  const targetCard = targetPage.locator(".weight-goal");
  const chartHorizon = targetPage.getByRole("combobox", { name: "Projection", exact: true });
  await targetCard.getByText("7.4 kg to 84.2 kg", { exact: true }).waitFor();
  assert.equal(await chartHorizon.inputValue(), "0");
  const estimatedDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/Vienna" })
    .format(new Date(daysAgo(-120) + "T12:00:00Z"));
  await targetCard.getByText("At this rate on " + estimatedDate, { exact: true }).waitFor();
  await targetPage.locator(".weight-current").getByText("+0.42 kg per week").waitFor();
  assert.equal(await targetPage.getByText(/per week|\/week/).count(), 1, "One rate on the page");
  assert.equal(await targetPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await chartHorizon.selectOption("90");
  await targetPage.locator(".key-projection").waitFor();
  await targetCard.getByText("At this rate on " + estimatedDate, { exact: true }).waitFor();
  await chartHorizon.selectOption("0");
  await targetCard.getByText("At this rate on " + estimatedDate, { exact: true }).waitFor();
  settings = { ...settings, target:75, direction:"loss" };
  await targetPage.reload();
  await targetCard.getByText("The recent trend is moving away from your goal.").waitFor();
  await targetPage.close();

  settings = { target: 85 };
  bodyRows = [
    { id: "recent", day: daysAgo(4), values: [{ field: "Shoulder circumference (cm)", value: 116 }, { field: "Waist circumference (cm)", value: 80 }], notes: "", revision: "fixture" },
    { id: "older", day: daysAgo(48), values: [{ field: "Shoulder circumference (cm)", value: 114 }, { field: "Waist circumference (cm)", value: 80 }], notes: "", revision: "fixture" },
    { id: "unpaired", day: daysAgo(1), values: [{ field: "Shoulder circumference (cm)", value: 130 }], notes: "", revision: "fixture" },
  ];
  const unconfigured = await open(390);
  await unconfigured.getByRole("link", { name: "Measurements", exact: true }).click();
  assert.equal(new URL(unconfigured.url()).hash, "#body");
  assert.equal(await unconfigured.getByLabel("Body measurements data source ID").count(), 0);
  await unconfigured.getByRole("button", { name: /Shoulder-to-waist.*1.45/ }).waitFor();
  await assertHeaderExport(unconfigured, "body");
  const shown = await unconfigured.locator(".overview-metric > span").allTextContents();
  const listed = await unconfigured.locator(".latest-row > span:first-child").allTextContents();
  assert.ok(shown.length && shown.every(name => !listed.some(row => row.startsWith(name))), "each value appears once");
  assert.equal(await unconfigured.locator(".overview-metric strong, .latest-row strong").filter({ hasText: "—" }).count(), 0, "missing values take no tile or row");
  await unconfigured.getByText(/Not measured yet: Height/).waitFor();
  await assertPanelSpacing(unconfigured);
  assert.equal(await unconfigured.getByLabel("Date", { exact: true }).count(), 0, "Overview has no open session");
  await unconfigured.getByRole("button", { name: /Shoulder-to-waist.*1.45/ }).click();
  await unconfigured.getByRole("heading", { name: "Progression" }).locator("..").locator("canvas").waitFor();
  await unconfigured.getByRole("combobox", { name: "Date range" }).selectOption("30");
  await unconfigured.getByText("Add another reading to see a trend.").waitFor();
  await unconfigured.getByRole("button", { name: "Quick entry", exact: true }).click();
  assert.equal(await unconfigured.getByRole("heading", { name: "Progression" }).count(), 0);
  assert.equal(await unconfigured.locator(".body-session-form details[open]").count(), 0);
  const bodyDate = unconfigured.getByLabel("Date", { exact: true });
  for (const width of [320, 390, 430, 1280]) {
    await unconfigured.setViewportSize({ width, height: 900 });
    assert.ok(await bodyDate.evaluate(input => {
      const field = input.getBoundingClientRect();
      const label = input.closest("label").getBoundingClientRect();
      return field.right <= label.right + 1 && field.left >= label.left - 1;
    }), "Body date field fits at " + width + "px");
    assert.ok(await unconfigured.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await unconfigured.setViewportSize({ width: 390, height: 900 });
  await bodyDate.fill(daysAgo(2));
  await unconfigured.getByText("Torso", { exact: true }).click();
  await unconfigured.getByRole("button", { name: "Show last readings" }).click();
  const waist = unconfigured.getByLabel("Waist circumference (cm)", { exact: true });
  assert.equal(await waist.inputValue(), "");
  assert.equal(await waist.getAttribute("placeholder"), "80");
  await waist.fill("81.25");
  await unconfigured.getByText("Optional details", { exact: true }).click();
  await unconfigured.getByLabel("Notes", { exact: true }).fill("Morning reading");
  await unconfigured.getByRole("button", { name: "Save session" }).click();
  await unconfigured.getByText("Session saved.").waitFor();
  const bodyHistory = unconfigured.locator(".measurement-history");
  const fresh = bodyHistory.locator("article").filter({ hasText: new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/Vienna" }).format(new Date(daysAgo(2) + "T12:00:00Z")) });
  await fresh.getByRole("button", { name: /View details/ }).click();
  await fresh.getByText(/81.25/).waitFor();
  assert.equal(bodyRows[0].day, daysAgo(2));
  assert.deepEqual(bodyRows[0].values, [{ field: "Waist circumference (cm)", value: 81.25 }]);
  await fresh.getByRole("button", { name: /^Actions for/ }).click();
  await fresh.getByRole("button", { name: "Edit" }).click();
  await unconfigured.getByLabel("Waist circumference (cm)", { exact: true }).fill("82.5");
  await unconfigured.getByRole("button", { name: "Save changes" }).click();
  await unconfigured.getByText("Session updated.").waitFor();
  await fresh.getByRole("button", { name: /View details/ }).click();
  await fresh.getByText(/82.5/).waitFor();
  await unconfigured.setViewportSize({ width: 320, height: 900 });
  assert.equal(await unconfigured.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  unconfigured.once("dialog", dialog => dialog.accept());
  await fresh.getByRole("button", { name: /^Actions for/ }).click();
  await fresh.getByRole("button", { name: "Delete" }).click();
  await unconfigured.getByText("Session deleted.").waitFor();
  assert.equal(bodyRows.length, 3);
  await unconfigured.getByRole("button", { name: "Start guided session" }).click();
  await unconfigured.getByRole("button", { name: "Start measurements" }).click();
  await unconfigured.getByLabel("Height (cm)", { exact: true }).fill("187");
  await unconfigured.getByRole("button", { name: "Switch to quick entry" }).click();
  await unconfigured.getByText("General", { exact: true }).click();
  assert.equal(await unconfigured.getByLabel("Height (cm)", { exact: true }).inputValue(), "187");
  unconfigured.once("dialog", dialog => dialog.dismiss());
  await unconfigured.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await unconfigured.getByLabel("Height (cm)", { exact: true }).inputValue(), "187");
  unconfigured.once("dialog", dialog => dialog.accept());
  await unconfigured.getByRole("button", { name: "Cancel", exact: true }).click();
  await unconfigured.getByRole("heading", { name: "Overview" }).waitFor();
  await unconfigured.getByRole("button", { name: "Vitals", exact: true }).click();
  await unconfigured.getByRole("button", { name: "Log reading" }).click();
  await unconfigured.getByLabel("Systolic blood pressure (mmHg)", { exact: true }).fill("142");
  await unconfigured.getByLabel("Diastolic blood pressure (mmHg)", { exact: true }).fill("67");
  await unconfigured.getByText("Optional details", { exact: true }).click();
  await unconfigured.getByLabel("Time (or now)", { exact: true }).fill("08:00");
  await unconfigured.getByRole("button", { name: "Save session" }).click();
  await unconfigured.getByText("142/67 mmHg", { exact: true }).first().waitFor();
  await unconfigured.getByRole("button", { name: "Guided session", exact: true }).click();
  await unconfigured.getByLabel("Time (or now)", { exact: true }).fill("09:00");
  await unconfigured.getByRole("button", { name: "Start measurements" }).click();
  await unconfigured.getByLabel("Systolic blood pressure (mmHg)", { exact: true }).fill("130");
  await unconfigured.getByLabel("Diastolic blood pressure (mmHg)", { exact: true }).fill("70");
  await unconfigured.getByRole("button", { name: "Continue" }).click();
  await unconfigured.getByRole("button", { name: "Save session" }).click();
  await unconfigured.getByText("130/70 mmHg", { exact: true }).first().waitFor();
  await unconfigured.getByRole("button", { name: "Body measurements", exact: true }).click();
  assert.equal(await unconfigured.getByRole("combobox", { name: "Measurement", exact: true }).inputValue(), "ratio:Shoulder-to-waist");
  await unconfigured.close();
  settings={connected:true,source:'weight',target:82,goalsManaged:true,activeGoal:{id:'weight-goal',name:'Weight',target:82,targetMax:null,deadline:'2027-02-13',milestone:'Winter milestone',achievedAt:null}};
  records=[create({day:daysAgo(2),kg:80}),create({day:daysAgo(1),kg:81}),create({day:today,kg:83})];
  const linked=await open(390);
  await linked.locator('.weight-goal-context').getByText('Winter milestone',{exact:true}).waitFor();
  assert.equal(await linked.getByRole('button',{name:'Edit target weight'}).count(),0);
  assert.equal(await linked.getByRole('link',{name:'Winter milestone',exact:true}).getAttribute('href'),'/goals?goal=weight-goal');
  await linked.locator('.weight-current').getByText('81.3',{exact:true}).waitFor();
  await linked.locator('.weight-goal').getByText('0.7 kg to 82 kg',{exact:true}).waitFor();
  await linked.locator('.weight-goal').getByText(/due 13 Feb 2027/).waitFor();
  for(const width of [320,375,390,430,1280]){
    await linked.setViewportSize({width,height:900});
    await assertAlignedAddButton(linked,false);
    assert.ok(await linked.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await linked.screenshot({path:`/tmp/dacho-refinement/body-${width}.png`,fullPage:true});
  }
  // The page and the card on Home show the same weight, rate and distance.
  records=Array.from({length:18},(_,i)=>create({day:daysAgo(i),kg:80-i*.05+(i%3)*.2}));
  await linked.reload();
  await linked.locator('.weight-current').getByText(/per week/).waitFor();
  const lines=async root=>(await root.innerText()).split('\n').map(line=>line.trim()).filter(line=>line&&!line.startsWith('Latest'));
  const onPage=[...await lines(linked.locator('.weight-current')),await linked.locator('.weight-goal > strong').innerText()];
  await linked.goto(base+'/home');
  await linked.locator('.home-weight .weight-summary').waitFor();
  assert.deepEqual(await lines(linked.locator('.home-weight .weight-summary')),onPage);
  // The plus on both leads straight to the input.
  await linked.getByRole('link',{name:'Log weight',exact:true}).click();
  await linked.waitForFunction(()=>document.activeElement?.matches('.weight-add-form input[role="spinbutton"]'));
  await linked.getByRole('heading',{name:'Overview'}).scrollIntoViewIfNeeded();
  await linked.getByRole('spinbutton',{name:'Weight (kg)',exact:true}).blur();
  await linked.getByRole('link',{name:'Log weight',exact:true}).click();
  await linked.waitForFunction(()=>document.activeElement?.matches('.weight-add-form input[role="spinbutton"]'));
  await linked.close();
  console.log("Weight smoke passed: empty state, mobile logging, same-day entries, editing, removal, target, chart tooltips and ranges");
} finally {
  await browser.close();
}
