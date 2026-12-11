<script setup lang="ts">
import { navigate } from "../../shared/navigation";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { mobile } from "../../shared/mobile/runtime";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { browserSession } from "../../shared/browserSession";
import { signInUrl } from "../../shared/session";
import { usePageRefresh } from "../../shared/pageRefresh";
import { useLocationHash } from "../../shared/useLocationHash";
import { mountLibrary } from "./controller";
import "./library.css";
import "./files-layout.css";

const tabs = [
  { id: "library", label: "Library" },
  { id: "collections", label: "Collections" },
  { id: "links", label: "Short links" },
] as const;
const root = ref<HTMLElement>();
const signedIn = ref(false);
const sessionPending = ref(true);
const hash = useLocationHash();
const view = computed(() =>
  hash.value === "upload"
    ? "upload"
    : (tabs.find((tab) => tab.id === hash.value)?.id ?? "library"),
);
let controller: ReturnType<typeof mountLibrary> | undefined;

function openView(focus = false) {
  if (!signedIn.value) return;
  if (hash.value === "api-keys") {
    navigate("/more?settings=integrations", { replace: true });
    return;
  }
  if (view.value === "links") controller?.openLinks();
  if (focus) {
    requestAnimationFrame(() => {
      if (location.pathname.replace(/\/$/, "") !== "/files") return;
      window.scrollTo(0, 0);
      root.value
        ?.querySelector<HTMLElement>(`#${view.value} h2`)
        ?.focus({ preventScroll: true });
    });
  }
}

watch(hash, () => openView(true), { flush: "post" });
onMounted(async () => {
  document.title = "Files";
  const mounted = (controller = mountLibrary(root.value!));
  try {
    const session = await browserSession();
    if (controller !== mounted) return;
    if (!session?.user) {
      location.replace(signInUrl(true));
      return;
    }
    signedIn.value = true;
    mounted.start(session.user.role === "admin", session.user.id);
    openView();
  } catch (error) {
    if (controller === mounted)
      mounted.toast(
        error instanceof Error
          ? error.message
          : "Could not check your session.",
      );
  } finally {
    sessionPending.value = false;
  }
});
usePageRefresh(
  () => controller?.refresh(view.value),
  () => signedIn.value && location.pathname.replace(/\/$/, "") === "/files",
);
onBeforeUnmount(() => {
  controller?.dispose();
  controller = undefined;
});
</script>

