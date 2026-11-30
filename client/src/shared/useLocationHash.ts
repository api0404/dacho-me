import { computed } from "vue";
import { useLocationUrl } from "./useLocationUrl";
export function useLocationHash() {
  const { url } = useLocationUrl();
  return computed(() => url.value.hash.slice(1));
}
