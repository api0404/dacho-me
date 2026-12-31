import { errorMessage } from "../../shared/errorMessage.ts";
import {
  inject,
  provide,
  reactive,
  ref,
  shallowRef,
  type InjectionKey,
} from "vue";
import { apiJson } from "../../shared/api";
import { signInUrl } from "../../shared/session";
import type {
  CollectionRecord,
  FileRecord,
  ShortLinkRecord,
} from "../../shared/types";

interface Storage {
  used: number;
  quota: number;
  free: number;
  minimumFree: number;
}
interface FilesResponse {
  files: FileRecord[];
  total: number;
  hasMore: boolean;
  storage: Storage;
}
export type QrKind = "file" | "collection" | "link";
export interface QrItem {
  id: string;
  name: string;
  url: string;
}
export const failure = (error: unknown) =>
  errorMessage(error, "Could not update Files.");
export const send = <T>(path: string, method: string, body?: object) =>
  apiJson<T>(path, {
    method,
    ...(body && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });

/** Records that the Files sections share, and the ways to load them. */
export function useLibraryStore(notify: (message: string) => void) {
  const filters = reactive({
    search: "",
    type: "all",
    visibility: "all",
    sort: "newest",
  });
  const files = shallowRef<FileRecord[]>(),
    total = ref(0),
    hasMore = ref(false),
    loading = ref(false),
    filesError = ref(""),
    storage = shallowRef<Storage>();
  const bundles = shallowRef<CollectionRecord[]>(),
    bundlesError = ref("");
  const links = shallowRef<ShortLinkRecord[]>(),
    linksError = ref("");
  const selected = ref(new Set<string>());
  let disposed = false,
    reloadPending = false;

  async function loadFiles(reset = true): Promise<void> {
    if (loading.value) {
      reloadPending ||= reset;
      return;
    }
    loading.value = true;
    try {
      const shown = reset ? [] : (files.value ?? []);
      const data = await apiJson<FilesResponse>(
        "/files?" +
          new URLSearchParams({
            offset: String(shown.length),
            limit: "24",
            q: filters.search,
            type: filters.type,
            visibility: filters.visibility,
            sort: filters.sort,
          }),
      );
      if (disposed || reloadPending) return;
      if (reset) selected.value.clear();
      files.value = [...shown, ...data.files];
      total.value = data.total;
      hasMore.value = data.hasMore;
      storage.value = data.storage;
      filesError.value = "";
    } catch (error) {
      if (disposed) return;
      const message = failure(error);
      if (message.includes("Sign in")) location.replace(signInUrl(true));
      else if (reset) {
        selected.value.clear();
        files.value = undefined;
        hasMore.value = false;
        filesError.value = message;
      } else notify(message);
    } finally {
      loading.value = false;
      if (reloadPending && !disposed) {
        reloadPending = false;
        void loadFiles();
      }
    }
  }
  async function loadBundles() {
    try {
      const data = await apiJson<{ bundles: CollectionRecord[] }>("/bundles");
      bundles.value = data.bundles;
      bundlesError.value = "";
    } catch (error) {
      bundlesError.value = failure(error);
    }
  }
  async function loadLinks() {
    try {
      const data = await apiJson<{ links: ShortLinkRecord[] }>("/links");
      links.value = data.links;
      linksError.value = "";
    } catch (error) {
      linksError.value = failure(error);
    }
  }
  return {
    filters,
    files,
    total,
    hasMore,
    loading,
    filesError,
    storage,
    selected,
    bundles,
    bundlesError,
    links,
    linksError,
    loadFiles,
    /** Files and the collections that contain them. */
    async reload() {
      await Promise.all([loadFiles(), loadBundles()]);
    },
    loadBundles,
    loadLinks,
    dispose() {
      disposed = true;
    },
  };
}

export interface LibraryContext {
  store: ReturnType<typeof useLibraryStore>;
  toast: (message: string) => void;
  /** Copies and confirms; reports a failure unless a fallback is given. */
  copy: (text: string, fallback?: () => void) => Promise<void>;
  showQr: (kind: QrKind, item: QrItem) => void;
  /** Runs a change and reports a failure. Resolves to false if it failed. */
  change: (work: () => Promise<unknown>) => Promise<boolean>;
}
const key: InjectionKey<LibraryContext> = Symbol("library");
export function provideLibrary(context: Omit<LibraryContext, "change">) {
  const library: LibraryContext = {
    ...context,
    async change(work) {
      try {
        await work();
        return true;
      } catch (error) {
        context.toast(failure(error));
        return false;
      }
    },
  };
  provide(key, library);
  return library;
}
export function useLibrary() {
  const library = inject(key);
  if (!library) throw new Error("Files sections need the Files page.");
  return library;
}
