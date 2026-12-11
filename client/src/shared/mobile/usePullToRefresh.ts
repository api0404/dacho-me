import { onMounted, onUnmounted, ref, watch } from "vue";
import { refreshCurrentPage } from "../pageRefresh";

const releaseDistance = 48;
const damp = 0.5;
const scrollTop = () => window.scrollY <= 1;

function allowsPull(target: EventTarget | null) {
  if (!(target instanceof Element) || !target.closest("main")) return false;
  if (
    target.closest(
      "input, textarea, select, button, [contenteditable], [role=slider], [data-disable-pull-refresh]",
    )
  )
    return false;
  for (
    let node: Element | null = target;
    node && node !== document.body;
    node = node.parentElement
  ) {
    if (
      node.scrollHeight > node.clientHeight + 1 &&
      /^(auto|scroll)$/.test(getComputedStyle(node).overflowY)
    )
      return false;
  }
  return true;
}

export function usePullToRefresh(
  available: () => boolean,
  enabled: () => boolean,
) {
  const pull = ref(0);
  const refreshing = ref(false);
  let start: { x: number; y: number; id: number; href: string } | undefined;

  function reset() {
    start = undefined;
    pull.value = 0;
  }

  function begin(event: TouchEvent) {
    reset();
    if (
      !enabled() ||
      refreshing.value ||
      !scrollTop() ||
      event.touches.length !== 1 ||
      !allowsPull(event.target)
    )
      return;
    const touch = event.touches[0];
    start = {
      x: touch.clientX,
      y: touch.clientY,
      id: touch.identifier,
      href: location.href,
    };
  }

  function move(event: TouchEvent) {
    if (!start) return;
    if (
      !enabled() ||
      !scrollTop() ||
      start.href !== location.href ||
      event.touches.length !== 1
    ) {
      reset();
      return;
    }
    const touch = event.touches[0];
    const y = touch.clientY - start.y;
    const x = Math.abs(touch.clientX - start.x);
    if (!pull.value && Math.max(x, Math.abs(y)) < 6) return;
    if (
      touch.identifier !== start.id ||
      y <= 0 ||
      x >= y ||
      !event.cancelable
    ) {
      reset();
      return;
    }
    event.preventDefault();
    pull.value = Math.min(64, y * damp);
  }

  async function end() {
    const shouldRefresh =
      !!start &&
      start.href === location.href &&
      enabled() &&
      scrollTop() &&
      pull.value >= releaseDistance;
    reset();
    if (!shouldRefresh || refreshing.value) return;
    refreshing.value = true;
    const tasks = refreshCurrentPage();
    if (tasks) {
      try {
        await Promise.all([
          tasks,
          new Promise((resolve) => setTimeout(resolve, 300)),
        ]);
      } finally {
        refreshing.value = false;
      }
      return;
    }
    // Give the indicator a chance to paint before a document reload.
    const href = location.href;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (location.href === href && enabled()) location.reload();
    else refreshing.value = false;
  }

  function listen() {
    window.addEventListener("touchstart", begin, { passive: true });
    window.addEventListener("touchmove", move, { passive: false });
    window.addEventListener("touchend", end, { passive: true });
    window.addEventListener("touchcancel", reset, { passive: true });
  }
  function unlisten() {
    reset();
    window.removeEventListener("touchstart", begin);
    window.removeEventListener("touchmove", move);
    window.removeEventListener("touchend", end);
    window.removeEventListener("touchcancel", reset);
  }
  onMounted(() =>
    watch(
      available,
      (active) => {
        if (active) listen();
        else unlisten();
      },
      { immediate: true },
    ),
  );
  onUnmounted(unlisten);

  return { pull, refreshing };
}
