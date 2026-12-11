import { onMounted, onUnmounted, onActivated, shallowRef } from "vue";
import { pageForPath } from "./page";
import { navigate } from "./navigation";

export function useLocationUrl() {
  const url = shallowRef(new URL(window.location.href));
  const ownPage = pageForPath(url.value.pathname);
  const update = () => {
    if (pageForPath(location.pathname) !== ownPage) return;
    if (url.value.href !== location.href) url.value = new URL(location.href);
  };
  onMounted(() => {
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    update();
  });
  onActivated(update);
  onUnmounted(() => {
    window.removeEventListener("hashchange", update);
    window.removeEventListener("popstate", update);
  });
  function follow(event: MouseEvent) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    navigate((event.currentTarget as HTMLAnchorElement).href);
    update();
  }
  return { url, follow };
}
