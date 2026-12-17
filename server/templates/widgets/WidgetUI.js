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
    if (typeof stack.addProgress === "function") {
      const indicator = stack.addProgress(fraction * 100, { style: "linear", progressColor: theme.accent, trackColor: theme.track, thickness: height });
      indicator.size = new Size(width, height);
      return indicator;
    }
    const ctx = new DrawContext();
    ctx.size = new Size(width, height);
    ctx.opaque = false;
    ctx.respectScreenScale = true;
    function capsule(length, color) {
      if (length <= 0) return;
      const radius = Math.min(height / 2, length / 2);
      const path = new Path();
      path.addRoundedRect(new Rect(0, 0, length, height), radius, radius);
      ctx.setFillColor(color);
      ctx.addPath(path);
      ctx.fillPath();
    }
    capsule(width, theme.track);
    capsule(width * fraction, theme.accent);
    const image = stack.addImage(ctx.getImage());
    image.imageSize = new Size(width, height);
    return image;
  }
  function refresh(stack, value, id = "refresh") {
    const control = stack.addStack();
    control.centerAlignContent();
    if (typeof control.setAction === "function") {
      control.backgroundColor = theme.control;
      control.cornerRadius = 10;
      control.setPadding(3, 7, 3, 7);
      const icon = control.addImage(SFSymbol.named("arrow.clockwise").image);
      icon.imageSize = new Size(10, 10);
      icon.tintColor = theme.muted;
      control.addSpacer(space.xs);
      control.setAction("Refresh widget data", { id });
    }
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
  return { theme, space, text, base, progress, refresh, header, hero, metric, state };
})();