<template>
  <div ref="root" class="library-page dashboard-page">
    <main class="dashboard-page page-grid site-frame">
      <PageHeader title="Files" />
      <a
        v-if="!mobile"
        class="files-upload-action dashboard-primary module-link"
        href="#upload"
        :hidden="!signedIn"
        >Upload</a
      >
      <PageTabs
        id="files-section-nav"
        label="Files sections"
        :hidden="!signedIn"
      >
        <a
          v-for="tab in tabs"
          :key="tab.id"
          :href="'#' + tab.id"
          :aria-current="
            (view === 'upload' ? 'library' : view) === tab.id
              ? 'location'
              : undefined
          "
          >{{ tab.label }}</a
        >
      </PageTabs>
      <div v-if="sessionPending" class="page-body">
        <LoadingSkeleton
          :layout="
            view === 'upload' ? 'form' : view === 'library' ? 'cards' : 'list'
          "
          label="Loading Files…"
        />
      </div>
      <div id="library-app" class="page-body" :hidden="!signedIn">
        <section class="section" id="library" :hidden="view !== 'library'">
          <h2 class="files-visually-hidden" tabindex="-1">Library</h2>
          <p id="storage-warning" class="storage-warning" role="status" hidden>
            Storage is nearly full. New uploads may fail.
          </p>
          <div class="file-search-row page-toolbar">
            <input
              id="library-search"
              type="search"
              placeholder="Search filenames"
              aria-label="Search filenames"
            />
            <details id="library-filters">
              <summary class="filter-toggle">Filters</summary>
              <div class="filter-panel">
                <label class="field"
                  ><span>Type</span>
                  <select id="library-type">
                    <option value="all">All types</option>
                    <option value="image">Images</option>
                    <option value="video">Videos</option>
                    <option value="other">Other files</option>
                  </select>
                </label>
                <label class="field"
                  ><span>Visibility</span>
                  <select id="library-visibility">
                    <option value="all">All visibility settings</option>
                    <option value="public">Public</option>
                    <option value="private">Private</option>
                    <option value="protected">Password protected</option>
                  </select>
                </label>
                <label class="field"
                  ><span>Sort by</span>
                  <select id="library-sort">
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                    <option value="name">Filename</option>
                    <option value="largest">Largest first</option>
                  </select>
                </label>
              </div>
            </details>
          </div>
          <div id="active-filters" class="active-filters"></div>
          <div class="listing-tools">
            <span class="status" id="library-count" aria-live="polite"></span>
            <button
              class="link-button"
              type="button"
              id="toggle-selection"
              aria-pressed="false"
              hidden
            >
              Select
            </button>
          </div>
          <div class="bulk-bar hidden" id="bulk-bar">
            <span class="bulk-count" id="bulk-count"></span
            ><label class="field"
              ><span>Expiry</span
              ><select id="bulk-expiry">
                <option value="permanent">Never</option>
                <option value="1h">1 hour</option>
                <option value="1d">1 day</option>
                <option value="2d">48 hours</option>
                <option value="7d">7 days</option>
                <option value="30d">30 days</option>
              </select></label
            ><label class="field"
              ><span>Collection</span
              ><select id="bulk-collection"></select></label
            ><button id="bulk-set-expiry">Set expiry</button
            ><button id="bulk-add-collection">Add to collection</button
            ><button class="danger" id="bulk-delete">Delete</button
            ><button class="link-button" id="bulk-clear">
              Clear selection
            </button>
          </div>
          <div
            class="files-index dashboard-panel dashboard-popovers"
            id="file-list"
          >
            <LoadingSkeleton
              class="library-list-skeleton"
              layout="cards"
              label="Loading files…"
            />
          </div>
          <div class="load-more">
            <button class="link-button hidden" id="load-more">Show more</button>
          </div>
          <footer class="files-footer">
            <p id="storage-text">Checking storage…</p>
            <button class="link-button" id="refresh">Refresh</button>
          </footer>
        </section>
        <section
          class="section dashboard-panel dashboard-inset dashboard-popovers"
          id="upload"
          :hidden="view !== 'upload'"
        >
          <div class="section-head">
            <h2 tabindex="-1">Upload</h2>
            <p>HEIC and HEIF are converted to JPEG</p>
          </div>
          <label class="drop" id="drop-zone">
            <input id="file" type="file" multiple />
            <strong>Choose or drop files</strong>
            <span
              >Paste from clipboard or browse · Up to
              <span id="upload-limit">2 GB</span> per file</span
            >
          </label>
          <div class="selection hidden" id="selection">
            <div class="selection-head">
              <strong id="selection-count"></strong
              ><span class="status" id="selection-total"></span>
            </div>
            <div class="selection-grid" id="selection-grid"></div>
          </div>
          <div class="multi-choice hidden" id="multi-choice">
            <div class="options">
              <label class="field"
                ><span>How should these be shared?</span
                ><select id="multi-mode">
                  <option value="" selected disabled>
                    Choose link format…
                  </option>
                  <option value="individual">A URL for each file</option>
                  <option value="bundle">One collection URL</option>
                </select></label
              ><label class="field hidden" id="bundle-name-wrap"
                ><span>Collection name</span
                ><input
                  id="bundle-name"
                  maxlength="100"
                  placeholder="Weekend photos"
              /></label>
            </div>
          </div>
          <div class="options">
            <label class="field"
              ><span>Visibility</span
              ><select id="visibility">
                <option value="public">Public, unlisted</option>
                <option value="protected">Password protected</option>
                <option value="private" selected>Only your account</option>
              </select></label
            >
            <label class="field"
              ><span>Expires</span
              ><select id="expiry">
                <option value="permanent">Never</option>
                <option value="1h">After 1 hour</option>
                <option value="1d">After 24 hours</option>
                <option value="2d">After 48 hours</option>
                <option value="7d">After 7 days</option>
                <option value="30d">After 30 days</option>
              </select></label
            >
            <label class="field hidden" id="access-password-wrap"
              ><span>Viewer password</span
              ><input
                id="access-password"
                type="password"
                minlength="10"
                autocomplete="new-password"
            /></label>
          </div>
          <details class="media-options hidden" id="file-options">
            <summary>File options</summary>
            <label class="check hidden" id="transcode-option"
              ><input id="transcode" type="checkbox" /> Convert to MP4 for
              broader playback support</label
            >
            <label class="check"
              ><input id="keep-location" type="checkbox" /> Keep location
              metadata</label
            >
            <p>GPS coordinates and place names are removed by default.</p>
          </details>
          <div class="actions">
            <button class="dashboard-primary" id="upload-button" disabled>
              Upload selected</button
            ><button id="cancel-button" class="hidden">Cancel</button
            ><span class="status" id="upload-status" aria-live="polite"
              >No files selected</span
            >
          </div>
          <div class="progress hidden" id="progress"><span></span></div>
          <div class="result hidden" id="result"></div>
        </section>

        <section
          class="section dashboard-panel dashboard-inset dashboard-popovers"
          id="collections"
          :hidden="view !== 'collections'"
        >
          <div class="section-head">
            <h2 tabindex="-1">Collections</h2>
            <p>Add or remove items without deleting files</p>
          </div>
          <form class="compact-form" id="bundle-form">
            <label class="field"
              ><span>New empty collection</span
              ><input
                id="new-bundle-name"
                maxlength="100"
                placeholder="Project references"
                required /></label
            ><button>Create collection</button>
          </form>
          <div class="bundles" id="bundle-list">
            <LoadingSkeleton
              class="library-list-skeleton"
              label="Loading collections…"
            />
          </div>
        </section>

        <section
          class="section dashboard-panel dashboard-inset dashboard-popovers"
          id="links"
          :hidden="view !== 'links'"
        >
          <div class="section-head">
            <h2 tabindex="-1">Short links</h2>
            <p>Public redirects owned by your account</p>
          </div>
          <form class="short-form" id="short-form">
            <label class="field"
              ><span>Destination URL</span
              ><input
                id="short-target"
                type="url"
                maxlength="2048"
                placeholder="https://example.com/page"
                required /></label
            ><label class="field"
              ><span>Custom slug</span
              ><input
                id="short-slug"
                maxlength="64"
                pattern="[A-Za-z0-9_-]{3,64}"
                placeholder="random" /></label
            ><label class="field"
              ><span>Expires</span
              ><select id="short-expiry">
                <option value="permanent">Never</option>
                <option value="1h">1 hour</option>
                <option value="1d">1 day</option>
                <option value="7d">7 days</option>
                <option value="30d">30 days</option>
              </select></label
            ><button>Create link</button>
          </form>
          <p class="status" id="short-status" aria-live="polite"></p>
          <div class="short-links" id="short-list">
            <LoadingSkeleton
              class="library-list-skeleton"
              label="Loading short links…"
            />
          </div>
        </section>
      </div>
    </main>
    <div class="toast hidden" id="toast" role="status"></div>
    <dialog
      class="site-dialog qr-dialog"
      id="qr-dialog"
      aria-labelledby="qr-title"
    >
      <div class="qr-head">
        <h2 id="qr-title">QR code</h2>
        <button id="qr-close" aria-label="Close">
          <AppIcon name="close" />
        </button>
      </div>
      <img class="qr-image" id="qr-image" alt="" /><strong id="qr-name"></strong
      ><a class="result-url" id="qr-url" target="_blank" rel="noopener"></a>
      <div class="toolbar">
        <button id="qr-copy">Copy link</button
        ><a id="qr-download">Download PNG</a>
      </div>
    </dialog>
  </div>
</template>
