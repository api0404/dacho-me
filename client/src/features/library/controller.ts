import { required, failure } from "./context";
import { mountCollections } from "./collections";
import { mountShortLinks } from "./short-links";
import { inlineImageTypes, inlineVideoTypes, isHeicFile, isVideoFile, canConvertVideo, fileKind, formatBytes, escapeHtml, markupFor } from "./presentation";
import type { FileRecord, CollectionRecord, ShortLinkRecord } from "../../shared/types";
import { ResumableUpload, type UploadOptions } from "./resumable-upload";
import { bindLibraryElements, requireElement } from "./elements";
import { iconMarkup } from "../../shared/icons";
import { convertHeic } from "./upload-api";
import { toast as appToast } from "../../shared/mobile/toast";
import { mobile } from "../../shared/mobile/runtime";
import { apiJson, pendingMutations } from "../../shared/api";
import { signInUrl } from "../../shared/session";

interface FilesResponse {files:FileRecord[];total:number;hasMore:boolean;storage:{used:number;quota:number;free:number;minimumFree:number}}

interface LibraryController {
  start(isAdmin: boolean, userId: string): void;
  refresh(view: "library" | "collections" | "links" | "upload"): Promise<void>;
  openLinks(): void;
  toast(message: string): void;
  dispose(): void;
}

