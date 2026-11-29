import { onMounted, onUnmounted, ref } from "vue";

export function useLocationHash() {
  const hash = ref(window.location.hash.slice(1));
  const update = () => { hash.value = window.location.hash.slice(1); };
  onMounted(() => window.addEventListener("hashchange", update));
  onUnmounted(() => window.removeEventListener("hashchange", update));
  return hash;
}
