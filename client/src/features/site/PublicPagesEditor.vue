<script setup lang="ts">
import { publicOrigin } from "../../shared/hosts";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { appGrants } from "../../shared/mobile/access";
import LibraryFilePicker from "../library/LibraryFilePicker.vue";
import type { LibraryChoice } from "../library/presentation";
import { libraryEndpoint, readDataUrl, readLibraryImage } from "./pageImages";
import { usePageItemOrder } from "./usePageItemOrder";
import LivePageLink from "./LivePageLink.vue";
import CopyProfileLink from "../../shared/CopyProfileLink.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageBlocksEditor from "./PageBlocksEditor.vue";
import PublicPagePreview from "./PublicPagePreview.vue";
import "./public-profile.css";
import {
  pageTypes,
  newBlock,
  type PageType,
  type PageWidth,
  type PageBlock,
} from "./pageBlocks";
const publicHost = new URL(publicOrigin).host;

type Link = { label: string; url: string; pinned: boolean };
type Featured = {
  kind: "link" | "collection";
  label: string;
  description: string;
  url?: string;
  collectionId?: string;
};
type Page = {
  pageType?: PageType;
  layoutWidth?: PageWidth;
  blocks?: PageBlock[];
  revision?: string;
  hasUnpublishedChanges?: boolean;
  seoTitle?: string;
  seoDescription?: string;
  introduction?: string;
  featuredTitle?: string;
  indexable?: boolean;
  id: string;
  slug: string | null;
  name: string;
  bio: string;
  instagram: string;
  github: string;
  website: string;
  links: Link[];
  featured: Featured[];
  pageImage?: string | null;
};

const props = defineProps<{ name: string }>();
const endpoint = "/account/public-pages";
const pages = ref<Page[]>([]);
const collections = ref<{ id: string; name: string }[]>([]);
const multiple = ref(false);
const maxPages = ref<number>();
const draft = ref<Page>();
const saved = computed(() =>
  pages.value.find((page) => page.id === draft.value?.id),
);
const root = computed(() => saved.value?.slug === "");
const canCreate = computed(() =>
  maxPages.value !== undefined
    ? pages.value.length < maxPages.value
    : multiple.value || !pages.value.length,
);
const viewHeading = ref<HTMLElement>();
const loaded = ref(false);
const busy = ref(false);
const error = ref("");
const imageError = ref("");
const message = ref("");
const imageChange = ref<string | null>();
const imageReading = ref(false);
const pickingImage = ref(false);
const previewHtml = ref("");
const previewDevice = ref<"desktop" | "mobile">("desktop");
const previewOpen = ref(false);
let imageSelection = 0;
let original = "";
const dirty = computed(
  () =>
    !!draft.value &&
    (original !== JSON.stringify(draft.value) ||
      imageChange.value !== undefined),
);
const imagePreview = computed(() =>
  imageChange.value === undefined ? draft.value?.pageImage : imageChange.value,
);
const urlFor = (page: Page) =>
  page.slug == null ? "" : publicOrigin + "/" + page.slug;
const addressFor = (page: Page) =>
  page.slug === ""
    ? "Homepage · dacho.me"
    : urlFor(page).replace("https://", "");
const errorMessage = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback;

function existingLinks(page: Page) {
  const links: Link[] = [];
  if (page.instagram)
    links.push({
      label: "Instagram",
      url:
        "https://www.instagram.com/" + encodeURIComponent(page.instagram) + "/",
      pinned: false,
    });
  if (page.github)
    links.push({
      label: "GitHub",
      url: "https://github.com/" + encodeURIComponent(page.github),
      pinned: false,
    });
  if (
    page.website &&
    !(
      page.slug === "" &&
      /^https:\/\/(?:www\.)?dacho\.me\/?$/i.test(page.website)
    )
  )
    links.push({ label: "Website", url: page.website, pinned: false });
  return [
    ...page.links,
    ...links.filter(
      (link) => !page.links.some((item) => item.url === link.url),
    ),
  ];
}

async function focusHeading() {
  await nextTick();
  viewHeading.value?.focus();
}

function edit(page?: Page) {
  draft.value = page
    ? (JSON.parse(
        JSON.stringify({
          ...page,
          pageType: page.pageType ?? "profile",
          layoutWidth: page.layoutWidth ?? "standard",
          blocks: page.blocks ?? [],
          links: existingLinks(page),
        }),
      ) as Page)
    : {
        introduction: "",
        featuredTitle: "Selected projects",
        indexable: false,
        pageType: "profile",
        layoutWidth: "standard",
        blocks: [],
        id: "",
        slug: null,
        name: props.name,
        bio: "",
        instagram: "",
        github: "",
        website: "",
        links: [],
        featured: [],
      };
  previewHtml.value = "";
  previewOpen.value = false;
  original = JSON.stringify(draft.value);
  imageChange.value = undefined;
  pickingImage.value = false;
  imageError.value = error.value = message.value = "";
  void focusHeading();
}