export function mountLibrary(root: HTMLElement): LibraryController {
      const events = new AbortController();
      const $ = bindLibraryElements(root);
      const uploader = new ResumableUpload();
      const state = {
        files: [] as FileRecord[],
        fileTotal: 0,
        filesLoading: false,
        bundles: [] as CollectionRecord[],
        links: [] as ShortLinkRecord[],
        selected: [] as File[],
        mutedVideos: new Set<File>(),
        selectedLibrary: new Set<string>(),
        previewUrls: new Map<File,string>(),
        startedAt: 0,
      };
      let toastTimer: ReturnType<typeof setTimeout> | undefined;
      const toast = (text: string) => {
        if (mobile.value) { appToast(text); return; }
        const element = $("#toast");
        element.textContent = text;
        element.classList.remove("hidden");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => element.classList.add("hidden"), 1800);
      };
      const copy = async (text: string) => {
        await navigator.clipboard.writeText(text);
        toast("Copied");
      };
      const showQr = (kind: "file" | "collection" | "link", item: {id:string;name:string;url:string}) => {
        const dialog = $("#qr-dialog"),
          source = `/api/qr/${kind}/${item.id}`;
        $("#qr-image").src = source;
        $("#qr-image").alt = `QR code for ${item.name}`;
        $("#qr-name").textContent = item.name;
        $("#qr-url").textContent = item.url;
        $("#qr-url").href = item.url;
        $("#qr-download").href = `${source}?download=1`;
        $("#qr-copy").onclick = () => copy(item.url);
        dialog.showModal();
      };
      $("#qr-close").addEventListener("click", () => $("#qr-dialog").close(), {signal:events.signal});
      $("#qr-dialog").addEventListener("click", (event) => {
        if (event.target === $("#qr-dialog")) $("#qr-dialog").close();
      }, {signal:events.signal});
      const api = apiJson;
      const redirectToSignIn = () => location.replace(signInUrl(true));
      let linksRequested = false;

      const renderSelection = () => {
        const selection = $("#selection"),
          grid = $("#selection-grid");
        const nextPreviewUrls = new Map<File,string>();
        selection.classList.toggle("hidden", !state.selected.length);
        $("#multi-choice").classList.toggle(
          "hidden",
          state.selected.length < 2,
        );
        const hasConvertibleVideo = state.selected.some(canConvertVideo),
          fileOptions = $("#file-options");
        fileOptions.classList.toggle("hidden", !state.selected.length);
        $("#transcode-option").classList.toggle("hidden", !hasConvertibleVideo);
        if (!hasConvertibleVideo) $("#transcode").checked = false;
        if (!state.selected.length) {
          fileOptions.open = false;
          $("#keep-location").checked = false;
        }
        $("#selection-count").textContent =
          `${state.selected.length} file${state.selected.length === 1 ? "" : "s"} ready`;
        $("#selection-total").textContent = formatBytes(
          state.selected.reduce((sum, file) => sum + file.size, 0),
        );
        grid.innerHTML = state.selected
          .map((file, index) => {
            let media;
            if (
              inlineImageTypes.has(file.type) ||
              inlineVideoTypes.has(file.type)
            ) {
              const source =
                state.previewUrls.get(file) || URL.createObjectURL(file);
              nextPreviewUrls.set(file, source);
              media = inlineVideoTypes.has(file.type)
                ? `<video controls muted playsinline preload="metadata" src="${source}"></video>`
                : `<img src="${source}" alt="">`;
            } else
              media = `<span class="file-kind">${escapeHtml(fileKind(file))}</span>`;
            const mute = isVideoFile(file)
              ? `<label class="selected-audio"><input type="checkbox" data-mute="${index}"${state.mutedVideos.has(file) ? " checked" : ""}> Upload without sound</label>`
              : "";
            return `<article class="selected-card"><div class="selected-media">${media}</div><span class="selected-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span><span class="selected-meta">${escapeHtml(file.type || "file")} · ${formatBytes(file.size)}</span>${mute}<button class="remove-file" data-remove="${index}" aria-label="Remove ${escapeHtml(file.name)}">${iconMarkup("close", 16)}</button></article>`;
          })
          .join("");
        for (const [file, source] of state.previewUrls)
          if (!nextPreviewUrls.has(file))
            setTimeout(() => URL.revokeObjectURL(source), 0);
        state.previewUrls = nextPreviewUrls;
        grid.querySelectorAll<HTMLInputElement>("[data-mute]").forEach(
          (input) =>
            (input.onchange = () => {
              const file = state.selected[Number(input.dataset.mute)];
              if (input.checked) state.mutedVideos.add(file);
              else state.mutedVideos.delete(file);
            }),
        );
        grid.querySelectorAll<HTMLElement>("[data-remove]").forEach(
          (button) =>
            (button.onclick = (event) => {
              event.preventDefault();
              const [removed] = state.selected.splice(
                Number(button.dataset.remove),
                1,
              );
              state.mutedVideos.delete(removed);
              renderSelection();
              $("#upload-button").disabled = !state.selected.length;
              $("#upload-status").textContent = state.selected.length
                ? `${state.selected.length} selected · ${formatBytes(state.selected.reduce((sum, file) => sum + file.size, 0))}`
                : "No files selected";
            }),
        );
      };
      const setSelected = (files: Iterable<File>) => {
        const wasMultiple = state.selected.length > 1;
        state.selected = [...files].filter((file) => file.size > 0);
        for (const file of [...state.mutedVideos])
          if (!state.selected.includes(file)) state.mutedVideos.delete(file);
        if (state.selected.length > 1 && !wasMultiple) {
          $("#multi-mode").value = "";
          $("#bundle-name-wrap").classList.add("hidden");
        }
        renderSelection();
        $("#upload-button").disabled = !state.selected.length;
        $("#upload-status").textContent = state.selected.length
          ? `${state.selected.length} selected · ${formatBytes(state.selected.reduce((sum, file) => sum + file.size, 0))}`
          : "No files selected";
      };
      const addSelected = (files: Iterable<File>) => setSelected([...state.selected, ...files]);
      const convertHeicFile = async (file: File) => {
        if (!isHeicFile(file)) return file;
        $("#upload-status").textContent = `Converting ${file.name} to JPEG…`;
        return convertHeic(file);
      };
      const prepareFiles = async (files: Iterable<File>, { append = false } = {}) => {
        try {
          const converted = [];
          for (const file of [...files].filter((file) => file.size > 0))
            converted.push(await convertHeicFile(file));
          if (append) addSelected(converted);
          else setSelected(converted);
        } catch (error) {
          $("#upload-status").textContent = failure(error);
          toast(failure(error));
        }
      };
      $("#file").addEventListener("change", (event) =>
        prepareFiles($("#file").files ?? []), {signal:events.signal});
      const zone = $("#drop-zone");
      for (const name of ["dragenter", "dragover"]) {
        zone.addEventListener(name, (event) => {
          event.preventDefault();
          zone.classList.add("drag");
        }, {signal:events.signal});
      }
      for (const name of ["dragleave", "drop"]) {
        zone.addEventListener(name, (event) => {
          event.preventDefault();
          zone.classList.remove("drag");
        }, {signal:events.signal});
      }
      zone.addEventListener("drop", (event) =>
        prepareFiles(event.dataTransfer?.files ?? [], { append: true }), {signal:events.signal});
      document.addEventListener("paste", (event) => {
        if (location.pathname.replace(/\/$/, "") !== "/files") return;
        const files = [...(event.clipboardData?.files ?? [])];
        if (files.length) {
          prepareFiles(files, { append: true });
          location.hash = "upload";
        }
      }, { signal: events.signal });
      $("#visibility").addEventListener("change", () =>
        $("#access-password-wrap").classList.toggle(
          "hidden",
          $("#visibility").value !== "protected",
        ), {signal:events.signal});
      $("#multi-mode").addEventListener("change", () =>
        $("#bundle-name-wrap").classList.toggle(
          "hidden",
          $("#multi-mode").value !== "bundle",
        ), {signal:events.signal});

      const uploadFile = (file: File, fileIndex: number, options: UploadOptions) => {
        const totalBytes = state.selected.reduce((sum, item) => sum + item.size, 0);
        const priorBytes = state.selected.slice(0,fileIndex).reduce((sum,item) => sum+item.size,0);
        return uploader.upload(file, options, (offset) => {
          const sent=priorBytes+offset, overall=sent/totalBytes*100;
          const speed=sent/Math.max(.1,(performance.now()-state.startedAt)/1000);
          const eta=speed?Math.max(0,(totalBytes-sent)/speed):0;
          $("#progress span").style.width=`${overall}%`;
          $("#upload-status").textContent=`${file.name} · ${Math.round(overall)}% · ${formatBytes(speed)}/s · ${Math.ceil(eta)}s left`;
        }, attempt => { $("#upload-status").textContent=`Connection interrupted · retry ${attempt}/3`; });
      };
      const showResults = (files: FileRecord[]) => {
        const result = $("#result");
        const first = files[0];
        const media = !first.previewable
          ? ""
          : first.mime.startsWith("video/")
            ? `<video class="result-media" controls playsinline poster="${first.posterUrl || ""}" src="${first.mediaUrl}"></video>`
            : `<img class="result-media" src="${first.mediaUrl}" alt="">`;
        const links = files
          .map(
            (file) =>
              `<div class="result-link-row"><a class="result-url" href="${file.url}" target="_blank" rel="noopener">${escapeHtml(file.name)} - ${escapeHtml(file.url)}</a><button data-qr-result="${file.id}">QR</button></div>`,
          )
          .join("");
        result.innerHTML = `${media}${links}<div class="toolbar"><button data-copy-all>Copy ${files.length === 1 ? "URL" : "all URLs"}</button><button data-copy-markdown>Markdown</button><button data-copy-html>HTML</button><button data-copy-bbcode>BBCode</button><button data-open>Open first</button><button data-view>View details</button></div>`;
        result.classList.remove("hidden");
        const urls = files.map((file) => file.url).join("\n");
        result.querySelectorAll<HTMLElement>("[data-qr-result]").forEach(
          (button) =>
            (button.onclick = () =>
              showQr(
                "file",
                required(files.find((file) => file.id === button.dataset.qrResult)),
              )),
        );
        requireElement<HTMLElement>(result, "[data-copy-all]").onclick = () => copy(urls);
        requireElement<HTMLElement>(result, "[data-copy-markdown]").onclick = () =>
          copy(markupFor(files, "markdown"));
        requireElement<HTMLElement>(result, "[data-copy-html]").onclick = () =>
          copy(markupFor(files, "html"));
        requireElement<HTMLElement>(result, "[data-copy-bbcode]").onclick = () =>
          copy(markupFor(files, "bbcode"));
        requireElement<HTMLElement>(result, "[data-open]").onclick = () =>
          open(first.url, "_blank", "noopener");
        requireElement<HTMLElement>(result, "[data-view]").onclick = () =>
          open(first.viewUrl, "_blank", "noopener");
        copy(urls).catch(() => {});
      };
      const showBundleResult = (bundle: CollectionRecord) => {
        const result = $("#result");
        result.innerHTML = `<h2>${escapeHtml(bundle.name)}</h2><p>${bundle.files.length} files in one shareable collection</p><a class="result-url" href="${bundle.url}" target="_blank" rel="noopener">${escapeHtml(bundle.url)}</a><div class="toolbar"><button data-copy-bundle>Copy collection URL</button><button data-qr-bundle>QR</button><button data-open-bundle>Open collection</button><a href="${bundle.downloadUrl}">Download ZIP</a></div>`;
        result.classList.remove("hidden");
        requireElement<HTMLElement>(result, "[data-copy-bundle]").onclick = () =>
          copy(bundle.url);
        requireElement<HTMLElement>(result, "[data-qr-bundle]").onclick = () =>
          showQr("collection", bundle);
        requireElement<HTMLElement>(result, "[data-open-bundle]").onclick = () =>
          open(bundle.url, "_blank", "noopener");
        copy(bundle.url).catch(() => {});
      };
      $("#upload-button").addEventListener("click", async () => {
        if (!state.selected.length) return;
        if (state.selected.length > 1 && !$("#multi-mode").value) {
          toast("Choose separate URLs or one collection");
          return;
        }
        const bundleMode =
          state.selected.length > 1 && $("#multi-mode").value === "bundle";
        if (bundleMode && !$("#bundle-name").value.trim()) {
          toast("Name the collection");
          return;
        }
        if (
          $("#visibility").value === "protected" &&
          $("#access-password").value.length < 10
        ) {
          toast("Viewer password needs 10 characters");
          return;
        }
        pendingMutations.value++;
        uploader.reset();
        state.startedAt = performance.now();
        $("#cancel-button").classList.remove("hidden");
        $("#upload-button").disabled = true;
        $("#progress").classList.remove("hidden");
        try {
          const uploaded: FileRecord[] = [];
          const options = {
            visibility: bundleMode ? "private" : $("#visibility").value,
            expiry: $("#expiry").value,
            password: bundleMode ? "" : $("#access-password").value,
            transcode: $("#transcode").checked,
            keepLocation: $("#keep-location").checked,
          };
          for (let index = 0; index < state.selected.length; index++) {
            const file = state.selected[index];
            uploaded.push(
              await uploadFile(file, index, {
                ...options,
                muteAudio: state.mutedVideos.has(file),
              }),
            );
          }
          $("#progress span").style.width = "100%";
          $("#upload-status").textContent =
            `Uploaded ${state.selected.length} file${state.selected.length === 1 ? "" : "s"}`;
          if (bundleMode) {
            const data = await api<{bundle:CollectionRecord}>("/bundles", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                name: $("#bundle-name").value,
                visibility: $("#visibility").value,
                expiry: $("#expiry").value,
                password: $("#access-password").value,
                fileIds: uploaded.map((file) => file.id),
              }),
            });
            showBundleResult(data.bundle);
          } else showResults(uploaded);
          setSelected([]);
          $("#file").value = "";
          await loadFiles();
        } catch (error) {
          $("#upload-status").textContent =
            error instanceof Error && error.name === "AbortError"
              ? "Upload paused - select the same file to resume"
              : failure(error);
        } finally {
          pendingMutations.value--;
          $("#cancel-button").classList.add("hidden");
          $("#upload-button").disabled = !state.selected.length;

        }
      });
      $("#cancel-button").addEventListener("click", () => {
        uploader.cancel();
      }, {signal:events.signal});

      const filters = [
        ["#library-type", "all", "Type"],
        ["#library-visibility", "all", "Visibility"],
        ["#library-sort", "newest", "Sort"],
      ] as const;
      function renderFilters() {
        $("#active-filters").replaceChildren(...filters.flatMap(([selector, initial, label]) => {
          const control = $(selector);
          if (control.value === initial) return [];
          const clear = document.createElement("button");
          const text = label + ": " + control.selectedOptions[0].textContent;
          clear.type = "button";
          clear.textContent = text;
          clear.insertAdjacentHTML("beforeend", iconMarkup("close", 14));
          clear.setAttribute("aria-label", "Clear " + text);
          clear.onclick = () => {
            control.value = initial;
            void loadFiles();
            $("#library-filters summary").focus();
          };
          return [clear];
        }));
      }

      const filterMenu = $("#library-filters");
      document.addEventListener("pointerdown", (event) => {
        if (filterMenu.open && !filterMenu.contains(event.target instanceof Node ? event.target : null)) filterMenu.open = false;
        for (const menu of $("#file-list").querySelectorAll<HTMLDetailsElement>("details[open]")) {
          if (!menu.contains(event.target instanceof Node ? event.target : null)) menu.open = false;
        }
      }, { signal: events.signal });
      filterMenu.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && filterMenu.open) {
          filterMenu.open = false;
          requireElement<HTMLElement>(filterMenu, "summary").focus();
        }
      }, {signal:events.signal});

      let selecting = false;
      function updateSelection() {
        const count = state.selectedLibrary.size;
        $("#bulk-bar").classList.toggle("hidden", !count);
        $("#bulk-count").textContent = count + " selected";
      }
      const renderFiles = (hasMore: boolean) => {
        const list = $("#file-list");
        $("#library-count").textContent = state.fileTotal
          ? `${state.files.length} of ${state.fileTotal}`
          : "";
        $("#load-more").classList.toggle("hidden", !hasMore);
        $("#toggle-selection").hidden = !state.files.length;
        updateSelection();
        if (!state.files.length) {
          const filtered = $("#library-search").value.trim() ||
            filters.slice(0, 2).some(([selector, initial]) => $(selector).value !== initial);
          list.innerHTML = `<p class="empty">${filtered ? "No matching files." : "No uploads yet."}</p>`;
          return;
        }
        list.innerHTML = state.files.map((file) => {
          const checked = state.selectedLibrary.has(file.id);
          const name = escapeHtml(file.name);
          const kind = escapeHtml(fileKind(file));
          const previewUrl = file.previewable && file.mime.startsWith("image/")
            ? file.mediaUrl
            : file.posterUrl;
          const preview = previewUrl
            ? `<img loading="lazy" src="${escapeHtml(previewUrl)}" alt="">`
            : iconMarkup("file", 22);
          const expiry = file.expiresAt
            ? " · expires " + new Date(file.expiresAt).toLocaleString()
            : "";
          const checkbox = selecting
            ? `<input class="file-checkbox" type="checkbox" aria-label="Select ${name}"${checked ? " checked" : ""}>`
            : "";
          return `<article class="file-row${selecting ? " selectable" : ""}${checked ? " selected" : ""}">
            ${checkbox}
            <a class="file-primary" href="${escapeHtml(file.viewUrl)}" target="_blank" rel="noopener">
              <span class="file-preview" aria-hidden="true">${preview}</span>
              <span class="file-text"><span class="file-name" title="${name}">${name}</span>
                <span class="file-meta">${kind.toUpperCase()} · ${formatBytes(file.size)} · ${escapeHtml(file.visibility + expiry)}</span>
              </span>
            </a>
            <details class="file-menu"><summary aria-label="Actions for ${name}">${iconMarkup("more", 20)}</summary>
              <div class="file-menu-actions">
                <button data-copy>Copy link</button>
                <button data-qr>QR code</button>
                <a href="${escapeHtml(file.downloadUrl)}" target="_blank" rel="noopener">Download</a>
                <button class="danger" data-delete>Delete</button>
              </div>
            </details>
          </article>`;
        }).join("");
        [...list.children].forEach((row, index) => {
          const file = state.files[index];
          const checkbox = row.querySelector("input");
          if (checkbox) checkbox.onchange = () => {
            if (checkbox.checked) state.selectedLibrary.add(file.id);
            else state.selectedLibrary.delete(file.id);
            row.classList.toggle("selected", checkbox.checked);
            updateSelection();
          };
          const menu = requireElement<HTMLDetailsElement>(row, "details");
          const closeMenu = () => {
            menu.open = false;
            requireElement<HTMLElement>(menu, "summary").focus();
          };
          requireElement<HTMLElement>(menu, "summary").addEventListener("click", () => {
            list.querySelectorAll<HTMLDetailsElement>("details[open]").forEach((other) => {
              if (other !== menu) other.open = false;
            });
          }, {signal:events.signal});
          menu.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && menu.open) closeMenu();
          }, {signal:events.signal});
          requireElement<HTMLElement>(row, "[data-copy]").onclick = () => {
            closeMenu();
            copy(file.url).catch((error) => toast(failure(error)));
          };
          requireElement<HTMLElement>(row, "[data-qr]").onclick = () => {
            closeMenu();
            showQr("file", file);
          };
          requireElement<HTMLElement>(row, ".file-menu-actions a").onclick = closeMenu;
          requireElement<HTMLElement>(row, "[data-delete]").onclick = async () => {
            closeMenu();
            if (!confirm(`Delete ${file.name}? This cannot be undone.`)) return;
            try {
              await api(`/files/${file.id}`, { method: "DELETE" });
              await loadFiles();
            } catch (error) {
              toast(failure(error));
            }
          };
        });
      };
      $("#toggle-selection").onclick = (event) => {
        selecting = !selecting;
        if (!selecting) state.selectedLibrary.clear();
        $("#toggle-selection").setAttribute("aria-pressed", String(selecting));
        renderFiles(state.files.length < state.fileTotal);
      };
      let refreshPending = false;
      let filesLoaded = false;
      let bundlesLoaded = false;
      const context={$,state,toast,copy,showQr,signal:events.signal};
      const {loadBundles,renderBundles}=mountCollections(context,()=>{bundlesLoaded=true;});
      const {loadLinks}=mountShortLinks(context);
      async function loadFiles(reset = true) {
        renderFilters();
        if (state.filesLoading) {
          refreshPending ||= reset;
          return;
        }
        state.filesLoading = true;
        const more = $("#load-more");
        more.disabled = true;
        try {
          if (reset) {
            state.files = [];
            state.selectedLibrary.clear();
          }
          const parameters = new URLSearchParams({
            offset: String(state.files.length),
            limit: "24",
            q: $("#library-search").value,
            type: $("#library-type").value,
            visibility: $("#library-visibility").value,
            sort: $("#library-sort").value,
          });
          const data = await api<FilesResponse>(`/files?${parameters}`);
          if (events.signal.aborted || refreshPending) return;
          state.files = [...state.files, ...data.files];
          state.fileTotal = data.total;
          const used = data.storage.used,
            quota = data.storage.quota;
          $("#storage-warning").hidden =
            data.storage.free >= data.storage.minimumFree && !(quota > 0 && used / quota >= 0.9);
          $("#storage-text").textContent =
            `${formatBytes(used)} used of ${formatBytes(quota)} · ${formatBytes(data.storage.free)} free on server`;
          renderFiles(data.hasMore);
          if (filesLoaded) void loadBundles();
          else if (bundlesLoaded) renderBundles();
          filesLoaded = true;
        } catch (error) {
          if (events.signal.aborted) return;
          if (failure(error).includes("Sign in")) redirectToSignIn();
          else
            $("#file-list").innerHTML =
              `<p class="empty">${escapeHtml(failure(error))}</p>`;
        } finally {
          state.filesLoading = false;
          more.disabled = false;
          if (refreshPending && !events.signal.aborted) {
            refreshPending = false;
            void loadFiles();
          }
        }
      }
      $("#refresh").addEventListener("click", () => loadFiles(true), {signal:events.signal});
      $("#load-more").addEventListener("click", () => loadFiles(false), {signal:events.signal});
      let searchTimer: ReturnType<typeof setTimeout> | undefined;
      $("#library-search").addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => loadFiles(true), 250);
      }, {signal:events.signal});
      for (const [selector] of filters)
        $(selector).addEventListener("change", () => loadFiles(true), {signal:events.signal});
      $("#bulk-clear").addEventListener("click", () => {
        state.selectedLibrary.clear();
        renderFiles(state.files.length < state.fileTotal);
      }, {signal:events.signal});
      $("#bulk-set-expiry").addEventListener("click", async () => {
        await api("/files", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ids: [...state.selectedLibrary],
            expiry: $("#bulk-expiry").value,
          }),
        });
        toast("Expiry updated");
        loadFiles(true);
      }, {signal:events.signal});
      $("#bulk-add-collection").addEventListener("click", async () => {
        const bundle = required(state.bundles.find(
          (item) => item.id === $("#bulk-collection").value,
        ));
        if (!bundle) return toast("Create a collection first");
        const selected = state.files.filter((file) =>
          state.selectedLibrary.has(file.id),
        );
        const confirmExposure =
          bundle.visibility !== "public" ||
          selected.every((file) => file.visibility === "public") ||
          confirm(
            "This makes non-public files accessible through the public collection. Continue?",
          );
        if (!confirmExposure) return;
        for (const file of selected)
          await api(`/bundles/${bundle.id}/files`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileId: file.id, confirmExposure: true }),
          });
        toast("Added to collection");
        loadBundles();
      }, {signal:events.signal});
      $("#bulk-delete").addEventListener("click", async () => {
        const selected = [...state.selectedLibrary];
        if (
          !confirm(
            `Delete ${selected.length} selected file${selected.length === 1 ? "" : "s"}? This cannot be undone.`,
          )
        )
          return;
        for (const id of selected)
          await api(`/files/${id}`, { method: "DELETE" });
        toast("Files deleted");
        loadFiles(true);
      }, {signal:events.signal});


      return {
        start(isAdmin: boolean, userId: string) {
          uploader.owner = userId;
          if (isAdmin) {
            $("#upload-limit").textContent = "10 GB";
            $("#expiry").value = "2d";
          }
          void loadFiles();
          void loadBundles();
        },
        refresh(view: "library" | "collections" | "links" | "upload") {
          if (view === "collections") return loadBundles();
          if (view === "links") return loadLinks();
          return loadFiles();
        },
        openLinks() {
          if (linksRequested) return;
          linksRequested = true;
          void loadLinks();
        },
        toast,
        dispose() {
          events.abort();
          uploader.cancel();
          for (const source of state.previewUrls.values()) URL.revokeObjectURL(source);
          state.previewUrls.clear();
          clearTimeout(searchTimer);
          clearTimeout(toastTimer);
        },
      };
}
