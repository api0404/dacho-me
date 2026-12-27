<script setup lang="ts">
import { navigate } from "../../shared/navigation";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { mobile } from "../../shared/mobile/runtime";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { browserSession } from "../../shared/browserSession";
import { signInUrl } from "../../shared/session";
import { usePageRefresh } from "../../shared/pageRefresh";
import { useLocationHash } from "../../shared/useLocationHash";
import { toast as appToast } from "../../shared/mobile/toast";
import LibraryCollections from "./LibraryCollections.vue";
import LibraryFiles from "./LibraryFiles.vue";
import LibraryLinks from "./LibraryLinks.vue";
import LibraryQrDialog from "./LibraryQrDialog.vue";
import LibraryUpload from "./LibraryUpload.vue";
import { failure, provideLibrary, useLibraryStore } from "./library-store";
import "./library.css";
import "./files-layout.css";

const tabs = [
  { id: "library", label: "Library" },
  { id: "collections", label: "Collections" },
  { id: "links", label: "Short links" },
] as const;
const root = ref<HTMLElement>();
const user = ref<{ id: string; admin: boolean }>();
const signedIn = computed(() => !!user.value);
const sessionPending = ref(true);
const hash = useLocationHash();
const view = computed(() =>
  hash.value === "upload"
    ? "upload"
    : (tabs.find((tab) => tab.id === hash.value)?.id ?? "library"),
);
const toastText = ref("");
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(text: string) {
  if (mobile.value) {
    appToast(text);
    return;
  }
  toastText.value = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastText.value = ""), 1800);
}
const qrDialog = ref<InstanceType<typeof LibraryQrDialog>>();
const store = useLibraryStore(toast);
provideLibrary({
  store,
  toast,
  async copy(text, fallback) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied");
    } catch (error) {
      if (fallback) fallback();
      else toast(failure(error));
    }
  },
  showQr: (kind, item) => void qrDialog.value?.open(kind, item),
});

function openView(focus = false) {
  if (!signedIn.value) return;
  if (hash.value === "api-keys") {
    navigate("/more?settings=api-access", { replace: true });
    return;
  }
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
let mounted = true;
onMounted(async () => {
  try {
    const session = await browserSession();
    if (!mounted) return;
    if (!session?.user) {
      location.replace(signInUrl(true));
      return;
    }
    user.value = {
      id: session.user.id,
      admin: session.user.role === "admin",
    };
    openView();
  } catch (error) {
    if (mounted)
      toast(
        error instanceof Error
          ? error.message
          : "Could not check your session.",
      );
  } finally {
    sessionPending.value = false;
  }
});
usePageRefresh(
  () =>
    view.value === "collections"
      ? store.loadBundles()
      : view.value === "links"
        ? store.loadLinks()
        : store.reload(),
  () => signedIn.value && location.pathname.replace(/\/$/, "") === "/files",
);
onBeforeUnmount(() => {
  mounted = false;
  store.dispose();
  clearTimeout(toastTimer);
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
      <div v-if="user" id="library-app" class="page-body">
        <LibraryFiles :hidden="view !== 'library'" />
        <LibraryUpload
          :hidden="view !== 'upload'"
          :owner="user.id"
          :admin="user.admin"
        />
        <LibraryCollections :hidden="view !== 'collections'" />
        <LibraryLinks :hidden="view !== 'links'" :active="view === 'links'" />
      </div>
    </main>
    <div v-show="toastText" id="toast" class="toast" role="status">
      {{ toastText }}
    </div>
    <LibraryQrDialog ref="qrDialog" />
  </div>
</template>
