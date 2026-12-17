// dacho.me Nutrition widget | API v1 | script v1
// Import into Scriptable. Run in the app to configure or preview.
const BASE = "https://app.dacho.me";
const KEY = "dacho.widgets.nutrition.v1";
const TOKEN = /^dw1_[a-f0-9]{64}$/;
const theme = {
  bg: Color.dynamic(new Color("#ffffff"), new Color("#151617")),
  fg: Color.dynamic(new Color("#191b20"), new Color("#ececed")),
  muted: Color.dynamic(new Color("#4f5662"), new Color("#9b9b9f")),
  track: Color.dynamic(new Color("#e0e2e5"), new Color("#36373a")),
  accent: Color.dynamic(new Color("#b23b35"), new Color("#6d9ce0"))
};
function label(stack, text, size, color = theme.fg, bold = false) {
  const t = stack.addText(String(text));
  t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.65;
  return t;
}
const fmt = value => value == null ? "—" : Math.round(value).toLocaleString("en-US");
function bar(stack, metric, width) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, 5);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const fraction = metric.consumed == null || !metric.target ? 0 : Math.max(0, Math.min(1, metric.consumed / metric.target));
  ctx.setFillColor(theme.track);
  ctx.fillRect(new Rect(0,0,width,5));
  if (fraction > 0) {
    ctx.setFillColor(theme.accent);
    ctx.fillRect(new Rect(0,0,width*fraction,5));
  }
  const image = stack.addImage(ctx.getImage());
  image.imageSize = new Size(width, 5);
}
function baseWidget() {
  const w = new ListWidget();
  w.backgroundColor = theme.bg;
  w.setPadding(12,12,12,12);
  w.url = BASE + "/nutrition";
  w.refreshAfterDate = new Date(Date.now() + 30*60*1000);
  return w;
}
function message(text) {
  const w = baseWidget();
  label(w,"Nutrition",12,theme.muted,true);
  w.addSpacer();
  label(w,text,14,theme.fg,true);
  w.addSpacer();
  return w;
}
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
  req.headers = { Authorization: "Bearer " + token, Accept: "application/json" };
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
  const w = baseWidget(), m = data.data, medium = family === "medium";
  const header = w.addStack();
  label(header,"Nutrition",12,theme.muted,true);
  header.addSpacer();
  if (medium) label(header,data.date.slice(5),11,theme.muted);
  w.addSpacer(5);
  label(w,fmt(m.energy.remaining == null ? null : Math.abs(m.energy.remaining)),medium?30:28,theme.fg,true);
  label(w,m.energy.remaining != null && m.energy.remaining < 0 ? "kcal over target" : "kcal remaining",10,theme.muted);
  w.addSpacer(5);
  label(w,fmt(m.energy.consumed)+" / "+fmt(m.energy.target)+" kcal",11);
  bar(w,m.energy,medium?230:105);
  w.addSpacer();
  if (medium) {
    const row = w.addStack();
    for (const [i,key] of ["protein","carbs","fat"].entries()) {
      if (i) row.addSpacer();
      const col = row.addStack();
      col.layoutVertically();
      label(col,key[0].toUpperCase()+key.slice(1),10,theme.muted);
      label(col,fmt(m[key].consumed)+" / "+fmt(m[key].target)+" g",11,theme.fg,true);
      bar(col,m[key],68);
    }
  } else {
    label(w,"P "+fmt(m.protein.consumed)+" / "+fmt(m.protein.target)+" g",10,theme.muted);
  }
  w.addSpacer(4);
  const status = data.status === "empty" ? "No entries" : data.status === "partial" ? "Partial · " : "";
  label(w,(status === "No entries" ? status + " · " : status) + "Updated " + new Date(data.generatedAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}),9,theme.muted);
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
