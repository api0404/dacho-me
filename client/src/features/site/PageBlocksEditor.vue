<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import { appGrants } from "../../shared/mobile/access";
import LibraryFilePicker from "../library/LibraryFilePicker.vue";
import type { LibraryChoice } from "../library/presentation";
import { libraryEndpoint, readDataUrl, readLibraryImage } from "./pageImages";
import {
  blockTypes,
  newBlock,
  type PageBlock,
  type PageImage,
} from "./pageBlocks";

const props = defineProps<{
  blocks: PageBlock[];
  pageId: string;
  disabled?: boolean;
}>();
const selected = ref<string>();
const chooseBlock = ref(false);
const assets = ref<string[]>([]);
const busy = ref(false);
const error = ref("");
const picking = ref<PageImage>();
const active = computed(() =>
  props.blocks.find((b) => b.id === selected.value),
);
function name(block: PageBlock) {
  return (
    block.title ||
    blockTypes.find((t) => t.id === block.kind)?.name ||
    block.kind
  );
}
function add(kind: PageBlock["kind"]) {
  if (props.blocks.length >= 40) return;
  const b = newBlock(kind);
  props.blocks.push(b);
  selected.value = b.id;
  chooseBlock.value = false;
}
function excerpt(block: PageBlock) {
  if (block.kind === "text") return block.text.slice(0, 140);
  if (block.kind === "code") return block.code.slice(0, 100);
  if ("items" in block) return block.items.length + " items";
  if (block.kind === "gallery") return block.images.length + " images";
  return "";
}
function move(index: number, offset: number) {
  const to = index + offset;
  if (to < 0 || to >= props.blocks.length) return;
  const [block] = props.blocks.splice(index, 1);
  props.blocks.splice(to, 0, block);
}
function remove(index: number) {
  const [removed] = props.blocks.splice(index, 1);
  if (selected.value === removed.id)
    selected.value = props.blocks[Math.min(index, props.blocks.length - 1)]?.id;
}
const path = () =>
  "/account/public-pages/" + encodeURIComponent(props.pageId) + "/assets";
const imageUrl = (id: string) => "/api" + path() + "/" + encodeURIComponent(id);
async function loadAssets() {
  assets.value = [];
  if (!props.pageId) return;
  try {
    assets.value = (
      await apiJson<{ items: { id: string }[] }>(path())
    ).items.map((i) => i.id);
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Could not load page images.";
  }
}
async function upload(event: Event, image: PageImage) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || busy.value || !props.pageId) return;
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    !file.size ||
    file.size > 2 * 1024 * 1024
  ) {
    error.value = "Choose a JPEG, PNG or WebP up to 2 MB.";
    return;
  }
  await store(image, () => readDataUrl(file));
}
async function pick(file: LibraryChoice, image: PageImage) {
  if (busy.value || !props.pageId) return;
  if (await store(image, () => readLibraryImage(file)))
    picking.value = undefined;
}
async function store(image: PageImage, read: () => Promise<string>) {
  busy.value = true;
  error.value = "";
  try {
    const data = await read();
    const asset = await apiJson<{ id: string }>(path(), {
      method: "POST",
      body: JSON.stringify({ image: data }),
    });
    assets.value.push(asset.id);
    image.assetId = asset.id;
    return true;
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Image upload failed.";
  } finally {
    busy.value = false;
  }
}
const usedAssets = computed(
  () =>
    new Set(
      props.blocks.flatMap((b) =>
        b.kind === "image"
          ? [b.assetId]
          : b.kind === "gallery"
            ? b.images.map((i) => i.assetId)
            : [],
      ),
    ),
);
async function deleteAsset(id: string) {
  if (
    usedAssets.value.has(id) ||
    busy.value ||
    !confirm("Delete this unused page image?")
  )
    return;
  busy.value = true;
  error.value = "";
  try {
    await apiJson(path() + "/" + encodeURIComponent(id), { method: "DELETE" });
    assets.value = assets.value.filter((a) => a !== id);
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Could not delete image.";
  } finally {
    busy.value = false;
  }
}
onMounted(loadAssets);
watch(() => props.pageId, loadAssets);
watch(
  () => props.blocks,
  () => {
    selected.value = props.blocks[0]?.id;
  },
  { immediate: true },
);
</script>

