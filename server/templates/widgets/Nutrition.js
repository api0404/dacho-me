// @dacho-widget-ui
// Nutrition widget | API v1 | script v4
// Import into Scriptable. Run in the app to configure or preview.
const BASE = "https://app.dacho.me";
const KEY = "dacho.widgets.nutrition.v1";
const TOKEN = /^dw1_[a-f0-9]{64}$/;
const { theme, space, text, base, progress, refresh, header, hero, metric, state } = WidgetUI;
const fmt = value => value == null ? "—" : Math.round(value).toLocaleString("en-US");
const message = value => state("Nutrition", value, BASE + "/nutrition");
function validate(payload) {
  if (payload?.schemaVersion !== 1 || !["ok","empty","partial"].includes(payload.status) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(payload.date) || !Number.isFinite(Date.parse(payload.generatedAt))) throw Error("Unsupported response");
  for (const [key, unit] of [["energy","kcal"],["protein","g"],["carbs","g"],["fat","g"]]) {
    const m = payload.data?.[key];
    if (!m || m.unit !== unit || !Number.isFinite(m.target) || m.target < 0 ||
        !(m.consumed === null || Number.isFinite(m.consumed)) ||
        !(m.remaining === null || Number.isFinite(m.remaining))) throw Error("Invalid response");
  }
  return payload;
}
async function load(token) {
  const req = new Request(BASE + "/api/widgets/v1/nutrition");
  req.headers = { Authorization: "Bearer " + token, Accept: "application/json", "Cache-Control": "no-cache" };
  req.timeoutInterval = 10;
  let body;
  try { body = await req.loadString(); } catch (_) { throw Error("Unavailable"); }
  const status = req.response?.statusCode;
  if (status === 401 || status === 403) throw Error("Access denied");
  if (status !== 200) throw Error("Unavailable");
  return validate(JSON.parse(body));
}
function render(data, family) {
  if (family !== "small" && family !== "medium") return message("Use small or medium");
  const w = base(BASE + "/nutrition"), m = data.data, medium = family === "medium";
  const screenWidth = Math.min(Device.screenSize().width, Device.screenSize().height);
  const width = medium ? Math.min(324, Math.max(220, screenWidth - 86)) : Math.min(105, Math.max(76, (screenWidth - 68) / 2 - 36));
  const macroWidth = Math.floor((width - space.md * 2) / 3);
  const updated = new Date(data.generatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  // An in-progress day is normal; missing nutrition remains visible through null values.
  const stamp = data.status === "empty" ? "No entries · " + updated : updated;
  header(w, "Nutrition", medium ? stamp : undefined);
  w.addSpacer(space.xs);
  hero(w, fmt(m.energy.remaining == null ? null : Math.abs(m.energy.remaining)), m.energy.remaining != null && m.energy.remaining < 0 ? "kcal over target" : "kcal remaining", medium);
  w.addSpacer(space.xs);
  const summary = w.addStack();
  text(summary, fmt(m.energy.consumed) + " / " + fmt(m.energy.target) + " kcal", 10, theme.muted);
  if (medium && m.energy.consumed != null && m.energy.target > 0) {
    summary.addSpacer();
    text(summary, Math.round(m.energy.consumed / m.energy.target * 100) + "%", 10, theme.muted);
  }
  w.addSpacer(space.xs);
  progress(w, m.energy.consumed, m.energy.target, width, 5);
  w.addSpacer();
  if (medium) {
    const row = w.addStack();
    for (const [i, key] of ["protein", "carbs", "fat"].entries()) {
      if (i) row.addSpacer();
      metric(row, key[0].toUpperCase() + key.slice(1), m[key].consumed, m[key].target, "g", macroWidth, fmt);
    }
  } else {
    text(w, "P " + fmt(m.protein.consumed) + " / " + fmt(m.protein.target) + " g", 10, theme.muted);
    w.addSpacer(space.xs);
    refresh(w, stamp);
  }
  return w;
}
async function configure() {
  const alert = new Alert();
  alert.title = "dacho.me Nutrition";
  alert.message = "Create a Nutrition widget token in dacho.me Settings → Integrations → iOS Widgets.";
  alert.addSecureTextField("Widget token");
  alert.addAction("Save token");
  if (Keychain.contains(KEY)) {
    alert.addAction("Preview");
    alert.addDestructiveAction("Remove token");
  }
  alert.addCancelAction("Cancel");
  const selection = await alert.presentAlert();
  if (selection === 0) {
    const token = alert.textFieldValue(0).trim();
    if (!TOKEN.test(token)) return false;
    await load(token);
    Keychain.set(KEY,token);
  } else if (selection === 2) {
    Keychain.remove(KEY);
    return false;
  } else if (selection !== 1) return false;
  return true;
}
async function main() {
  let w;
  try {
    if (!config.runsInWidget && !(await configure())) return;
    if (!Keychain.contains(KEY)) w = message("Run setup in Scriptable");
    else w = render(await load(Keychain.get(KEY)), config.runsInWidget ? config.widgetFamily : "medium");
  } catch (error) {
    w = message(error.message === "Access denied" ? "Access denied · set up again" : "Data unavailable");
  }
  if (config.runsInWidget) Script.setWidget(w);
  else await w.presentMedium();
}
await main();
Script.complete();