function back() {
  if (busy.value || (dirty.value && !confirm("Discard your unsaved changes?")))
    return;
  imageSelection++;
  imageReading.value = false;
  draft.value = undefined;
  error.value = "";
  void focusHeading();
}

function preventLosingChanges(event: BeforeUnloadEvent) {
  if (!dirty.value) return;
  event.preventDefault();
  event.returnValue = "";
}

async function load() {
  error.value = "";
  try {
    const result = await apiJson<{
      pages: Page[];
      collections: typeof collections.value;
      canCreateMultiple: boolean;
      pageLimit?: number;
    }>(endpoint);
    pages.value = result.pages;
    collections.value = result.collections;
    multiple.value = result.canCreateMultiple;
    maxPages.value = result.pageLimit;
    loaded.value = true;
  } catch (cause) {
    error.value = errorMessage(cause, "Could not load your pages.");
  }
}

async function chooseImage(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 2 * 1024 * 1024 ||
    !file.size
  ) {
    imageSelection++;
    imageReading.value = false;
    imageError.value = "Choose a JPEG, PNG, or WebP image up to 2 MB.";
    return;
  }
  await readImage(() => readDataUrl(file));
}
async function pickImage(file: LibraryChoice) {
  if (await readImage(() => readLibraryImage(file))) pickingImage.value = false;
}
async function readImage(read: () => Promise<string>) {
  const selection = ++imageSelection;
  imageError.value = "";
  imageReading.value = true;
  try {
    const data = await read();
    if (selection !== imageSelection) return;
    imageChange.value = data;
    return true;
  } catch (cause) {
    if (selection === imageSelection)
      imageError.value =
        cause instanceof Error
          ? cause.message
          : "That image could not be opened.";
  } finally {
    if (selection === imageSelection) imageReading.value = false;
  }
}

async function previewPage() {
  if (!draft.value || busy.value || imageReading.value) return;
  busy.value = true;
  error.value = "";
  try {
    const {
      name,
      bio,
      seoTitle,
      seoDescription,
      introduction,
      featuredTitle,
      indexable,
      links,
      featured,
      pageType,
      layoutWidth,
      blocks,
      id,
    } = draft.value;
    const result = await apiJson<{ html: string }>(endpoint + "/preview", {
      method: "POST",
      body: JSON.stringify({
        name,
        bio,
        seoTitle,
        seoDescription,
        introduction,
        featuredTitle,
        indexable,
        links,
        featured,
        pageType,
        layoutWidth,
        blocks,
        previewPageId: id || undefined,
        image: imageChange.value,
      }),
    });
    previewHtml.value = result.html;
  } catch (cause) {
    error.value = errorMessage(cause, "Could not preview page.");
  } finally {
    busy.value = false;
  }
}
function starterSections() {
  const page = draft.value;
  if (!page?.blocks || page.blocks.length) return;
  const titles =
    page.pageType === "project"
      ? ["Overview", "Features", "Architecture", "Resources"]
      : page.pageType === "article"
        ? ["Introduction", "Details", "Getting started"]
        : [];
  page.blocks.push(...titles.map((title) => ({ ...newBlock("text"), title })));
}
async function save(draftOnly = false) {
  if (!draft.value || busy.value || imageReading.value) return;
  if (!draftOnly && !root.value && !draft.value.slug?.trim()) {
    error.value = "Choose a public address before publishing.";
    return;
  }
  if (
    !draftOnly &&
    saved.value?.slug !== null &&
    saved.value &&
    !confirm("Publish the complete working page now?")
  )
    return;
  busy.value = true;
  error.value = "";
  const {
    id,
    slug,
    name,
    bio,
    seoTitle,
    seoDescription,
    introduction,
    featuredTitle,
    indexable,
    links,
    featured,
    pageImage,
    pageType,
    layoutWidth,
    blocks,
    revision,
  } = draft.value;
  try {
    const result = await apiJson<{
      id: string;
      pageImage?: string | null;
      page?: Page;
    }>(endpoint + (id ? "/" + encodeURIComponent(id) : ""), {
      method: id ? "PUT" : "POST",
      body: JSON.stringify({
        name,
        bio,
        seoTitle,
        seoDescription,
        introduction,
        featuredTitle,
        indexable,
        links,
        featured,
        pageType,
        layoutWidth,
        blocks,
        expectedRevision: revision,
        draftOnly,
        instagram: "",
        github: "",
        website: "",
        ...(slug != null && { slug }),
        image: imageChange.value,
      }),
    });
    const page = result.page ?? {
      id: result.id,
      slug: draftOnly
        ? (saved.value?.slug ?? null)
        : (slug?.trim().toLowerCase() ?? null),
      pageType,
      layoutWidth,
      blocks,
      revision,
      name,
      bio,
      seoTitle,
      seoDescription,
      introduction,
      featuredTitle,
      indexable,
      links,
      featured,
      instagram: "",
      github: "",
      website: "",
      pageImage: result.pageImage === undefined ? pageImage : result.pageImage,
    };
    pages.value = id
      ? pages.value.map((item) => (item.id === id ? page : item))
      : [...pages.value, page];
    if (draftOnly) {
      edit(page);
      if (slug && !root.value) draft.value!.slug = slug;
      message.value = "Draft saved.";
      return;
    }
    draft.value = undefined;
    message.value = id ? "Changes are live." : "Page created and live.";
    await focusHeading();
  } catch (cause) {
    error.value = errorMessage(cause, "Could not save your page.");
  } finally {
    busy.value = false;
  }
}

