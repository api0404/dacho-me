<script setup lang="ts">
import { formatDateTime } from "../../shared/format";
import { computed, ref, watch } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import type { CollectionRecord } from "../../shared/types";
import { send, useLibrary } from "./library-store";
import { collectionExpiry } from "./presentation";

const props = defineProps<{ bundle: CollectionRecord }>();
const { store, copy, showQr, change } = useLibrary();
const path = computed(() => `/bundles/${props.bundle.id}`);
const choices = computed(() => {
  const members = new Set(props.bundle.files.map((file) => file.id));
  return (store.files.value ?? []).filter((file) => !members.has(file.id));
});
const addition = ref("");
watch(
  choices,
  (list) => {
    if (!list.some((file) => file.id === addition.value))
      addition.value = list[0]?.id ?? "";
  },
  { immediate: true },
);
const update = (body: object) =>
  change(async () => {
    await send(path.value, "PATCH", body);
    await store.loadBundles();
  });
async function rename() {
  const name = prompt("Collection name", props.bundle.name);
  if (name?.trim()) await update({ name });
}
async function remove() {
  if (!confirm("Delete this collection? Its media files will be kept.")) return;
  await change(async () => {
    await send(path.value, "DELETE");
    await store.loadBundles();
  });
}
const removeFile = (id: string) =>
  change(async () => {
    await send(`${path.value}/files/${id}`, "DELETE");
    await store.loadBundles();
  });
const ordering = ref(false);
const move = (index: number, by: number) => {
  const fileIds = props.bundle.files.map((file) => file.id);
  fileIds.splice(index + by, 0, ...fileIds.splice(index, 1));
  return update({ fileIds });
};
async function addFile() {
  const file = choices.value.find((item) => item.id === addition.value);
  if (!file) return;
  if (
    props.bundle.visibility === "public" &&
    file.visibility !== "public" &&
    !confirm(
      "This makes a non-public file accessible through a public collection. Continue?",
    )
  )
    return;
  await change(async () => {
    await send(`${path.value}/files`, "POST", {
      fileId: file.id,
      confirmExposure: true,
    });
    await store.loadBundles();
  });
}
async function changeVisibility(select: HTMLSelectElement) {
  const visibility = select.value;
  const password =
    visibility === "protected"
      ? prompt("Viewer password (at least 10 characters)")
      : undefined;
  const confirmed =
    visibility === "public"
      ? confirm(
          "Making this collection public may expose its non-public files. Continue?",
        )
      : visibility !== "protected" || !!password;
  if (
    !confirmed ||
    !(await update({
      visibility,
      ...(visibility === "public" && { confirmExposure: true }),
      ...(password && { password }),
    }))
  )
    select.value = props.bundle.visibility;
}
async function changeExpiry(select: HTMLSelectElement) {
  if (!(await update({ expiry: select.value })))
    select.value = collectionExpiry(props.bundle);
}
</script>

<template>
  <article class="bundle">
    <div class="bundle-head">
      <div>
        <a
          class="bundle-title"
          :href="bundle.url"
          target="_blank"
          rel="noopener"
          >{{ bundle.name }}</a
        >
        <div class="meta">
          {{ bundle.files.length }} item{{
            bundle.files.length === 1 ? "" : "s"
          }}
          · {{ bundle.visibility
          }}{{
            bundle.expiresAt
              ? ` · expires ${formatDateTime(bundle.expiresAt)}`
              : ""
          }}
        </div>
      </div>
      <div class="card-actions">
        <button @click="copy(bundle.url)">Copy link</button
        ><button @click="showQr('collection', bundle)">QR</button
        ><a :href="bundle.downloadUrl">ZIP</a
        ><button @click="rename">Rename</button
        ><button
          v-if="bundle.files.length > 1"
          :aria-pressed="ordering"
          @click="ordering = !ordering"
        >
          {{ ordering ? "Done" : "Reorder" }}</button
        ><button class="danger" @click="remove">Delete</button>
      </div>
    </div>
    <div class="options">
      <label class="field"
        ><span>Visibility</span
        ><select
          :value="bundle.visibility"
          @change="changeVisibility($event.target as HTMLSelectElement)"
        >
          <option value="public">Public, unlisted</option>
          <option value="protected">Password protected</option>
          <option value="private">Only your account</option>
        </select></label
      ><label class="field"
        ><span>Expires</span
        ><select
          :value="collectionExpiry(bundle)"
          @change="changeExpiry($event.target as HTMLSelectElement)"
        >
          <option value="permanent">Never</option>
          <option value="1h">After 1 hour</option>
          <option value="1d">After 24 hours</option>
          <option value="2d">After 48 hours</option>
          <option value="7d">After 7 days</option>
          <option value="30d">After 30 days</option>
        </select></label
      >
    </div>
    <ol v-if="ordering && bundle.files.length > 1" class="bundle-order">
      <li v-for="(file, index) in bundle.files" :key="file.id">
        <span :title="file.name">{{ file.name }}</span><button
          type="button"
          :aria-label="'Move ' + file.name + ' up'"
          :disabled="index === 0"
          @click="move(index, -1)"
        >
          <AppIcon name="up" :size="18" /></button
        ><button
          type="button"
          :aria-label="'Move ' + file.name + ' down'"
          :disabled="index === bundle.files.length - 1"
          @click="move(index, 1)"
        >
          <AppIcon name="down" :size="18" />
        </button>
      </li>
    </ol>
    <div v-else class="bundle-files">
      <span v-for="file in bundle.files" :key="file.id" class="bundle-file"
        ><span :title="file.name">{{ file.name }}</span
        ><button
          :aria-label="'Remove ' + file.name"
          @click="removeFile(file.id)"
        >
          <AppIcon name="close" :size="16" /></button></span
      ><span v-if="!bundle.files.length" class="meta">Empty collection</span>
    </div>
    <div v-if="choices.length" class="bundle-add">
      <label class="field"
        ><span>Add existing media</span
        ><select v-model="addition">
          <option v-for="file in choices" :key="file.id" :value="file.id">
            {{ file.name }}
          </option>
        </select></label
      ><button @click="addFile">Add</button>
    </div>
  </article>
</template>
