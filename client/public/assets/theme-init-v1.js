try {
  if (localStorage.getItem("dacho-theme") === "light") {
    document.documentElement.dataset.theme = "light";
  }
} catch {
  // The default theme also works when storage is unavailable.
}
