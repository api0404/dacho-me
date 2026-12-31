import assert from "node:assert/strict";
import { chromium } from "playwright";

// Changes to files, collections and links, with a small in-memory server.
const base = process.env.FRONTEND_TEST_URL || "http://127.0.0.1:8097";
const user = { id: "1", name: "Synthetic", email: "synthetic@example.test", role: "user" };
const file = (id, name, visibility, mime = "text/plain") => ({
  id, name, visibility, mime, size: 4, previewable: false, expiresAt: null,
  url: "https://f.example.test/" + id, viewUrl: "https://f.example.test/view/" + id, downloadUrl: "https://f.example.test/get/" + id,
});
const collection = (id, name, visibility, files) => ({
  id, name, visibility, files, createdAt: 0, expiresAt: null,
  url: "https://f.example.test/c/" + id, downloadUrl: "https://f.example.test/c/" + id + "/zip",
});
let files = [file("f1", "One.txt", "private"), file("f2", `<i>"Two"</i> & more.txt`, "public")];
let bundles = [collection("b1", "Shared", "public", [files[1]])];
let links = [{ id: "l1", name: "Docs", slug: "docs", target: "https://example.com/docs", url: "https://f.example.test/s/docs", accessCount: 1, expiresAt: null }];
let refused = "", holdSearch;
const changes = [], uploads = [], errors = [], answers = [], questions = [];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(10_000);
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "warning" || /regular expression/.test(message.text())) errors.push(message.text()); });
page.on("dialog", dialog => {
  questions.push(dialog.message());
  const answer = answers.shift();
  return answer === undefined || answer === false ? dialog.dismiss() : dialog.accept(answer === true ? undefined : answer);
});
await page.route("**/auth/get-session", route => route.fulfill({ json: { user } }));
await page.route("**/api/**", async route => {
  const request = route.request(), url = new URL(request.url());
  const path = url.pathname.slice(4), method = request.method();
  const [, kind, id, , member] = path.split("/");
  const json = (value, status = 200) => route.fulfill({ status, json: value });
  if (path === "/account/profile") return json({ ...user, modules: { files: true } });
  if (path === "/account/access") return json({ modules: { files: true }, timezone: "UTC" });
  if (kind === "uploads") {
    if (method === "POST" && !id) {
      const body = request.postDataJSON();
      uploads.push(body);
      const saved = file("u" + uploads.length, body.name, body.visibility);
      files = [saved, ...files];
      return json({ uploadId: saved.id, offset: 0, chunkSize: 1024 }, 201);
    }
    return json({ offset: 4, complete: true, file: files.find(item => item.id === id) });
  }
  if (!["files", "bundles", "links"].includes(kind)) return json({});
  if (method === "GET") {
    if (kind === "bundles") return json({ bundles });
    if (kind === "links") return json({ links });
    const query = url.searchParams.get("q");
    const matches = files.filter(item => item.name.includes(query));
    if (query === "slow") await new Promise(resolve => { holdSearch = resolve; });
    return json({ files: matches, total: matches.length, hasMore: false, storage: { used: 1, quota: 100, free: 100, minimumFree: 1 } });
  }
  const body = request.postData() ? request.postDataJSON() : undefined;
  changes.push([method, path, body]);
  if (refused === kind) return json({ error: "Synthetic refusal." }, 500);
  if (kind === "bundles" && !id) {
    const bundle = collection("b" + (bundles.length + 1), body.name, body.visibility, files.filter(item => body.fileIds.includes(item.id)));
    bundles = [...bundles, bundle];
    return json({ bundle });
  }
  if (kind === "bundles") bundles = bundles.map(bundle => bundle.id !== id ? bundle : {
    ...bundle, ...(body?.visibility && { visibility: body.visibility }),
    files: member ? bundle.files.filter(item => item.id !== member)
      : body?.fileIds ? body.fileIds.map(item => bundle.files.find(file => file.id === item))
      : body?.fileId ? [...bundle.files, files.find(item => item.id === body.fileId)] : bundle.files,
  });
  if (kind === "links") links = links.map(link => ({ ...link, ...body }));
  if (kind === "files" && method === "DELETE") files = files.filter(item => item.id !== id);
  return json({ ok: true });
});