async function unpublish(page: Page) {
  if (
    !page.revision ||
    page.slug === null ||
    page.slug === "" ||
    busy.value ||
    !confirm("Unpublish this page? Its public address will stop working.")
  )
    return;
  busy.value = true;
  error.value = "";
  try {
    const result = await apiJson<Page>(
      endpoint + "/" + encodeURIComponent(page.id) + "/unpublish",
      {
        method: "POST",
        body: JSON.stringify({ expectedRevision: page.revision }),
      },
    );
    pages.value = pages.value.map((item) =>
      item.id === page.id ? result : item,
    );
    edit(result);
    message.value = "Page unpublished.";
  } catch (cause) {
    error.value = errorMessage(cause, "Could not unpublish page.");
  } finally {
    busy.value = false;
  }
}
async function remove(page: Page) {
  if (
    busy.value ||
    page.slug === "" ||
    !confirm(
      'Delete "' + page.name + '"? Its public address will stop working.',
    )
  )
    return;
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    await apiJson(
      endpoint +
        "/" +
        encodeURIComponent(page.id) +
        (page.revision
          ? "?expectedRevision=" + encodeURIComponent(page.revision)
          : ""),
      {
        method: "DELETE",
      },
    );
    pages.value = pages.value.filter((item) => item.id !== page.id);
    draft.value = undefined;
    message.value = "Page deleted.";
    await focusHeading();
  } catch (cause) {
    error.value = errorMessage(cause, "Could not delete this page.");
  } finally {
    busy.value = false;
  }
}

const linkOrder = usePageItemOrder(() => draft.value?.links, "Link");
const featuredOrder = usePageItemOrder(
  () => draft.value?.featured,
  "Featured item",
);
const {
  rows: linkRows,
  addButton: addLinkButton,
  status: linkOrderStatus,
  drag: linkDrag,
} = linkOrder;
const {
  rows: featuredRows,
  addButton: addFeaturedButton,
  status: featuredOrderStatus,
  drag: featuredDrag,
} = featuredOrder;

onMounted(() => {
  void load();
  window.addEventListener("beforeunload", preventLosingChanges);
});
onBeforeUnmount(() => {
  window.removeEventListener("beforeunload", preventLosingChanges);
});
</script>

