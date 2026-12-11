import { onActivated, onMounted, onUnmounted } from "vue";
import { usePageRefresh } from "./pageRefresh";
import { affectedDomains, RecordFreshness, type RecordDomain } from "./records";
interface Options {
  domains: readonly RecordDomain[];
  isActive: () => boolean;
  canRefresh?: () => boolean;
  load: () => void | Promise<void>;
  beforeRefresh?: () => void;
  maxAge?: number;
}
export function useRecordRefresh(options: Options) {
  const freshness = new RecordFreshness();
  let pending: Promise<void> | undefined;
  let disposed = false;
  async function refresh() {
    if (disposed || document.hidden || !options.isActive()) return;
    options.beforeRefresh?.();
    if (pending) return pending;
    if (
      options.canRefresh?.() === false ||
      !freshness.stale(options.maxAge ?? 30_000)
    )
      return;
    pending = Promise.resolve().then(options.load);
    try {
      await pending;
    } finally {
      pending = undefined;
    }
  }
  function changed(event: Event) {
    const path = (event as CustomEvent<{ path?: string }>).detail?.path;
    if (
      affectedDomains(path).some((domain) => options.domains.includes(domain))
    ) {
      freshness.invalidate();
      void refresh();
    }
  }
  function cleared() {
    freshness.invalidate();
    void refresh();
  }
  usePageRefresh(() => {
    freshness.invalidate();
    return refresh();
  }, options.isActive);
  let timer: ReturnType<typeof setInterval>;
  onActivated(() => {
    void refresh();
  });
  onMounted(() => {
    timer = setInterval(() => {
      void refresh();
    }, 35_000);
    window.addEventListener("dacho:data-changed", changed);
    window.addEventListener("dacho:clear-records", cleared);
    window.addEventListener("dacho:resume", cleared);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
  });
  onUnmounted(() => {
    disposed = true;
    clearInterval(timer);
    window.removeEventListener("dacho:data-changed", changed);
    window.removeEventListener("dacho:clear-records", cleared);
    window.removeEventListener("dacho:resume", cleared);
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", refresh);
  });
  return { freshness, refresh, invalidate: () => freshness.invalidate() };
}