<template>
  <fieldset class="page-block-editor" :disabled="disabled || busy">
    <legend>Content blocks</legend>
    <p class="muted">
      Select a section to edit it in place. Images are private until referenced
      by a published page.
    </p>
    <div class="block-add">
      <button
        type="button"
        :disabled="blocks.length >= 40"
        :aria-expanded="chooseBlock"
        @click="chooseBlock = !chooseBlock"
      >
        + Add section
      </button>
    </div>
    <div v-if="chooseBlock" class="block-type-grid">
      <button
        v-for="type in blockTypes"
        :key="type.id"
        type="button"
        :disabled="!pageId && ['image', 'gallery'].includes(type.id)"
        @click="add(type.id)"
      >
        {{ type.name }}
      </button>
    </div>
    <small v-if="!pageId" class="muted"
      >Save the page as a draft before adding image blocks.</small
    >
    <div v-if="blocks.length" class="block-workspace">
      <ol class="block-list">
        <li
          v-for="(block, index) in blocks"
          :key="block.id"
          :class="{ selected: block.id === selected }"
        >
          <button
            type="button"
            class="block-select"
            :aria-expanded="block.id === selected"
            @click="selected = selected === block.id ? undefined : block.id"
          >
            <small class="block-kind">{{
              blockTypes.find((t) => t.id === block.kind)?.name
            }}</small>
            <strong>{{ name(block) }}</strong>
            <template v-if="block.id !== selected">
              <img
                v-if="block.kind === 'image' && block.assetId"
                :src="imageUrl(block.assetId)"
                :alt="block.alt"
                class="block-thumb"
                loading="lazy"
              />
              <small v-else-if="excerpt(block)">{{ excerpt(block) }}</small>
            </template>
            <small v-if="block.hidden">Hidden</small>
          </button>
          <div class="block-actions">
            <button
              type="button"
              :disabled="index === 0"
              :aria-label="'Move ' + name(block) + ' up'"
              @click="move(index, -1)"
            >
              ↑
            </button>
            <button
              type="button"
              :disabled="index === blocks.length - 1"
              :aria-label="'Move ' + name(block) + ' down'"
              @click="move(index, 1)"
            >
              ↓
            </button>
            <button
              type="button"
              :aria-label="'Remove ' + name(block)"
              @click="remove(index)"
            >
              ×
            </button>
          </div>
          <div
            v-if="active && block.id === selected"
            :key="active.id"
            class="block-properties"
          >
            <h3>{{ blockTypes.find((t) => t.id === active?.kind)?.name }}</h3>
            <label
              >Section title<input v-model="active.title" maxlength="120"
            /></label>
            <details class="block-appearance">
              <summary>Appearance</summary>
              <div class="block-options">
                <label
                  >Width<select v-model="active.width">
                    <option value="narrow">Narrow</option>
                    <option value="content">Content</option>
                    <option value="wide">Wide</option>
                  </select></label
                >
                <label
                  >Alignment<select v-model="active.alignment">
                    <option value="left">Left</option>
                    <option value="center">Center</option>
                    <option value="right">Right</option>
                  </select></label
                >
                <label
                  >Spacing<select v-model="active.spacing">
                    <option value="compact">Compact</option>
                    <option value="normal">Normal</option>
                    <option value="spacious">Spacious</option>
                  </select></label
                >
              </div>
              <label class="block-check"
                ><input v-model="active.hidden" type="checkbox" /> Hide on
                public page</label
              >
            </details>
            <template v-if="active.kind === 'text'">
              <label
                >Text<textarea
                  v-model="active.text"
                  rows="8"
                  maxlength="6000"
                ></textarea>
              </label>
              <small class="muted"
                >Supports headings (##), bullet lists, **bold** and inline code.
                HTML is escaped.</small
              >
            </template>
            <template v-else-if="active.kind === 'code'">
              <label
                >Language<input v-model="active.language" maxlength="30"
              /></label>
              <label
                >Code<textarea
                  v-model="active.code"
                  rows="8"
                  maxlength="6000"
                  spellcheck="false"
                ></textarea>
              </label>
            </template>
            <template
              v-else-if="active.kind === 'image' || active.kind === 'gallery'"
            >
              <div
                v-for="(image, index) in active.kind === 'image'
                  ? [active]
                  : active.images"
                :key="index"
                class="block-item"
              >
                <img
                  v-if="image.assetId"
                  :src="imageUrl(image.assetId)"
                  :alt="image.alt"
                  class="asset-preview"
                />
                <label
                  >Page image<select v-model="image.assetId" required>
                    <option value="">Select an image</option>
                    <option v-for="(id, n) in assets" :key="id" :value="id">
                      Image {{ n + 1 }}
                    </option>
                  </select></label
                >
                <label
                  >Upload image<input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    :disabled="!pageId"
                    @change="upload($event, image)"
                /></label>
                <template v-if="appGrants?.files">
                  <button
                    type="button"
                    :disabled="!pageId || busy"
                    :aria-expanded="picking === image"
                    @click="picking = picking === image ? undefined : image"
                  >
                    Choose from Files
                  </button>
                  <LibraryFilePicker
                    v-if="picking === image"
                    :endpoint="libraryEndpoint"
                    @select="pick($event, image)"
                  />
                </template>
                <label
                  >Alternative text<input v-model="image.alt" maxlength="300"
                /></label>
                <label
                  >Caption<input v-model="image.caption" maxlength="300"
                /></label>
                <button
                  v-if="active.kind === 'gallery' && active.images.length > 1"
                  type="button"
                  @click="active.images.splice(index, 1)"
                >
                  Remove image
                </button>
              </div>
              <button
                v-if="active.kind === 'gallery' && active.images.length < 8"
                type="button"
                @click="
                  active.images.push({ assetId: '', alt: '', caption: '' })
                "
              >
                Add image
              </button>
            </template>
            <template v-else-if="active.kind === 'features'">
              <div
                v-for="(item, index) in active.items"
                :key="index"
                class="block-item"
              >
                <label
                  >Feature title<input v-model="item.title" maxlength="120"
                /></label>
                <label
                  >Description<textarea
                    v-model="item.description"
                    maxlength="600"
                    rows="3"
                  ></textarea>
                </label>
                <button
                  v-if="active.items.length > 1"
                  type="button"
                  @click="active.items.splice(index, 1)"
                >
                  Remove feature
                </button>
              </div>
              <button
                v-if="active.items.length < 8"
                type="button"
                @click="active.items.push({ title: '', description: '' })"
              >
                Add feature
              </button>
            </template>
            <template v-else-if="active.kind === 'resources'">
              <div
                v-for="(item, index) in active.items"
                :key="index"
                class="block-item"
              >
                <label
                  >Label<input v-model="item.label" maxlength="100" required
                /></label>
                <label
                  >HTTPS URL<input v-model="item.url" type="url" required
                /></label>
                <label
                  >Description<textarea
                    v-model="item.description"
                    maxlength="300"
                    rows="2"
                  ></textarea>
                </label>
                <button
                  v-if="active.items.length > 1"
                  type="button"
                  @click="active.items.splice(index, 1)"
                >
                  Remove resource
                </button>
              </div>
              <button
                v-if="active.items.length < 12"
                type="button"
                @click="
                  active.items.push({ label: '', url: '', description: '' })
                "
              >
                Add resource
              </button>
            </template>
            <template
              v-else-if="active.kind === 'accordion' || active.kind === 'tabs'"
            >
              <div
                v-for="(item, index) in active.items"
                :key="index"
                class="block-item"
              >
                <label
                  >Label<input v-model="item.title" maxlength="120"
                /></label>
                <label
                  >Content<textarea
                    v-model="item.text"
                    maxlength="3000"
                    rows="4"
                  ></textarea>
                </label>
                <button
                  v-if="active.items.length > 1"
                  type="button"
                  @click="active.items.splice(index, 1)"
                >
                  Remove section
                </button>
              </div>
              <button
                v-if="active.items.length < 8"
                type="button"
                @click="active.items.push({ title: '', text: '' })"
              >
                Add section
              </button>
            </template>
            <template v-else-if="active.kind === 'statistics'">
              <label
                >Display<select v-model="active.chart">
                  <option value="values">Values</option>
                  <option value="bar">Magnitude bars</option>
                </select></label
              >
              <label
                >Source / date<input v-model="active.source" maxlength="300"
              /></label>
              <div
                v-for="(item, index) in active.items"
                :key="index"
                class="block-item"
              >
                <label
                  >Label<input v-model="item.label" maxlength="100"
                /></label>
                <label
                  >Value<input
                    v-model.number="item.value"
                    type="number"
                    step="any"
                    required
                /></label>
                <label>Unit<input v-model="item.unit" maxlength="30" /></label>
                <button
                  v-if="active.items.length > 1"
                  type="button"
                  @click="active.items.splice(index, 1)"
                >
                  Remove value
                </button>
              </div>
              <button
                v-if="active.items.length < 12"
                type="button"
                @click="active.items.push({ label: '', value: 0, unit: '' })"
              >
                Add value
              </button>
            </template>
          </div>
        </li>
      </ol>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <details v-if="assets.length">
      <summary>Manage page images ({{ assets.length }}/24)</summary>
      <div class="asset-grid">
        <div v-for="(id, n) in assets" :key="id">
          <img
            :src="imageUrl(id)"
            :alt="'Page image ' + (n + 1)"
            loading="lazy"
          />
          <button
            type="button"
            :disabled="usedAssets.has(id)"
            @click="deleteAsset(id)"
          >
            Delete unused
          </button>
        </div>
      </div>
    </details>
  </fieldset>
</template>
<style scoped>
.block-type-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 8px;
  margin-bottom: 10px;
}
.block-select strong,
.block-select small {
  display: block;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: left;
}
.block-select small {
  color: var(--muted);
  margin-top: 4px;
}
.block-appearance[open] > summary {
  margin-bottom: 10px;
}