<template>
  <div class="pages-workspace">
    <LoadingSkeleton v-if="!loaded && !error" label="Loading your pages…" />
    <InlineNotice v-if="error" class="pages-error" tone="error">{{
      error
    }}</InlineNotice>
    <button v-if="!loaded && error" type="button" @click="load">Retry</button>
    <InlineNotice v-if="message">{{ message }}</InlineNotice>

    <section v-if="loaded && !draft" aria-labelledby="pages-list-title">
      <div class="pages-heading page-toolbar">
        <h2 id="pages-list-title" ref="viewHeading" tabindex="-1">
          Your pages
        </h2>
        <button
          v-if="canCreate"
          class="dashboard-primary"
          type="button"
          :disabled="busy"
          @click="edit()"
        >
          {{ pages.length ? "New page" : "Create a page" }}
        </button>
      </div>
      <p v-if="!pages.length" class="muted">
        Create a public page to share your bio, image, and links.
      </p>
      <ul v-else class="pages-list">
        <li
          v-for="page in pages"
          :key="page.id"
          class="dashboard-panel pages-list-row"
        >
          <div class="pages-row-info">
            <img v-if="page.pageImage" :src="page.pageImage" alt="" />
            <div>
              <h3>{{ page.name }}</h3>
              <p>
                {{
                  pageTypes.find((t) => t.id === (page.pageType ?? "profile"))
                    ?.name
                }}
                · {{ addressFor(page) || "Draft · not published"
                }}{{
                  page.hasUnpublishedChanges ? " · Unpublished changes" : ""
                }}
              </p>
            </div>
          </div>
          <div
            class="pages-list-actions"
            role="group"
            :aria-label="'Actions for ' + page.name"
          >
            <button
              type="button"
              class="pages-edit-icon"
              aria-label="Edit"
              title="Edit page"
              :disabled="busy"
              @click="edit(page)"
            >
              <AppIcon name="edit" :size="18" />
            </button>
            <LivePageLink v-if="urlFor(page)" :href="urlFor(page)" />
            <CopyProfileLink v-if="urlFor(page)" :url="urlFor(page)" />
          </div>
        </li>
      </ul>
    </section>

    <section v-else-if="draft" aria-labelledby="pages-edit-title">
      <button class="pages-back" type="button" :disabled="busy" @click="back">
        <AppIcon name="back" :size="18" /> All pages
      </button>
      <div class="pages-heading page-toolbar">
        <div>
          <h2 id="pages-edit-title" ref="viewHeading" tabindex="-1">
            {{ saved ? "Edit " + saved.name : "New page" }}
          </h2>
          <p v-if="saved" class="muted">{{ addressFor(saved) }}</p>
        </div>
        <LivePageLink v-if="saved && urlFor(saved)" :href="urlFor(saved)" />
      </div>
      <div class="pages-editor-toolbar">
        <button
          type="button"
          :disabled="busy || imageReading"
          @click="
            previewOpen = !previewOpen;
            if (previewOpen) previewPage();
          "
        >
          {{ previewOpen ? "Hide preview" : "Preview page" }}</button><span
          class="muted"
          >{{
            dirty
              ? "Unsaved changes"
              : saved?.hasUnpublishedChanges
                ? "Unpublished changes"
                : saved?.slug != null
                  ? "Published"
                  : "Draft"
          }}</span
        >
      </div>
      <PublicPagePreview
        v-model:device="previewDevice"
        :open="previewOpen"
        :preview-html="previewHtml"
        :busy="busy || imageReading"
        @refresh="previewPage"
        @close="
          previewOpen = false;
          previewHtml = '';
        "
      />

      <form class="public-page-form" @submit.prevent="save(false)">
        <div class="dashboard-panel pages-card pages-details">
          <fieldset :disabled="busy" class="public-page-fields">
            <legend>Content</legend>
            <label
              >Page name<input
                v-model.trim="draft.name"
                maxlength="80"
                required
            /></label>
            <label
              >Introduction<textarea
                v-model="draft.introduction"
                rows="4"
                maxlength="1500"
              ></textarea>
            </label>
            <label
              ><span>Bio <span class="muted">(optional)</span></span
              ><textarea
                v-model="draft.bio"
                rows="3"
                maxlength="500"
              ></textarea>
            </label>
            <details class="pages-editor-options">
              <summary>Design &amp; page type</summary>
              <div class="page-type-picker" role="group" aria-label="Page type">
                <button
                  v-for="type in pageTypes"
                  :key="type.id"
                  type="button"
                  :aria-pressed="draft.pageType === type.id"
                  @click="
                    draft.pageType = type.id;
                    draft.layoutWidth =
                      type.id === 'project'
                        ? 'wide'
                        : type.id === 'article'
                          ? 'compact'
                          : 'standard';
                  "
                >
                  <strong>{{ type.name }}</strong><small>{{
                    type.description
                  }}</small>
                </button>
              </div>
              <button
                v-if="
                  !draft.blocks?.length &&
                  (draft.pageType === 'project' || draft.pageType === 'article')
                "
                type="button"
                @click="starterSections"
              >
                Add starter sections
              </button>
              <label v-if="draft.pageType !== 'profile' || draft.blocks?.length"
                >Page width<select v-model="draft.layoutWidth">
                  <option value="compact">Compact</option>
                  <option value="standard">Standard</option>
                  <option value="wide">Wide</option>
                </select></label
              >
              <label
                >Project section title<input
                  v-model.trim="draft.featuredTitle"
                  maxlength="80"
                  placeholder="Selected projects"
              /></label>
            </details>
            <details
              class="pages-editor-options"
              :open="!saved || saved.slug === null"
            >
              <summary>Address &amp; search settings</summary>
              <label v-if="!root"
                >Web address
                <span class="pages-address">
                  <span aria-hidden="true">{{ publicHost }}/</span>
                  <input
                    v-model.trim="draft.slug"
                    aria-describedby="page-address-hint"
                    maxlength="30"
                    pattern="[A-Za-z0-9](?:[A-Za-z0-9\-]{0,28}[A-Za-z0-9])?"
                    placeholder="your-name"
                  />
                </span>
                <small id="page-address-hint">{{
                  saved?.slug === null
                    ? "Save privately or publish at this address."
                    : saved
                      ? "Changing this address breaks links to the previous one."
                      : "Use letters, numbers, and hyphens."
                }}</small>
              </label>
              <label
                >Search title<input
                  v-model.trim="draft.seoTitle"
                  maxlength="120"
                  :placeholder="draft.name + ' · dacho.me'"
              /></label>
              <label
                >Search description<textarea
                  v-model.trim="draft.seoDescription"
                  rows="2"
                  maxlength="300"
                ></textarea>
              </label>
              <label class="pages-indexing"
                ><input v-model="draft.indexable" type="checkbox" /> Allow
                search engines to index this public page</label
              >
            </details>
          </fieldset>
          <div class="pages-image">
            <img
              v-if="imagePreview"
              :src="imagePreview"
              alt="Page image preview"
            />
            <div>
              <h3>Page image</h3>
              <p class="muted">
                {{
                  imagePreview
                    ? "Visitors see this image on this page."
                    : "Uses your account photo if you have one."
                }}
              </p>
              <div class="pages-row-actions">
                <label class="file-button"
                  >{{ imagePreview ? "Change image" : "Upload image" }}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    :disabled="busy"
                    @change="chooseImage"
                  />
                </label>
                <button
                  v-if="appGrants?.files"
                  type="button"
                  :disabled="busy"
                  :aria-expanded="pickingImage"
                  @click="pickingImage = !pickingImage"
                >
                  Choose from Files
                </button>
                <button
                  v-if="imagePreview"
                  type="button"
                  :disabled="busy"
                  @click="
                    imageSelection++;
                    imageReading = false;
                    imageChange = draft.pageImage ? null : undefined;
                    imageError = '';
                  "
                >
                  Remove image
                </button>
              </div>
              <LibraryFilePicker
                v-if="pickingImage"
                :endpoint="libraryEndpoint"
                @select="pickImage"
              />
              <small>JPEG, PNG, or WebP up to 2 MB</small>
              <InlineNotice
                v-if="imageError"
                class="pages-error"
                tone="error"
                >{{ imageError }}</InlineNotice
              >
            </div>
          </div>
        </div>

        <PageBlocksEditor
          v-if="draft.blocks"
          :blocks="draft.blocks"
          :page-id="draft.id"
          :disabled="busy"
        />
        <div class="pages-side">
          <span id="page-item-reorder-help" class="links-sr-only"
            >Use the arrow keys to move the item, or Home and End to move it to
            either end.</span
          >
          <fieldset
            :disabled="busy"
            class="public-page-items page-links"
            aria-labelledby="page-links-title"
          >
            <legend id="page-links-title">Links</legend>
            <p v-if="draft.links.some((link) => link.pinned)" class="muted">
              Pinned links appear first on your public page.
            </p>
            <span class="links-sr-only" role="status">{{
              linkOrderStatus
            }}</span>
            <ul
              v-if="draft.links.length"
              ref="linkRows"
              class="link-rows"
              :class="{ 'is-dragging': linkDrag }"
            >
              <li
                v-for="(link, index) in draft.links"
                :key="linkOrder.key(link)"
                class="link-row"
                :class="{
                  'link-drag-source': linkDrag?.from === index,
                  'link-drop-before':
                    linkDrag?.to === index && index < linkDrag.from,
                  'link-drop-after':
                    linkDrag?.to === index && index > linkDrag.from,
                }"
              >
                <button
                  type="button"
                  class="link-grip"
                  :aria-label="
                    'Reorder ' + (link.label || 'link ' + (index + 1))
                  "
                  aria-describedby="page-item-reorder-help"
                  title="Drag to reorder, or use arrow keys"
                  :disabled="draft.links.length < 2"
                  @pointerdown="linkOrder.start($event, index)"
                  @pointermove="linkOrder.track"
                  @pointerup="linkOrder.finish"
                  @pointercancel="linkOrder.cancel"
                  @lostpointercapture="linkOrder.cancel"
                  @keydown="linkOrder.keyboard($event, index)"
                >
                  <AppIcon name="grip" :size="18" />
                </button>
                <input
                  v-model.trim="link.label"
                  class="link-name"
                  data-item-focus
                  aria-label="Link label"
                  placeholder="Label"
                  maxlength="80"
                  required
                />
                <input
                  v-model.trim="link.url"
                  class="link-url"
                  aria-label="Link URL"
                  type="url"
                  placeholder="https://"
                  maxlength="2048"
                  required
                />
                <label class="link-pin" title="Pin link">
                  <input
                    v-model="link.pinned"
                    type="checkbox"
                    aria-label="Pin link"
                  />
                  <span aria-hidden="true">Pin</span>
                </label>
                <button
                  type="button"
                  class="link-remove"
                  aria-label="Remove link"
                  title="Remove link"
                  @click="linkOrder.remove(index)"
                >
                  <AppIcon name="close" :size="18" />
                </button>
              </li>
            </ul>
            <button
              v-if="draft.links.length < 15"
              ref="addLinkButton"
              class="links-add"
              type="button"
              @click="linkOrder.add({ label: '', url: '', pinned: false })"
            >
              <span aria-hidden="true">+</span> Add link
            </button>
          </fieldset>
          <fieldset
            :disabled="busy"
            class="public-page-items page-links"
            aria-labelledby="page-featured-title"
          >
            <legend id="page-featured-title">Featured items</legend>
            <span class="links-sr-only" role="status">{{
              featuredOrderStatus
            }}</span>
            <ul
              v-if="draft.featured.length"
              ref="featuredRows"
              class="link-rows featured-rows"
              :class="{ 'is-dragging': featuredDrag }"
            >
              <li
                v-for="(item, index) in draft.featured"
                :key="featuredOrder.key(item)"
                class="link-row featured-row"
                :class="{
                  'link-drag-source': featuredDrag?.from === index,
                  'link-drop-before':
                    featuredDrag?.to === index && index < featuredDrag.from,
                  'link-drop-after':
                    featuredDrag?.to === index && index > featuredDrag.from,
                }"
              >
                <button
                  type="button"
                  class="link-grip"
                  :aria-label="
                    'Reorder ' + (item.label || 'featured item ' + (index + 1))
                  "
                  aria-describedby="page-item-reorder-help"
                  title="Drag to reorder, or use arrow keys"
                  :disabled="draft.featured.length < 2"
                  @pointerdown="featuredOrder.start($event, index)"
                  @pointermove="featuredOrder.track"
                  @pointerup="featuredOrder.finish"
                  @pointercancel="featuredOrder.cancel"
                  @lostpointercapture="featuredOrder.cancel"
                  @keydown="featuredOrder.keyboard($event, index)"
                >
                  <AppIcon name="grip" :size="18" />
                </button>
                <select
                  v-model="item.kind"
                  class="featured-kind"
                  aria-label="Featured item type"
                  data-item-focus
                >
                  <option value="link">Website or project</option>
                  <option value="collection">Public collection</option>
                </select>
                <input
                  v-model.trim="item.label"
                  class="featured-title"
                  :aria-label="
                    item.kind === 'link'
                      ? 'Featured title'
                      : 'Title override (optional)'
                  "
                  :placeholder="
                    item.kind === 'link' ? 'Title' : 'Title override (optional)'
                  "
                  maxlength="80"
                  :required="item.kind === 'link'"
                />
                <input
                  v-if="item.kind === 'link'"
                  v-model.trim="item.url"
                  class="featured-target"
                  type="url"
                  aria-label="Featured URL"
                  placeholder="https://"
                  maxlength="2048"
                  required
                />
                <select
                  v-else
                  v-model="item.collectionId"
                  class="featured-target"
                  aria-label="Public collection"
                  required
                >
                  <option disabled value="">Choose a collection</option>
                  <option
                    v-if="
                      item.collectionId &&
                      !collections.some(
                        (collection) => collection.id === item.collectionId,
                      )
                    "
                    :value="item.collectionId"
                  >
                    Unavailable · hidden on page
                  </option>
                  <option
                    v-for="collection in collections"
                    :key="collection.id"
                    :value="collection.id"
                  >
                    {{ collection.name }}
                  </option>
                </select>
                <input
                  v-model.trim="item.description"
                  class="featured-description"
                  aria-label="Description (optional)"
                  placeholder="Description (optional)"
                  maxlength="180"
                />
                <button
                  type="button"
                  class="link-remove"
                  aria-label="Remove featured item"
                  title="Remove featured item"
                  @click="featuredOrder.remove(index)"
                >
                  <AppIcon name="close" :size="18" />
                </button>
              </li>
            </ul>
            <button
              v-if="draft.featured.length < 6"
              ref="addFeaturedButton"
              class="links-add"
              type="button"
              @click="
                featuredOrder.add({
                  kind: 'link',
                  label: '',
                  description: '',
                  collectionId: '',
                })
              "
            >
              <span aria-hidden="true">+</span> Add featured item
            </button>
          </fieldset>
        </div>

        <div class="pages-save">
          <p class="muted">
            {{
              saved
                ? saved.slug === null
                  ? "Save a private draft or publish explicitly."
                  : "Save working changes privately, or publish them now."
                : "Save privately first, or publish with an address."
            }}
          </p>
          <div class="pages-row-actions">
            <button type="button" :disabled="busy" @click="back">Cancel</button>
            <button
              type="button"
              :disabled="busy || imageReading || (!!saved && !dirty)"
              @click="save(true)"
            >
              Save draft
            </button>
            <button
              class="dashboard-primary"
              type="submit"
              :disabled="
                busy ||
                imageReading ||
                (!!saved && !dirty && !saved.hasUnpublishedChanges)
              "
            >
              {{
                busy
                  ? "Saving…"
                  : !saved || saved.slug === null
                    ? "Publish page"
                    : "Publish changes"
              }}
            </button>
          </div>
        </div>
      </form>
      <div v-if="saved && !root && saved.slug !== null" class="pages-delete">
        <div>
          <h3>Unpublish page</h3>
          <p class="muted">
            Keep your content privately and release the public address.
          </p>
        </div>
        <button
          type="button"
          :disabled="busy || dirty"
          @click="unpublish(saved)"
        >
          Unpublish
        </button>
      </div>
      <div v-if="saved && !root" class="pages-delete">
        <div>
          <h3>Delete page</h3>
          <p class="muted">Its public address will stop working.</p>
        </div>
        <button
          class="danger"
          type="button"
          :disabled="busy"
          @click="remove(saved)"
        >
          Delete page
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.pages-editor-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.pages-editor-options {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.pages-editor-options[open] > summary {
  margin-bottom: 10px;
}
.pages-editor-options > label,
.pages-editor-options > div,
.pages-editor-options > button {
  margin-top: 10px;
}

.pages-workspace p {
  margin: 0;
}
.pages-workspace > p {
  margin-bottom: 12px;
}
.pages-workspace > section {
  margin: 0;
  padding: 0;
  border: 0;
}
.pages-heading,
.pages-list-row,
.pages-save,
.pages-delete {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 20px;
}
.pages-heading {
  margin-bottom: 16px;
}
.pages-workspace h2 {
  margin: 0;
  font-size: 1.3rem;
  line-height: 1.25;
}
.pages-workspace h3 {
  margin: 0;
  font-size: 1rem;
}
.pages-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 10px;
}
.pages-list-row,
.pages-card {
  padding: var(--dashboard-panel-padding);
}
.pages-row-info,
.pages-row-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.pages-list-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px;
  --page-action-size: 36px;
}
.pages-list-actions .pages-edit-icon {
  display: inline-grid;
  place-items: center;
  width: var(--page-action-size);
  min-height: var(--page-action-size);
  height: var(--page-action-size);
  padding: 0;
}
@media (pointer: coarse) {
  .pages-list-actions {
    --page-action-size: 44px;
  }
}
.pages-row-info {
  min-width: 0;
  overflow-wrap: anywhere;
}
.pages-row-info p,
.pages-workspace small {
  color: var(--muted);
}
.pages-row-info img {
  width: 48px;
  height: 48px;
  object-fit: contain;
}
.pages-image img {
  max-width: min(8rem, 100%);
  max-height: 7rem;
  width: auto;
  height: auto;
}
.pages-image {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}
.pages-image .pages-row-actions {
  margin-block: 8px 4px;
}
.pages-workspace .pages-back {
  padding-inline: 0;
  margin-bottom: 12px;
  border: 0;
  background: transparent;
}
.public-page-form {
  max-width: none;
  display: grid;
  align-items: start;
  gap: 16px;
}
.public-page-fields,
.public-page-items {
  display: grid;
  gap: 12px;
  margin: 0;
  min-width: 0;
  padding: 0;
  border: 0;
}
.public-page-fields legend,
.public-page-items legend {
  padding: 0 0 8px;
  color: var(--text);
  font-weight: 600;
  font-size: 1rem;
}
.public-page-fields label,
.public-page-items label {
  display: grid;
  gap: 4px;
}
.public-page-fields :is(input, textarea),
.public-page-items :is(input:not([type="checkbox"]), select) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
}
.pages-address {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
}
.pages-address input {
  min-width: 0;
}
.public-page-items > button {
  justify-self: start;
}
.pages-save {
  position: sticky;
  bottom: 0;
  z-index: 1;
  margin-top: 5px;
  padding-block: 10px;
  background: var(--bg);
  border-top: 1px solid var(--line);
}
.pages-delete {
  margin-top: 24px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
}
.pages-error {
  color: var(--danger);
}
.pages-workspace {
  min-width: 0;
}
.pages-details {
  min-width: 0;
}
.pages-side {
  min-width: 0;
  display: grid;
  gap: 18px;
}
.page-links {
  gap: 8px;
}
.link-rows {
  display: grid;
  gap: 4px;
  list-style: none;
  margin: 0;
  padding: 0;
}
.link-row {
  position: relative;
  display: grid;
  grid-template-columns: 36px minmax(0, 0.7fr) minmax(0, 1.3fr) auto 36px;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}
