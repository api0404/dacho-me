import { onMounted, onUnmounted, shallowRef } from "vue";

export function useLocationUrl() {
  const url = shallowRef(new URL(window.location.href));
  const update = () => {
    if (url.value.href !== window.location.href) url.value = new URL(window.location.href);
  };
  onMounted(() => {
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    update();
  });
  onUnmounted(() => {
    window.removeEventListener("hashchange", update);
    window.removeEventListener("popstate", update);
  });

  function follow(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.currentTarget as HTMLAnchorElement;
    event.preventDefault();
    if (link.href === window.location.href) return;
    window.history.pushState(null, "", link.href);
    window.scrollTo(0, 0);
    update();
  }

  return { url, follow };
}
