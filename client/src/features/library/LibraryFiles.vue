<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watch,
} from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import LibraryFileRow from "./LibraryFileRow.vue";
import { send, useLibrary } from "./library-store";
import { formatBytes } from "./presentation";

const { store, toast, change } = useLibrary();
const {
  filters,
  files,
  total,
  hasMore,
  loading,
  filesError,
  storage,
  selected,
  bundles,
} = store;
const filterFields = [
  {
    key: "type",
    initial: "all",
    label: "Type",
    options: [
      ["all", "All types"],
      ["image", "Images"],
      ["video", "Videos"],
      ["other", "Other files"],
    ],
  },
  {
    key: "visibility",
    initial: "all",
    label: "Visibility",
    options: [
      ["all", "All visibility settings"],
      ["public", "Public"],
      ["private", "Private"],
      ["protected", "Password protected"],
    ],
  },
  {
    key: "sort",
    initial: "newest",
    label: "Sort by",
    chip: "Sort",
    options: [
      ["newest", "Newest first"],
      ["oldest", "Oldest first"],
      ["name", "Filename"],
      ["largest", "Largest first"],
    ],
  },
] as const;
type FilterField = (typeof filterFields)[number];
const activeFilters = computed(() =>
  filterFields.flatMap((field) => {
    const value = filters[field.key];
    if (value === field.initial) return [];
    const option = field.options.find(([id]) => id === value);
    const label = "chip" in field ? field.chip : field.label;
    return [{ field, text: label + ": " + option?.[1] }];
  }),
);
const narrowed = computed(
  () =>
    !!filters.search.trim() ||
    filters.type !== "all" ||
    filters.visibility !== "all",
);
const filterSummary = useTemplateRef("filterSummary");
function clearFilter(field: FilterField) {
  filters[field.key] = field.initial;
  void store.loadFiles();
  filterSummary.value?.focus();
}
let searchTimer: ReturnType<typeof setTimeout> | undefined;
function search() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void store.loadFiles(), 250);
}

// At most one menu is open: the filters or the actions of one file.
const openMenu = ref<string>();
const filterMenu = "filters";
function closeOutside(event: PointerEvent) {
  const target = event.target;
  if (!(target instanceof Element && target.closest("details[open]")))
    openMenu.value = undefined;
}
function closeFilters() {
  if (openMenu.value !== filterMenu) return;
  openMenu.value = undefined;
  filterSummary.value?.focus();
}
const toggleMenu = (id: string, open: boolean) =>
  (openMenu.value = open ? id : undefined);

const selecting = ref(false);
function toggleSelecting() {
  selecting.value = !selecting.value;
  if (!selecting.value) selected.value.clear();
}
function select(id: string, checked: boolean) {
  if (checked) selected.value.add(id);
  else selected.value.delete(id);
}
const bulkExpiry = ref("permanent"),
  bulkCollection = ref("");
watch(
  bundles,
  (list = []) => {
    if (!list.some((bundle) => bundle.id === bulkCollection.value))
      bulkCollection.value = list[0]?.id ?? "";
  },
  { immediate: true },
);
const setExpiry = () =>
  change(async () => {
    await send("/files", "PATCH", {
      ids: [...selected.value],
      expiry: bulkExpiry.value,
    });
    toast("Expiry updated");
    await store.loadFiles();
  });
async function addToCollection() {
  const bundle = bundles.value?.find(
    (item) => item.id === bulkCollection.value,
  );
  if (!bundle) return;
  const chosen = (files.value ?? []).filter((file) =>
    selected.value.has(file.id),
  );
  if (
    bundle.visibility === "public" &&
    chosen.some((file) => file.visibility !== "public") &&
    !confirm(
      "This makes non-public files accessible through the public collection. Continue?",
    )
  )
    return;
  const added = await change(async () => {
    for (const file of chosen)
      await send(`/bundles/${bundle.id}/files`, "POST", {
        fileId: file.id,
        confirmExposure: true,
      });
  });
  if (added) toast("Added to collection");
  await store.loadBundles();
}
async function removeSelected() {
  const ids = [...selected.value];
  if (
    !confirm(
      `Delete ${ids.length} selected file${ids.length === 1 ? "" : "s"}? This cannot be undone.`,
    )
  )
    return;
  const removed = await change(async () => {
    for (const id of ids) await send(`/files/${id}`, "DELETE");
  });
  if (removed) toast("Files deleted");
  await store.reload();
}
const nearlyFull = computed(() => {
  const value = storage.value;
  return (
    !!value &&
    (value.free < value.minimumFree ||
      (value.quota > 0 && value.used / value.quota >= 0.9))
  );
});
onMounted(() => {
  document.addEventListener("pointerdown", closeOutside);
  void store.reload();
});
onUnmounted(() => {
  document.removeEventListener("pointerdown", closeOutside);
  clearTimeout(searchTimer);
});
</script>