.link-row :is(.link-grip, .link-remove) {
  width: 100%;
  padding: 0;
  border-color: transparent;
  line-height: 1;
}
.link-row .link-grip {
  display: grid;
  place-items: center;
  touch-action: none;
  cursor: grab;
}
.link-row .link-grip:disabled {
  cursor: default;
  opacity: 0.35;
}
.link-row .link-grip .app-icon {
  color: var(--muted);
  pointer-events: none;
}
.link-row .link-remove {
  color: var(--muted);
  font-size: 1.4rem;
}
.link-row .link-remove:is(:hover, :focus-visible) {
  color: var(--danger);
}
.link-row .link-pin {
  display: flex;
  align-items: center;
  gap: 5px;
  padding-inline: 4px;
  color: var(--muted);
  cursor: pointer;
}
.link-pin input {
  margin: 0;
  min-height: auto;
}
.link-drag-source {
  opacity: 0.48;
}
.is-dragging {
  user-select: none;
}
.is-dragging .link-grip {
  cursor: grabbing;
}
.link-row:is(.link-drop-before, .link-drop-after)::after {
  content: "";
  position: absolute;
  inset-inline: 0;
  height: 2px;
  border-radius: 2px;
  background: var(--text);
  pointer-events: none;
}
.link-drop-before::after {
  top: -4px;
}
.link-drop-after::after {
  bottom: -4px;
}
.pages-workspace .links-add {
  width: 100%;
  border-style: dashed;
}
.links-add span {
  margin-inline-end: 4px;
  font-size: 1.1em;
}
.links-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (max-width: 600px) {
  .link-row {
    grid-template-columns: 32px minmax(0, 1fr) auto 32px;
    grid-template-areas: "grip name pin remove" "grip url pin remove";
  }
  .link-grip {
    grid-area: grip;
  }
  .link-name {
    grid-area: name;
  }
  .link-url {
    grid-area: url;
  }
  .link-pin {
    grid-area: pin;
  }
  .link-remove {
    grid-area: remove;
  }
}
@media (min-width: 1020px) {
  .public-page-form {
    grid-template-columns: minmax(295px, 0.75fr) minmax(0, 1.25fr);
    gap: 16px clamp(20px, 3vw, 38px);
  }
  .pages-save {
    grid-column: 1 / -1;
  }
}
.featured-rows {
  container: featured-items / inline-size;
  gap: 8px;
}
.link-row.featured-row {
  grid-template-columns: 32px minmax(0, 1fr) 32px;
  grid-template-areas:
    "grip kind remove"
    "grip title remove"
    "grip target remove"
    "grip description remove";
  gap: 10px;
  padding: 10px;
}
.featured-row .link-grip {
  grid-area: grip;
}
.featured-row .link-remove {
  grid-area: remove;
}
.featured-kind {
  grid-area: kind;
}
.featured-title {
  grid-area: title;
}
.featured-target {
  grid-area: target;
}
.featured-description {
  grid-area: description;
}
@container featured-items (min-width: 410px) {
  .link-row.featured-row {
    grid-template-columns: 36px minmax(145px, 0.85fr) minmax(0, 1.15fr) 36px;
    grid-template-areas:
      "grip kind title remove"
      "grip target target remove"
      "grip description description remove";
  }
}
@container featured-items (min-width: 540px) {
  .link-row.featured-row {
    grid-template-columns:
      36px minmax(145px, 0.9fr) minmax(0, 0.8fr) minmax(0, 1.3fr)
      36px;
    grid-template-areas:
      "grip kind title title remove"
      "grip target target description remove";
  }
}

.public-page-fields .pages-indexing {
  display: flex;
  align-items: center;
  gap: 10px;
}
.public-page-fields .pages-indexing input {
  width: auto;
}

.page-type-picker {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 8px;
}
.page-type-picker button {
  display: grid;
  gap: 4px;
  text-align: left;
  white-space: normal;
  min-width: 0;
  padding: 10px;
}
.page-type-picker button[aria-pressed="true"] {
  border-color: var(--text);
}
.page-type-picker small {
  font-size: 0.75rem;
  color: var(--muted);
}
.page-block-editor {
  grid-column: 1/-1;
}
</style>