const button = (name, scope = page) => scope.getByRole("button", { name, exact: true });
const toast = text => page.locator(".app-toast").getByText(text, { exact: true }).waitFor();
const select = (label, scope) => scope.locator(".field").filter({ hasText: label }).locator("select");
try {
  await page.goto(base + "/files");
  const rows = page.locator(".file-row");
  await rows.nth(1).waitFor();
  assert.equal(await page.locator(".file-name").nth(1).textContent(), files[1].name);

  // Only one menu is open, and Escape returns to its button.
  const menus = page.locator(".file-menu"), firstMenu = page.getByLabel("Actions for One.txt");
  await menus.nth(1).locator("summary").click();
  await firstMenu.click();
  assert.deepEqual(await menus.evaluateAll(items => items.map(item => item.open)), [true, false]);
  await page.keyboard.press("Escape");
  assert.deepEqual(await menus.evaluateAll(items => items.map(item => item.open)), [false, false]);
  assert.equal(await firstMenu.evaluate(element => element === document.activeElement), true);

  // A search that answers late must not replace a newer one.
  const search = page.getByLabel("Search filenames");
  await search.fill("slow");
  while (!holdSearch) await page.waitForTimeout(20);
  await search.fill("One");
  await page.waitForTimeout(300);
  holdSearch();
  await page.waitForFunction(() => document.querySelector("#library-count")?.textContent === "1 of 1");
  assert.equal(await rows.count(), 1);
  await search.fill("");
  await rows.nth(1).waitFor();

  // A refused bulk change says so and keeps the selection.
  await button("Select").click();
  await page.getByRole("checkbox", { name: "Select One.txt" }).check();
  refused = "files";
  await button("Set expiry").click();
  await toast("Synthetic refusal.");
  assert.equal(await page.locator("#bulk-count").textContent(), "1 selected");
  refused = "";

  // Adding a private file to a public collection needs a confirmation.
  const before = changes.length;
  answers.push(false);
  await button("Add to collection").click();
  assert.match(questions.at(-1), /non-public files accessible/);
  assert.equal(changes.length, before);
  answers.push(true);
  await button("Add to collection").click();
  await toast("Added to collection");
  assert.deepEqual(changes.at(-1), ["POST", "/bundles/b1/files", { fileId: "f1", confirmExposure: true }]);

  // Collections: remove an item, then decline and refuse a visibility change.
  await page.getByRole("link", { name: "Collections", exact: true }).click();
  const bundle = page.locator(".bundle").first(), visibility = select("Visibility", bundle);
  await button("Reorder", bundle).click();
  assert.equal(await button(`Move ${files[1].name} up`, bundle).isDisabled(), true);
  await button("Move One.txt up", bundle).click();
  await page.waitForFunction(() => document.querySelector(".bundle-order li span")?.textContent === "One.txt");
  assert.deepEqual(changes.at(-1), ["PATCH", "/bundles/b1", { fileIds: ["f1", "f2"] }]);
  await button("Done", bundle).click();
  await button("Remove One.txt", bundle).click();
  await button("Remove One.txt", bundle).waitFor({ state: "detached" });
  assert.equal(await select("Add existing media", bundle).inputValue(), "f1");
  answers.push(false);
  await visibility.selectOption("protected");
  await page.waitForFunction(() => document.querySelector(".bundle select").value === "public");
  refused = "bundles";
  await visibility.selectOption("private");
  await toast("Synthetic refusal.");
  assert.equal(await visibility.inputValue(), "public");
  refused = "";
  await visibility.selectOption("private");
  await bundle.getByText(/· private/).waitFor();

  // Short links: the browser checks the slug, and an edit asks for each value.
  await page.getByRole("link", { name: "Short links", exact: true }).click();
  await button("Edit").waitFor();
  await page.getByLabel("Destination URL").fill("https://example.com/new");
  await page.getByLabel("Custom slug").fill("a b");
  assert.equal(await page.getByLabel("Custom slug").evaluate(input => input.validity.patternMismatch), true);
  answers.push("Guide", "https://example.com/guide", "guide");
  await button("Edit").click();
  await page.getByText("https://example.com/guide", { exact: true }).waitFor();
  assert.deepEqual(changes.at(-1), ["PATCH", "/links/l1", { name: "Guide", target: "https://example.com/guide", slug: "guide" }]);

  // Several uploads become one collection; only the marked video loses its sound.
  await page.getByRole("link", { name: "Upload", exact: true }).click();
  await page.locator("#file").setInputFiles([
    { name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("abcd") },
    { name: "clip.mkv", mimeType: "video/x-matroska", buffer: Buffer.from("abcd") },
    { name: "extra.txt", mimeType: "text/plain", buffer: Buffer.from("abcd") },
  ]);
  await button("Upload selected").click();
  await toast("Choose separate URLs or one collection");
  await button("Remove extra.txt").click();
  await page.getByLabel("Upload without sound").check();
  await page.locator("#multi-mode").selectOption("bundle");
  await button("Upload selected").click();
  await toast("Name the collection");
  await page.getByLabel("Collection name").fill("Weekend");
  await button("Upload selected").click();
  await page.locator("#result").getByRole("heading", { name: "Weekend" }).waitFor();
  await page.locator("#upload-status").getByText("Uploaded 2 files", { exact: true }).waitFor();
  assert.deepEqual(uploads.map(({ name, muteAudio }) => [name, muteAudio]), [["note.txt", false], ["clip.mkv", true]]);
  assert.deepEqual(changes.at(-1)[2].fileIds, ["u1", "u2"]);
  assert.equal(await page.locator("#selection").isVisible(), false);

  // The new files are listed without reloading the page.
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByRole("link", { name: /note\.txt/ }).waitFor();
  answers.push(true);
  await page.getByLabel("Actions for note.txt").click();
  await button("Delete", page.locator(".file-menu[open]")).click();
  await page.getByRole("link", { name: /note\.txt/ }).waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("Files actions passed");
} catch (cause) {
  console.error(JSON.stringify({ url: page.url(), errors, changes, body: (await page.locator("body").innerText()).slice(0, 1500) }));
  throw cause;
} finally {
  await browser.close();
}