<template>
  <section id="library" class="section">
    <h2 class="files-visually-hidden" tabindex="-1">Library</h2>
    <p
      id="storage-warning"
      class="storage-warning"
      role="status"
      :hidden="!nearlyFull"
    >
      Storage is nearly full. New uploads may fail.
    </p>
    <div class="file-search-row page-toolbar">
      <input
        id="library-search"
        v-model="filters.search"
        type="search"
        placeholder="Search filenames"
        aria-label="Search filenames"
        @input="search"
      />
      <details
        id="library-filters"
        :open="openMenu === filterMenu"
        @keydown.esc="closeFilters"
      >
        <summary
          ref="filterSummary"
          class="filter-toggle"
          @click.prevent="toggleMenu(filterMenu, openMenu !== filterMenu)"
        >
          Filters
        </summary>
        <div class="filter-panel">
          <label v-for="field in filterFields" :key="field.key" class="field"
            ><span>{{ field.label }}</span>
            <select
              :id="'library-' + field.key"
              v-model="filters[field.key]"
              @change="store.loadFiles()"
            >
              <option
                v-for="[value, label] in field.options"
                :key="value"
                :value="value"
              >
                {{ label }}
              </option>
            </select>
          </label>
        </div>
      </details>
    </div>
    <div id="active-filters" class="active-filters">
      <button
        v-for="{ field, text } in activeFilters"
        :key="field.key"
        type="button"
        :aria-label="'Clear ' + text"
        @click="clearFilter(field)"
      >
        {{ text }}<AppIcon name="close" :size="14" />
      </button>
    </div>
    <div class="listing-tools">
      <span id="library-count" class="status" aria-live="polite">{{
        total && files ? `${files.length} of ${total}` : ""
      }}</span>
      <button
        id="toggle-selection"
        class="link-button"
        type="button"
        :aria-pressed="selecting"
        :hidden="!files?.length"
        @click="toggleSelecting"
      >
        Select
      </button>
    </div>
    <div v-if="selected.size" id="bulk-bar" class="bulk-bar">
      <span id="bulk-count" class="bulk-count"
        >{{ selected.size }} selected</span
      ><label class="field"
        ><span>Expiry</span
        ><select id="bulk-expiry" v-model="bulkExpiry">
          <option value="permanent">Never</option>
          <option value="1h">1 hour</option>
          <option value="1d">1 day</option>
          <option value="2d">48 hours</option>
          <option value="7d">7 days</option>
          <option value="30d">30 days</option>
        </select></label
      ><label class="field"
        ><span>Collection</span
        ><select id="bulk-collection" v-model="bulkCollection">
          <option v-if="!bundles?.length" value="">No collections</option>
          <option v-for="bundle in bundles" :key="bundle.id" :value="bundle.id">
            {{ bundle.name }}
          </option>
        </select></label
      ><button id="bulk-set-expiry" @click="setExpiry">Set expiry</button
      ><button
        id="bulk-add-collection"
        :disabled="!bundles?.length"
        @click="addToCollection"
      >
        Add to collection</button
      ><button id="bulk-delete" class="danger" @click="removeSelected">
        Delete</button
      ><button id="bulk-clear" class="link-button" @click="selected.clear()">
        Clear selection
      </button>
    </div>
    <div id="file-list" class="files-index dashboard-panel dashboard-popovers">
      <div v-if="filesError" class="empty files-error" role="alert">
        <span>{{ filesError }}</span>
        <button type="button" @click="store.reload()">Retry</button>
      </div>
      <LoadingSkeleton
        v-else-if="!files"
        class="library-list-skeleton"
        layout="cards"
        label="Loading files…"
      />
      <p v-else-if="!files.length" class="empty">
        {{ narrowed ? "No matching files." : "No uploads yet." }}
      </p>
      <template v-else>
        <LibraryFileRow
          v-for="file in files"
          :key="file.id"
          :file="file"
          :selecting="selecting"
          :selected="selected.has(file.id)"
          :menu-open="openMenu === file.id"
          @update:selected="select(file.id, $event)"
          @update:menu-open="toggleMenu(file.id, $event)"
        />
      </template>
    </div>
    <div class="load-more">
      <button
        v-if="hasMore"
        id="load-more"
        class="link-button"
        :disabled="loading"
        @click="store.loadFiles(false)"
      >
        Show more
      </button>
    </div>
    <footer class="files-footer">
      <p id="storage-text">
        {{
          storage
            ? `${formatBytes(storage.used)} used of ${formatBytes(storage.quota)} · ${formatBytes(storage.free)} free on server`
            : filesError
              ? "Storage use could not be loaded."
              : "Checking storage…"
        }}
      </p>
      <button id="refresh" class="link-button" @click="store.reload()">
        Refresh
      </button>
    </footer>
  </section>
</template>
