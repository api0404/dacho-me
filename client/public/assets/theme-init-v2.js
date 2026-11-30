try {
  var appearance = localStorage.getItem("dacho-theme");
  document.documentElement.dataset.theme = appearance === "light" || (appearance === "system" && matchMedia("(prefers-color-scheme: light)").matches) ? "light" : "dark";
} catch {}
