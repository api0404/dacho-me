import { onActivated, onDeactivated, onMounted, onUnmounted } from "vue";
import { invalidateRecordReads } from "./api";

const refreshers = new Map<() => void | Promise<void>, () => boolean>();

export function usePageRefresh(
  load: () => void | Promise<void>,
  isActive: () => boolean = () => true,
) {
  const register = () => refreshers.set(load, isActive);
  const unregister = () => refreshers.delete(load);
  onMounted(register);
  onActivated(register);
  onDeactivated(unregister);
  onUnmounted(unregister);
}

export function refreshCurrentPage() {
  const active = [...refreshers].filter(([, isActive]) => isActive());
  if (!active.length) return null;
  invalidateRecordReads();
  return Promise.allSettled(
    active.map(([load]) => Promise.resolve().then(load)),
  );
}
