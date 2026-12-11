import { pendingMutations } from "./pending";
import { clearNavigationState } from "./navigation";
import { isWorkspace } from "./page";
const sessionEndpoints = new Set([
  "/auth/get-session",
  "/auth/list-sessions",
  "/auth/revoke-session",
  "/auth/revoke-sessions",
  "/auth/revoke-other-sessions",
]);
let signOutRequest: Promise<void> | undefined;

export function signInUrl(reauthenticate = false) {
  if (!reauthenticate) return "/sign-in";
  if (
    location.pathname === "/more" &&
    /^#pair:[A-Za-z0-9_-]{43}$/.test(location.hash)
  )
    return "/sign-in" + location.hash;
  const next = location.pathname + location.search + location.hash;
  const query = new URLSearchParams({ reason: "session", next });
  return `/sign-in?${query}`;
}

export function signOutBrowser(reauthenticate = false): Promise<void> {
  signOutRequest ??= (async () => {
    pendingMutations.value++;
    const response = await fetch("/auth/sign-out", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!response.ok) throw new Error("Could not sign out. Please try again.");
    clearNavigationState();
    location.replace(signInUrl(reauthenticate));
  })()
    .finally(() => {
      pendingMutations.value--;
    })
    .catch(() => {
      signOutRequest = undefined;
      throw new Error("Could not sign out. Please try again.");
    });
  return signOutRequest;
}

export async function recoverBrowserSession(
  path: string,
  status: number,
  code?: string,
  message?: string,
): Promise<boolean> {
  if (!isWorkspace(location.pathname)) return false;
  const pathname = path.split("?")[0];
  const protectedRequest =
    pathname.startsWith("/api/") || sessionEndpoints.has(pathname);
  if (!protectedRequest) return false;
  const stale =
    status === 403 &&
    (code === "SESSION_NOT_FRESH" ||
      /^session is not (?:fresh|new)[.!]?$/i.test(message?.trim() || ""));
  if (status !== 401 && !stale) return false;
  await signOutBrowser(true);
  return true;
}
