// dacho.me shared Scriptable stylesheet v1
const WidgetUI = (() => {
  const dynamic = (light, dark, alpha = 1) => Color.dynamic(new Color(light, alpha), new Color(dark, alpha));
  const theme = {
    bg: dynamic("#ffffff", "#151617"),
    fg: dynamic("#191b20", "#ececed"),
    muted: dynamic("#4f5662", "#b8b8bd"),
    track: dynamic("#191b20", "#ececed", 0.30),
    accent: dynamic("#b23b35", "#6d9ce0"),
    control: dynamic("#191b20", "#ececed", 0.08)
  };
  const space = Object.freeze({ xs: 4, sm: 8, md: 12, margin: 16, horizontal: 18 });
  function text(stack, value, size = 11, color = theme.fg, weight = "regular") {
    const t = stack.addText(String(value));
    t.font = weight === "semibold" ? Font.semiboldSystemFont(size) : weight === "medium" ? Font.mediumSystemFont(size) : Font.systemFont(size);
    t.textColor = color;
    t.lineLimit = 1;
    t.minimumScaleFactor = 0.7;
    return t;
  }
  function base(url, refreshMinutes = 30) {
    const w = new ListWidget();
    w.backgroundColor = theme.bg;
    w.setPadding(space.margin, space.horizontal, space.margin, space.horizontal);
    w.spacing = 0;
    if (url) w.url = url;
    w.refreshAfterDate = new Date(Date.now() + refreshMinutes * 60000);
    return w;
  }
  function progress(stack, value, target, width, height = 4) {
    const fraction = Number.isFinite(value) && Number.isFinite(target) && target > 0 ? Math.max(0, Math.min(1, value / target)) : 0;
    const indicator = stack.addProgress(fraction * 100, { style: "linear", progressColor: theme.accent, trackColor: theme.track, thickness: height });
    indicator.size = new Size(width, height);
    return indicator;
  }
  function refresh(stack, value, id = "refresh") {
    const control = stack.addStack();
    control.centerAlignContent();
    control.backgroundColor = theme.control;
    control.cornerRadius = 10;
    control.setPadding(3, 7, 3, 7);
    const icon = control.addImage(SFSymbol.named("arrow.clockwise").image);
    icon.imageSize = new Size(10, 10);
    icon.tintColor = theme.muted;
    control.addSpacer(space.xs);
    control.setAction("Refresh widget data", { id });
    text(control, value, 10, theme.muted, "medium");
    return control;
  }
  function header(widget, title, timestamp) {
    const row = widget.addStack();
    row.centerAlignContent();
    text(row, title, 12, theme.fg, "semibold");
    row.addSpacer();
    if (timestamp) refresh(row, timestamp);
    return row;
  }
  function hero(widget, value, context, inline = true) {
    const row = widget.addStack();
    row.bottomAlignContent();
    text(row, value, inline ? 32 : 28, theme.fg, "semibold");
    if (inline) {
      row.addSpacer(space.sm);
      text(row, context, 10, theme.muted);
      row.addSpacer();
    } else text(widget, context, 10, theme.muted);
    return row;
  }
  function metric(stack, name, value, target, unit, width, fmt) {
    const col = stack.addStack();
    col.layoutVertically();
    col.spacing = space.xs;
    text(col, name, 10, theme.muted);
    const row = col.addStack();
    row.bottomAlignContent();
    row.spacing = 2;
    text(row, fmt(value), 14, theme.fg, "semibold");
    text(row, "/ " + fmt(target) + " " + unit, 10, theme.muted);
    progress(col, value, target, width);
    return col;
  }
  function state(title, message, url) {
    const w = base(url);
    header(w, title);
    w.addSpacer();
    text(w, message, 14, theme.fg, "semibold");
    w.addSpacer();
    return w;
  }
  function width(family) {
    const screenWidth = Math.min(Device.screenSize().width, Device.screenSize().height);
    return family === "medium" ? Math.min(324, Math.max(220, screenWidth - 86)) : Math.min(120, Math.max(76, (screenWidth - 68) / 2 - 36));
  }
  function time(value) {
    return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  function sparkline(stack, points, chartWidth, height = 28) {
    const valid = points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (valid.length < 2) return;
    const minX = Math.min(...valid.map(p => p.x)), maxX = Math.max(...valid.map(p => p.x));
    const minY = Math.min(...valid.map(p => p.y)), maxY = Math.max(...valid.map(p => p.y));
    const range = Math.max(maxY - minY, 0.1);
    const ctx = new DrawContext();
    ctx.size = new Size(chartWidth, height);
    ctx.opaque = false;
    ctx.respectScreenScale = true;
    const path = new Path();
    valid.forEach((p,i) => {
      const point = new Point(2 + (p.x-minX)/Math.max(maxX-minX,1)*(chartWidth-4), height-3-(p.y-minY)/range*(height-6));
      if (i===0) path.move(point); else path.addLine(point);
    });
    ctx.setStrokeColor(theme.accent);
    ctx.setLineWidth(2);
    ctx.addPath(path);
    ctx.strokePath();
    const image = stack.addImage(ctx.getImage());
    image.imageSize = new Size(chartWidth,height);
  }
  async function run({id,title,route,render}) {
    const origin = "https://app.dacho.me";
    const key = "dacho.widgets."+id+".v1";
    const url = origin+route;
    async function load(token) {
      const request = new Request(origin+"/api/widgets/v1/data/"+encodeURIComponent(id));
      request.headers = { Authorization: "Bearer "+token, Accept: "application/json", "Cache-Control":"no-cache" };
      request.timeoutInterval = 10;
      const result = await request.loadString();
      if ([401,403].includes(request.response?.statusCode)) throw Error("Access denied");
      if (request.response?.statusCode !== 200) throw Error("Data unavailable");
      const data = JSON.parse(result);
      if (data.schemaVersion!==1 || data.widget!==id || !Number.isFinite(Date.parse(data.generatedAt)) ||
          !Number.isInteger(data.refreshMinutes) || data.refreshMinutes<15 || data.refreshMinutes>1440) throw Error("Unsupported response");
      return data;
    }
    let widget, interval=30;
    try {
      if (!config.runsInWidget && !Keychain.contains(key)) {
        const alert=new Alert();
        alert.title=title;
        alert.message="Paste this widget's device token from dacho.me Settings.";
        alert.addSecureTextField("Widget token");
        alert.addAction("Save token");
        alert.addCancelAction("Cancel");
        if (await alert.presentAlert()!==0) { Script.complete(); return; }
        const token=alert.textFieldValue(0).trim();
        if (!/^dw1_[a-f0-9]{64}$/.test(token)) throw Error("Invalid token");
        await load(token);
        Keychain.set(key,token);
      }
      const family=config.runsInWidget?config.widgetFamily:"medium";
      if (!Keychain.contains(key)) widget=state(title,"Run setup in Scriptable",url);
      else if (!["small","medium"].includes(family)) widget=state(title,"Use small or medium",url);
      else {
        const payload=await load(Keychain.get(key));
        interval=payload.refreshMinutes;
        widget=render(payload.data,family,url,payload.generatedAt);
      }
    } catch (error) {
      widget=state(title,error.message==="Access denied"?"Check device data access":"Data unavailable",url);
    }
    widget.refreshAfterDate=new Date(Date.now()+interval*60000);
    if (config.runsInWidget) Script.setWidget(widget);
    else await widget.presentMedium();
    Script.complete();
  }
  return { theme, space, text, base, progress, refresh, header, hero, metric, state, width, time, sparkline, run };
})();
