(function () {
  var root = document.documentElement;
  var mode = null, preferences = {};
  try { mode = localStorage.getItem("dacho-theme"); } catch {}
  try { preferences = JSON.parse(localStorage.getItem("dacho-appearance")) || {}; } catch {}
  function choose(value, options, fallback) {
    return options.indexOf(value) !== -1 ? value : fallback;
  }
  var light = mode === "light" || (mode === "system" && matchMedia("(prefers-color-scheme: light)").matches);
  root.dataset.theme = light ? "light" : "dark";
  root.dataset.accent = choose(preferences.accent, ["default", "blue", "red", "green", "amber", "mono"], "default");
  root.dataset.density = choose(preferences.density, ["compact", "comfortable", "spacious"], "comfortable");
  root.dataset.surface = choose(preferences.surface, ["default", "contrast"], "default");
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", light ? "#ffffff" : root.dataset.surface === "contrast" ? "#000000" : "#0f1011");
})();
