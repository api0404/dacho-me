export const settingsUrl = (area: "nutrition" | "body" | "activity") =>
  "/more?settings=" + area;
// Keep old bookmarks and saved routes, including deep links into sync settings.
export function canonicalSettings(url: URL) {
  if (
    url.pathname.replace(/\/$/, "") === "/goals" &&
    url.searchParams.has("configure")
  )
    return new URL("/goals", url.origin);
  if (url.pathname.replace(/\/$/, "") === "/files" && url.hash === "#api-keys")
    return new URL("/more?settings=integrations", url.origin);
  if (url.pathname.replace(/\/$/, "") === "/account") {
    const panel =
      (
        {
          "#profile": "profile",
          "#security": "security",
          "#account-security": "security",
          "#data": "data",
          "#delete-account": "data",
          "#boostcamp": "boostcamp",
          "#training-sync": "boostcamp",
          "#integrations": "integrations",
          "#connections": "all",
        } as Record<string, string>
      )[url.hash] || "profile";
    return new URL("/more?settings=" + panel, url.origin);
  }
  const area =
    url.pathname.startsWith("/training") &&
    (url.pathname.replace(/\/$/, "") === "/training/settings" ||
      url.hash === "#settings" ||
      url.searchParams.get("view") === "settings" ||
      [
        "#sync-heading",
        "#training-notion",
        "#boostcamp",
        "#training-sync",
        "#activity-settings",
      ].includes(url.hash))
      ? "activity"
      : url.pathname.replace(/\/$/, "") === "/nutrition" &&
          (url.hash === "#settings" ||
            url.searchParams.get("view") === "settings")
        ? "nutrition"
        : url.pathname.replace(/\/$/, "") === "/weight" &&
            (url.hash === "#settings" ||
              url.searchParams.get("view") === "settings")
          ? "body"
          : undefined;
  if (!area) return url;
  const next = new URL(settingsUrl(area), url.origin);
  if (url.hash === "#activity-settings")
    next.searchParams.set("settings", "apple-health");
  else if (["#boostcamp", "#training-sync", "#sync-heading"].includes(url.hash))
    next.searchParams.set("settings", "boostcamp");
  else if (url.hash && !["#settings", "#training-notion"].includes(url.hash))
    next.hash = url.hash;
  return next;
}
