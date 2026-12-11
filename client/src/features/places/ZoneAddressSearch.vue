<script setup lang="ts">
import { onDeactivated, onUnmounted, ref, useId, watch } from "vue";
import { apiJson } from "../../shared/api";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import type { Coordinate } from "./model";

type Place = Coordinate & { name: string; address: string };
const emit = defineEmits<{ select: [place: Place] }>();
const query = ref("");
const items = ref<Place[]>([]);
const status = ref<"idle" | "loading" | "empty" | "error">("idle");
const active = ref(-1);
const listId = useId();
let timer: ReturnType<typeof setTimeout>;
let request: AbortController | undefined;
function cancel() {
  clearTimeout(timer);
  request?.abort();
  items.value = [];
  active.value = -1;
  status.value = "idle";
}
watch(
  query,
  (value) => {
    cancel();
    const term = value.trim();
    if (term.length < 3) return;
    timer = setTimeout(async () => {
      const current = (request = new AbortController());
      status.value = "loading";
      try {
        const result = await apiJson<{ items: Place[] }>("/places/geocode", {
          method: "POST",
          cache: "no-store",
          signal: current.signal,
          body: JSON.stringify({ query: term }),
        });
        if (current.signal.aborted) return;
        items.value = result.items;
        status.value = result.items.length ? "idle" : "empty";
      } catch {
        if (!current.signal.aborted) status.value = "error";
      }
    }, 350);
  },
  { flush: "sync" },
);
function choose(place: Place) {
  query.value = "";
  emit("select", place);
}
function key(event: KeyboardEvent) {
  if (event.key === "Escape") {
    cancel();
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    if (items.value[active.value]) choose(items.value[active.value]);
    return;
  }
  if (
    !items.value.length ||
    (event.key !== "ArrowDown" && event.key !== "ArrowUp")
  )
    return;
  event.preventDefault();
  const next =
    active.value < 0 && event.key === "ArrowUp"
      ? items.value.length - 1
      : (active.value +
          (event.key === "ArrowDown" ? 1 : -1) +
          items.value.length) %
        items.value.length;
  active.value = next;
}
onDeactivated(cancel);
onUnmounted(cancel);
</script>

<template>
  <div class="zone-search">
    <label :for="listId + '-input'">Location</label>
    <input
      :id="listId + '-input'"
      v-model="query"
      type="search"
      role="combobox"
      autocomplete="off"
      maxlength="140"
      placeholder="Search address or place"
      aria-autocomplete="list"
      :aria-expanded="items.length > 0"
      :aria-controls="items.length ? listId : undefined"
      :aria-describedby="listId + '-privacy'"
      :aria-activedescendant="active >= 0 ? listId + '-' + active : undefined"
      @keydown="key"
    />
    <ul
      v-if="items.length"
      :id="listId"
      class="zone-search-results"
      role="listbox"
      aria-label="Location suggestions"
    >
      <li
        v-for="(place, index) in items"
        :id="listId + '-' + index"
        :key="index"
        role="option"
        :aria-selected="active === index"
        @pointerdown.prevent
        @click="choose(place)"
      >
        <AppIcon name="pin" :size="18" />
        <span
          ><strong>{{ place.name }}</strong
          ><small>{{ place.address }}</small></span
        >
      </li>
    </ul>
    <small v-if="status === 'loading'" role="status">Searching…</small>
    <small v-if="status === 'empty'" role="status"
      >No matches. Try a street, town, or postal code.</small
    >
    <small v-if="status === 'error'" role="status"
      >Address search is unavailable. You can still select a location on the
      map.</small
    >
    <small :id="listId + '-privacy'"
      >Text you type here is sent to the address search provider. Results use
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
        >OpenStreetMap data</a
      >.</small
    >
  </div>
</template>

<style scoped>
.zone-search {
  display: grid;
  width: 100%;
  gap: 5px;
  min-width: 0;
}
.zone-search-results {
  margin: 0;
  padding: 0;
  list-style: none;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 9px;
  overflow: hidden;
}
.zone-search-results li {
  display: flex;
  align-items: center;
  padding: 9px 10px;
  cursor: pointer;
  min-height: 44px;
  gap: 9px;
}
.zone-search-results li + li {
  border-top: 1px solid var(--line);
}
.zone-search-results li:is([aria-selected="true"], :hover) {
  background: var(--panel-hover);
}
.zone-search-results svg {
  flex: 0 0 auto;
  color: var(--muted);
}
.zone-search-results small {
  display: block;
}
</style>
