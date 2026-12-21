import { setCalendarTimezone } from "../calendar";
import { ref } from "vue";
import { browserSession } from "../browserSession";
import { clearNavigationState } from "../navigation";
import { apiJson } from "../api";
import type { ModuleGrants, User } from "../types";
export const appUser = ref<User | null>(null);
export const appGrants = ref<ModuleGrants>();
export const accessReady = ref(false);
let pending: Promise<void> | undefined;
export function loadAccess(refresh = false) {
  if (!refresh && accessReady.value) return Promise.resolve();
  pending ??= (async () => {
    try {
      const session = await browserSession(refresh);
      if (appUser.value && appUser.value.id !== session?.user?.id) {
        clearNavigationState();
        setCalendarTimezone();
      }
      appUser.value = session?.user || null;
      if (appUser.value) {
        try {
          const access = await apiJson<{
            modules: ModuleGrants;
            timezone?: string;
          }>("/account/access", { cache: "no-store" });
          appGrants.value = access.modules;
          setCalendarTimezone(access.timezone);
        } catch {
          /* Keep the last known grants until the server can revalidate them. */
        }
      } else {
        appGrants.value = undefined;
        setCalendarTimezone();
      }
      accessReady.value = true;
    } finally {
      pending = undefined;
    }
  })();
  return pending;
}
