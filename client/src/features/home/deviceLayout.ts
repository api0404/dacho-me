import { onActivated, onScopeDispose, ref, watch } from "vue";
import { apiJson, ApiError } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import { useAccountPreference } from "../../shared/mobile/preferences";
import { defaultHomeLayout, restoreHomeLayout, type HomeCard } from "./layout";
export type WorkspaceDevice = { id: string; label: string; kind: "desktop" | "mobile"; revision: string; layout: HomeCard[]; updatedAt: string };
export function currentWorkspaceDeviceId(user: string): string | null {
  try {
    const key = "dacho-workspace-device:" + encodeURIComponent(user);
    const prior = localStorage.getItem(key);
    if (prior && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(prior)) return prior;
    const id = crypto.randomUUID();
    localStorage.setItem(key, id);
    return id;
  } catch { return null; }
}
const initialKind = () => matchMedia("(pointer: coarse)").matches || innerWidth < 760 ? "mobile" as const : "desktop" as const;
export function useDeviceHomeLayout() {
  const layout = useAccountPreference("home-layout", defaultHomeLayout, restoreHomeLayout);
  const device = ref<WorkspaceDevice | null>(null);
  const message = ref("");
  let owner: string | undefined, id: string | null = null, generation = 0, dirty = false, applying = false, writing = false, loading = false, stopped = false, conflict = false;
  const path = () => "/account/workspace-devices/" + id;
  const same = (token: number) => !stopped && token === generation;
  const apply = (value: WorkspaceDevice) => {
    device.value = value;
    applying = true;
    try { layout.value = restoreHomeLayout(value.layout); } finally { applying = false; }
  };
  async function save() {
    if (!id || !device.value || writing || conflict || !dirty || stopped) return;
    const token = generation, revision = device.value.revision;
    writing = true;
    dirty = false;
    try {
      const result = await apiJson<{device: WorkspaceDevice}>(path(), {method:"PUT", body:JSON.stringify({expectedRevision:revision,layout:layout.value})});
      if (!same(token)) return;
      if (!result.device?.revision) throw new Error("Missing device profile");
      device.value = result.device;
      message.value = "";
    } catch (error) {
      if (!same(token)) return;
      dirty = true;
      conflict = error instanceof ApiError && error.status === 409;
      message.value = conflict ? "Dashboard changed elsewhere. Reload the server layout before editing further." : "Dashboard saved locally; server sync unavailable.";
    } finally {
      if (same(token)) {
        writing = false;
        if (dirty && !message.value) void save();
      }
    }
  }
  async function refresh(force = false) {
    if (!id || stopped || loading || writing || (!force && dirty && device.value)) return;
    const token = generation;
    loading = true;
    try {
      const result = await apiJson<{device: WorkspaceDevice | null}>(path(), {cache:"no-store"});
      if (!same(token) || !("device" in result)) return;
      if (result.device) {
        if (dirty && !force) {
          device.value = result.device;
          conflict = true;
          message.value = "Dashboard changed elsewhere. Reload the server layout before editing further.";
          return;
        }
        apply(result.device);
        dirty = false;
      } else {
        const kind = initialKind();
        const snapshot = JSON.stringify(layout.value);
        const created = await apiJson<{device: WorkspaceDevice}>(path(), {method:"PUT",body:JSON.stringify({expectedRevision:null,label:kind === "mobile" ? "Mobile" : "Desktop",kind,layout:layout.value})});
        if (!same(token) || !created.device?.revision) return;
        device.value = created.device;
        dirty = snapshot !== JSON.stringify(layout.value);
      }
      conflict = false;
      message.value = "";
    } catch {
      if (same(token)) message.value = "Dashboard available locally; server sync unavailable.";
    } finally {
      if (same(token)) {
        loading = false;
        if (dirty && !conflict && device.value) void save();
      }
    }
  }
  watch(() => appUser.value?.id, user => {
    owner = user; generation++; id = user ? currentWorkspaceDeviceId(user) : null;
    device.value = null; dirty = false; writing = false; loading = false; conflict = false; message.value = "";
    if (id) void refresh();
  }, {immediate:true,flush:"sync"});
  watch(layout, () => {
    if (applying || !owner || owner !== appUser.value?.id || !id) return;
    dirty = true;
    void save();
  }, {flush:"sync"});
  const resume = () => { if (dirty && device.value && !conflict) void save(); else void refresh(); };
  window.addEventListener("focus",resume);
  window.addEventListener("dacho:resume",resume);
  onActivated(resume);
  onScopeDispose(() => { stopped = true; window.removeEventListener("focus",resume); window.removeEventListener("dacho:resume",resume); });
  return { layout, device, message, reload: () => refresh(true) };
}