.page-block-editor {
  display: grid;
  gap: 14px;
  min-width: 0;
  border: 1px solid var(--line);
  padding: 16px;
  border-radius: var(--control-radius);
}
.page-block-editor legend {
  font-weight: 600;
}
.block-add,
.block-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  align-items: center;
}
.block-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.block-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  align-content: start;
  gap: 6px;
}
.block-list li {
  border: 1px solid var(--line);
  border-radius: 8px;
  display: grid;
  gap: 5px;
  min-width: 0;
}
.block-list li.selected {
  border-color: var(--text);
}
.block-select {
  display: block;
  width: 100%;
  text-align: left;
  overflow-wrap: anywhere;
  background: transparent;
  border: 0;
  padding: 10px 6px;
}
.block-select .block-kind {
  font-size: 0.75rem;
  letter-spacing: 0.025em;
}
.block-thumb {
  display: block;
  max-height: 180px;
  max-width: 100%;
  object-fit: contain;
  margin-top: 8px;
}
.block-properties {
  padding: 10px 6px;
  border-top: 1px solid var(--line);
}
.block-list li {
  padding: 10px;
}
.block-actions {
  justify-content: flex-end;
}
.block-actions button {
  padding: 4px 8px;
  min-width: 28px;
}
.block-properties,
.block-item {
  display: grid;
  gap: 10px;
  min-width: 0;
  align-content: start;
}
.block-item {
  border-top: 1px solid var(--line);
  padding-top: 10px;
}
.block-properties h3 {
  margin: 0;
}
.block-properties label {
  display: grid;
  gap: 4px;
  min-width: 0;
  font-size: 0.85rem;
}
.block-properties :is(input, textarea, select) {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
.block-properties .block-check {
  display: flex;
  align-items: center;
  gap: 8px;
}
.block-check input {
  width: auto;
}
.block-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(90px, 1fr));
  gap: 8px;
}
.asset-preview {
  width: 100%;
  max-height: 220px;
  object-fit: contain;
}
.asset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 8px;
}
.asset-grid img {
  width: 100%;
  height: 80px;
  object-fit: contain;
}
@media (max-width: 700px) {
  .block-workspace {
    grid-template-columns: 1fr;
  }
}
</style>
