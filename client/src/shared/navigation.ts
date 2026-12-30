import { shallowRef, shallowReactive, nextTick, watch } from "vue";
import { canonicalSettings } from "./settings";
import { mobile } from "./mobile/runtime";
import { isWorkspace, sectionFor } from "./page";
export { isWorkspace, sectionFor } from "./page";

export const locationUrl = shallowRef(new URL(location.href));
const parents = new Map<string, string>();
const positions = new Map<string, number>();
const tabPaths = shallowReactive(new Map<string, string>());
let current = location.href;
let restoreVersion = 0;
let persistenceKey: string | undefined;
let lastScroll = 0;
let persistScroll: ReturnType<typeof setTimeout> | undefined;
let restoredOwner: string | undefined;
let stopRestore: (() => void) | undefined;
const relative = (url: URL) => url.pathname + url.search + url.hash;
// Match the existing two-column settings layout; keep the overview on mobile.
const desktopSettingsQuery = window.matchMedia("(min-width: 1000px)");
function canonicalNavigation(url: URL) {
  const target = canonicalSettings(url);
  if (
    desktopSettingsQuery.matches &&
    !mobile.value &&
    target.pathname.replace(/\/$/, "") === "/more" &&
    target.searchParams.get("settings") === "all"
  ) {
    target.searchParams.set("settings", "account");
  }
  return target;
}
function storedRoute(url: URL) {
  const safe = canonicalSettings(new URL(url.href));
  // A saved workspace route is not an intentional link to a historical day.
  if (["/nutrition", "/training"].includes(safe.pathname.replace(/\/$/, "")))
    safe.searchParams.delete("date");
  for (const key of [...safe.searchParams.keys()])
    if (
      ![
        "view",
        "mode",
        "session",
        "exercise",
        "day",
        "date",
        "access",
        "settings",
        "advanced",
        "goal",
        "configure",
      ].includes(key)
    )
      safe.searchParams.delete(key);
  // Pairing is a short-lived secret-bearing URL, never a saved workspace route.
  if (safe.hash.startsWith("#pair:")) safe.hash = "#settings";
  if (!/^#[A-Za-z0-9%:_-]{0,160}$/.test(safe.hash)) safe.hash = "";
  return relative(safe);
}
const savedScroll = (href: string) => positions.get(href) ?? 0;

function remember() {
  positions.set(current, window.scrollY);
  const url = new URL(current);
  if (isWorkspace(url.pathname)) {
    tabPaths.set(sectionFor(url.pathname), relative(url));
    if (persistenceKey)
      try {
        localStorage.setItem(persistenceKey, storedRoute(url));
        localStorage.setItem(
          persistenceKey + ":tabs",
          JSON.stringify(
            [...tabPaths].map(([section, path]) => ({
              section,
              path: storedRoute(new URL(path, location.origin)),
              scroll: savedScroll(new URL(path, location.origin).href),
            })),
          ),
        );
      } catch {}
  }
}
function publish(scroll: number) {
  current = location.href;
  locationUrl.value = new URL(current);
  if (isWorkspace(locationUrl.value.pathname)) {
    tabPaths.set(
      sectionFor(locationUrl.value.pathname),
      relative(locationUrl.value),
    );
    positions.set(current, scroll);
    if (persistenceKey)
      try {
        localStorage.setItem(persistenceKey, storedRoute(locationUrl.value));
      } catch {}
  }
  stopRestore?.();
  const version = ++restoreVersion;
  void nextTick(() =>
    requestAnimationFrame(() => {
      if (version !== restoreVersion) return;
      window.scrollTo({ top: scroll, behavior: "instant" });
      if (
        mobile.value &&
        scroll > 0 &&
        document.documentElement.scrollHeight - innerHeight < scroll
      ) {
        const finish = () => {
          observer.disconnect();
          clearTimeout(timeout);
          document.removeEventListener("pointerdown", finish);
          document.removeEventListener("touchstart", finish);
          window.removeEventListener("wheel", finish);
          stopRestore = undefined;
        };
        const observer = new ResizeObserver(() => {
          if (version !== restoreVersion) {
            finish();
            return;
          }
          window.scrollTo({ top: scroll, behavior: "instant" });
          if (document.documentElement.scrollHeight - innerHeight >= scroll)
            finish();
        });
        const timeout = setTimeout(finish, 15_000);
        stopRestore = finish;
        observer.observe(document.body);
        document.addEventListener("pointerdown", finish, { passive: true });
        document.addEventListener("touchstart", finish, { passive: true });
        window.addEventListener("wheel", finish, { passive: true });
      }
      if (
        mobile.value &&
        document.documentElement.dataset.navigation !== "tab" &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        const offset =
          document.documentElement.dataset.navigation === "back" ? -6 : 6;
        document.querySelector("main")?.animate(
          [
            { opacity: 0.85, transform: `translateX(${offset}px)` },
            { opacity: 1, transform: "none" },
          ],
          { duration: 140, easing: "ease-out" },
        );
      }
    }),
  );
}
export function rememberUser(userId: string) {
  persistenceKey = "dacho-last-route:" + userId;
  if (restoredOwner !== userId) {
    restoredOwner = userId;
    try {
      const tabs: unknown = JSON.parse(
        localStorage.getItem(persistenceKey + ":tabs") || "[]",
      );
      if (Array.isArray(tabs))
        for (const item of tabs.slice(0, 5)) {
          const url = new URL(item.path, location.origin);
          if (
            url.origin !== location.origin ||
            !isWorkspace(url.pathname) ||
            sectionFor(url.pathname) !== item.section
          )
            continue;
          const canonical = canonicalSettings(url);
          tabPaths.set(sectionFor(canonical.pathname), storedRoute(canonical));
          if (
            typeof item.scroll === "number" &&
            Number.isFinite(item.scroll) &&
            item.scroll >= 0
          )
            positions.set(url.href, Math.min(item.scroll, 100000));
        }
    } catch {}
  }
  if (locationUrl.value.searchParams.get("launch") !== "app") {
    remember();
    return;
  }
  let target = "/home";
  if (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone
  ) {
    try {
      const saved = new URL(
        localStorage.getItem(persistenceKey) || "/home",
        location.origin,
      );
      if (saved.origin === location.origin && isWorkspace(saved.pathname))
        target = relative(saved);
    } catch {}
  }
  navigate(target, { replace: true, restore: true });
}
export function tabHref(root: string) {
  const path = tabPaths.get(sectionFor(root)) || root;
  if (!["nutrition", "boostcamp"].includes(sectionFor(root))) return path;
  const target = new URL(path, location.origin);
  target.searchParams.delete("date");
  return relative(target);
}
export function navigate(
  href: string,
  options: {
    replace?: boolean;
    restore?: boolean;
    /** Stay at this position, for a link that changes only part of the page. */
    keepScroll?: boolean;
    direction?: string;
  } = {},
) {
  const target = canonicalNavigation(new URL(href, location.href));
  if (target.origin !== location.origin) {
    location.assign(target.href);
    return;
  }
  remember();
  if (target.href === location.href) {
    // Lets a page return to the day in its address after someone moved on from it.
    locationUrl.value = new URL(location.href);
    window.scrollTo({
      top: 0,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    return;
  }
  const previous = relative(new URL(location.href));
  if (!options.direction || options.direction === "forward")
    parents.set(relative(target), previous);
  const state = { dacho: true, from: previous };
  history[
    options.replace || history.state?.dachoSheet || history.state?.dachoDialog
      ? "replaceState"
      : "pushState"
  ](state, "", target.href);
  document.documentElement.dataset.navigation = options.direction || "forward";
  publish(
    options.keepScroll
      ? window.scrollY
      : options.restore
        ? savedScroll(target.href)
        : 0,
  );
  window.dispatchEvent(new PopStateEvent("popstate", { state }));
}
export function switchTab(root: string) {
  const active = sectionFor(location.pathname) === sectionFor(root);
  navigate(active ? root : tabHref(root), {
    restore: !active,
    direction: "tab",
  });
}
export function contextualBack(root: string) {
  const parent = parents.get(relative(new URL(location.href)));
  if (parent) {
    if (
      history.state?.from === parent &&
      document.documentElement.dataset.navigation !== "tab"
    )
      history.back();
    else navigate(parent, { replace: true, restore: true, direction: "back" });
  } else navigate(root, { replace: true, restore: true, direction: "back" });
}
export function clearNavigationState() {
  parents.clear();
  positions.clear();
  tabPaths.clear();
  restoredOwner = undefined;
  window.dispatchEvent(new Event("dacho:clear-records"));
  try {
    if (persistenceKey) {
      localStorage.removeItem(persistenceKey);
      localStorage.removeItem(persistenceKey + ":tabs");
    }
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith("dacho-view:")) sessionStorage.removeItem(key);
  } catch {}
}
function normalizeLocation() {
  const canonical = canonicalNavigation(new URL(location.href));
  if (canonical.href !== location.href)
    history.replaceState(history.state, "", canonical.href);
}
function normalizeSettingsViewport() {
  const canonical = canonicalNavigation(new URL(location.href));
  if (canonical.href === location.href) return;
  remember();
  history.replaceState(history.state, "", canonical.href);
  publish(0);
}
export function installNavigation() {
  const canonical = canonicalNavigation(new URL(location.href));
  if (canonical.href !== location.href) {
    history.replaceState(history.state, "", canonical.href);
    current = canonical.href;
    locationUrl.value = canonical;
  }
  desktopSettingsQuery.addEventListener("change", normalizeSettingsViewport);
  watch(mobile, normalizeSettingsViewport);
  history.scrollRestoration = "manual";
  window.addEventListener(
    "scroll",
    () => {
      if (lastScroll) return;
      lastScroll = requestAnimationFrame(() => {
        lastScroll = 0;
        positions.set(current, scrollY);
        clearTimeout(persistScroll);
        persistScroll = setTimeout(remember, 250);
      });
    },
    { passive: true },
  );
  window.addEventListener("pagehide", remember);
  window.addEventListener("popstate", () => {
    normalizeLocation();
    if (current === location.href) return;
    remember();
    document.documentElement.dataset.navigation = "back";
    publish(savedScroll(location.href));
  });
  window.addEventListener("hashchange", () => {
    normalizeLocation();
    if (current !== location.href) {
      remember();
      publish(0);
    }
  });
  document.addEventListener(
    "click",
    (event) => {
      if (
        event.defaultPrevented ||
        event.button ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>("a[href]")
          : null;
      // Embedded widgets may use anchors as controls. Their own click handlers
      // must run before any application navigation (e.g. Leaflet zoom links).
      if (
        !link ||
        link.closest('[data-app-navigation="ignore"]') ||
        link.hasAttribute("data-app-tab") ||
        link.target ||
        link.hasAttribute("download") ||
        link.relList.contains("external")
      )
        return;
      const target = new URL(link.href);
      if (target.origin !== location.origin || !isWorkspace(target.pathname))
        return;
      event.preventDefault();
      navigate(target.href);
    },
    true,
  );
}
