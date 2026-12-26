import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const web = fileURLToPath(new URL("../dist", import.meta.url));
const shots = process.env.SCHOOL_SCREENSHOTS;
let role = "admin", status = { sources: [], feedUrl: null, timetable: null, total: 0, upcoming: [] };
const puts = [];
const connected = (source, extra = {}) => ({ source, lastSuccess: "2026-12-26T09:00:00Z", lastError: null, paused: false, ...extra });
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://127.0.0.1");
  const json = (value, code = 200) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(value));
  let body = "";
  for await (const chunk of req) body += chunk;
  if (pathname === "/auth/get-session") return json({ user: { id: "tester", name: "Tester", role } });
  if (pathname === "/api/account/access") return json({ modules: { files: true, nutrition: true, weight: true, boostcamp: true } });
  if (pathname === "/api/school") return json(status);
  if (pathname.startsWith("/api/school/sources/") && req.method === "PUT") {
    puts.push([pathname.split("/").pop(), JSON.parse(body)]);
    if (puts.length === 1) return json({ error: "This is not a complete WebUntis QR code link." }, 400);
    status = {
      sources: [connected("webuntis", { lastError: "Not available: exams." }), connected("moodle", { paused: true, lastError: "Moodle no longer accepts this calendar link. Create a new one and reconnect." })],
      feedUrl: "https://app.dacho.me/api/school/calendar/sample-token-sample-token-sample-token-1234.ics", timetable: { lessons: 212, until: "2027-03-19T12:00:00Z" }, total: 24,
      upcoming: [
        { key: "a", title: "Exam: MATH", startsAt: "2027-01-12T07:00:00Z", day: null, location: "R1" },
        { key: "b", title: "Homework: ENG", startsAt: "2027-01-13T23:00:00Z", day: "2027-01-14", location: "" },
      ],
    };
    return json(status);
  }
  if (pathname.startsWith("/api/")) return json({});
  const file = pathname.startsWith("/assets/") ? path.join(web, pathname) : path.join(web, "index.html");
  const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html";
  try { res.writeHead(200, { "content-type": type }).end(await readFile(file)); } catch { res.writeHead(404).end(); }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.goto(base + "/more?settings=integrations");
  await page.getByRole("link", { name: /^School calendar/ }).click();
  await page.getByRole("button", { name: "Connect WebUntis", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Connect WebUntis" });
  await sheet.getByLabel("QR code link").fill("untis://incomplete");
  if (shots) await page.screenshot({ path: shots + "/connect.png" });
  await sheet.getByRole("button", { name: "Connect", exact: true }).click();
  await sheet.getByText("This is not a complete WebUntis QR code link.").waitFor();
  await sheet.getByRole("button", { name: "Enter details instead" }).click();
  for (const [label, value] of [["Server", "sample.webuntis.com"], ["School", "sample"], ["User", "student"], ["Key", "ABCDEFGH"]])
    await sheet.getByLabel(label, { exact: true }).fill(value);
  await sheet.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByText("WebUntis connected.").waitFor();
  assert.deepEqual(puts[1], ["webuntis", { server: "sample.webuntis.com", school: "sample", user: "student", key: "ABCDEFGH" }]);
  await page.getByText("Reconnect needed").waitFor();
  assert.match(await page.getByLabel("Private link").inputValue(), /\.ics$/);
  await page.getByText(/Next 2 of 24/).waitFor();
  await page.getByText(/212 lesson blocks until/).waitFor();
  if (shots) await page.screenshot({ path: shots + "/desktop.png", fullPage: true });
  await page.setViewportSize({ width: 360, height: 800 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "No horizontal overflow");
  if (shots) await page.screenshot({ path: shots + "/mobile.png", fullPage: true });
  role = "user";
  await page.goto(base + "/more?settings=integrations");
  await page.getByRole("link", { name: /^RENPHO/ }).waitFor();
  assert.equal(await page.getByRole("link", { name: /^School calendar/ }).count(), 0);
  await page.goto(base + "/more?settings=school");
  await page.getByText("Access unavailable.").waitFor();
  console.log("School calendar connection, errors, feed, mobile layout and administrator check passed.");
} finally { await browser.close(); server.close(); }
