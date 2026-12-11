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
      if (appUser.value && appUser.value.id !== session?.user?.id)
        clearNavigationState();
      appUser.value = session?.user || null;
      if (appUser.value) {
        try {
          appGrants.value = (
            await apiJson<{ modules: ModuleGrants }>("/account/access", {
              cache: "no-store",
            })
          ).modules;
        } catch {
          /* Keep the last known grants until the server can revalidate them. */
        }
      } else appGrants.value = undefined;
      accessReady.value = true;
    } finally {
      pending = undefined;
    }
  })();
  return pending;
}
