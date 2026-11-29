// @ts-nocheck -- behavior-preserving controller; API/domain contracts are typed separately.
import { apiJson } from "../../shared/api";
import { browserSession } from "../../shared/browserSession";
import { recoverBrowserSession, signInUrl } from "../../shared/session";

export function mountLibrary() {
      const $ = (selector) => document.querySelector(selector);
      const state = {
        files: [],
        fileTotal: 0,
        filesLoading: false,
        bundles: [],
        links: [],
        selected: [],
        mutedVideos: new Set(),
        selectedLibrary: new Set(),
        previewUrls: new Map(),
        xhr: null,
        cancelled: false,
      };
      const inlineImageTypes = new Set([
        "image/jpeg",
        "image/png",
        "image/gif",
        "image/webp",
        "image/avif",
      ]);
      const inlineVideoTypes = new Set([
        "video/mp4",
        "video/webm",
        "video/quicktime",
      ]);
      const convertibleVideoTypes = new Set([
        "video/webm",
        "video/quicktime",
        "video/x-matroska",
        "video/x-msvideo",
      ]);
      const heicTypes = new Set([
        "image/heic",
        "image/heif",
        "image/heic-sequence",
        "image/heif-sequence",
      ]);
      const isHeicFile = (file) =>
        heicTypes.has(file.type) || /\.(?:heic|heif)$/i.test(file.name || "");
      const isVideoFile = (file) =>
        file.type.startsWith("video/") ||
        /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name);
      const canConvertVideo = (file) =>
        convertibleVideoTypes.has(file.type) ||
        /\.(mov|webm|mkv|avi)$/i.test(file.name);
      const fileKind = (file) => {
        const dot = file.name.lastIndexOf(".");
        const extension = dot > 0 ? file.name.slice(dot + 1) : "";
        return (extension || (file.mime || file.type || "").split("/").pop() || "file").slice(0, 12);
      };
      const formatBytes = (bytes) =>
        bytes < 1024
          ? `${bytes} B`
          : bytes < 1048576
            ? `${(bytes / 1024).toFixed(1)} KB`
            : bytes < 1073741824
              ? `${(bytes / 1048576).toFixed(1)} MB`
              : `${(bytes / 1073741824).toFixed(1)} GB`;
      const escapeHtml = (value) =>
        String(value).replace(
          /[&<>"']/g,
          (character) =>
            ({
              "&": "&amp;",
              "<": "&lt;",
              ">": "&gt;",
              '"': "&quot;",
              "'": "&#39;",
            })[character],
        );
      const markupFor = (files, format) =>
        files
          .map((file) => {
            const image = file.mime.startsWith("image/") && file.previewable;
            if (format === "markdown")
              return image
                ? `![${file.name}](${file.url})`
                : `[${file.name}](${file.url})`;
            if (format === "html")
              return image
                ? `<img src="${escapeHtml(file.url)}" alt="${escapeHtml(file.name)}">`
                : `<a href="${escapeHtml(file.url)}">${escapeHtml(file.name)}</a>`;
            return image
              ? `[img]${file.url}[/img]`
              : `[url=${file.url}]${file.name}[/url]`;
          })
          .join("\n");
      const toast = (text) => {
        const element = $("#toast");
        element.textContent = text;
        element.classList.remove("hidden");
        clearTimeout(toast.timer);
        toast.timer = setTimeout(() => element.classList.add("hidden"), 1800);
      };
      const copy = async (text) => {
        await navigator.clipboard.writeText(text);
        toast("Copied");
      };
      const showQr = (kind, item) => {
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
      $("#qr-close").addEventListener("click", () => $("#qr-dialog").close());
      $("#qr-dialog").addEventListener("click", (event) => {
        if (event.target === $("#qr-dialog")) $("#qr-dialog").close();
      });
      const api = apiJson;
      const redirectToSignIn = () => location.replace(signInUrl(true));
      const events = new AbortController();
      const pages = ["library", "upload", "collections", "links"];
      let linksRequested = false;
      const showView = (focusHeading = false) => {
        const requested = location.hash.slice(1);
        if (requested === "api-keys") {
          location.replace("/account#integrations");
          return;
        }
        const view = pages.includes(requested) ? requested : "library";
        for (const page of pages) $(`#${page}`).hidden = page !== view;
        for (const link of $("#files-section-nav").querySelectorAll("a")) {
          if (link.hash === (view === "upload" ? "#library" : "#" + view)) {
            link.setAttribute("aria-current", "location");
          } else {
            link.removeAttribute("aria-current");
          }
        }
        if (view === "links" && !linksRequested) {
          linksRequested = true;
          void loadLinks();
        }
        if (focusHeading) {
          window.scrollTo(0, 0);
          $(`#${view} h2`).focus({ preventScroll: true });
        }
      };
      const setSignedIn = (signedIn) => {
        if (!signedIn) {
          redirectToSignIn();
          return;
        }
        $("#files-section-nav").hidden = false;
        $("#library-app").hidden = false;
        $(".files-upload-action").hidden = false;
        showView();
        window.addEventListener("hashchange", () => showView(true), { signal: events.signal });
        void loadFiles();
      };
      browserSession()
        .then((data) => {
          if (events.signal.aborted) return;
          if (data?.user?.role === "admin") {
            $("#upload-limit").textContent = "10 GB";
            $("#expiry").value = "2d";
          }
          setSignedIn(Boolean(data?.user));
        })
        .catch((error) => {
          if (!events.signal.aborted) toast(error.message || "Could not check your session.");
        });

      const renderSelection = () => {
        const selection = $("#selection"),
          grid = $("#selection-grid");
        const nextPreviewUrls = new Map();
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
            return `<article class="selected-card"><div class="selected-media">${media}</div><span class="selected-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span><span class="selected-meta">${escapeHtml(file.type || "file")} · ${formatBytes(file.size)}</span>${mute}<button class="remove-file" data-remove="${index}" aria-label="Remove ${escapeHtml(file.name)}">×</button></article>`;
          })
          .join("");
        for (const [file, source] of state.previewUrls)
          if (!nextPreviewUrls.has(file))
            setTimeout(() => URL.revokeObjectURL(source), 0);
        state.previewUrls = nextPreviewUrls;
        grid.querySelectorAll("[data-mute]").forEach(
          (input) =>
            (input.onchange = () => {
              const file = state.selected[Number(input.dataset.mute)];
              if (input.checked) state.mutedVideos.add(file);
              else state.mutedVideos.delete(file);
            }),
        );
        grid.querySelectorAll("[data-remove]").forEach(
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
      const setSelected = (files) => {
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
      const addSelected = (files) => setSelected([...state.selected, ...files]);
      const convertHeicFile = async (file) => {
        if (!isHeicFile(file)) return file;
        $("#upload-status").textContent = `Converting ${file.name} to JPEG…`;
        const response = await fetch("/api/media/convert-heic", {
          method: "POST",
          headers: {
            "Content-Type": file.type || "application/octet-stream",
            "X-File-Name": encodeURIComponent(file.name || "photo.heic"),
          },
          body: file,
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          const message = data?.error || data?.message;
          if (await recoverBrowserSession("/api/media/convert-heic", response.status, data?.code, message))
            throw new Error("Sign in again to continue.");
          throw new Error(message || "HEIC conversion failed.");
        }
        const name = `${String(file.name || "photo").replace(/\.(?:heic|heif)$/i, "")}.jpg`;
        return new File([await response.blob()], name, {
          type: "image/jpeg",
          lastModified: file.lastModified || Date.now(),
        });
      };
      const prepareFiles = async (files, { append = false } = {}) => {
        try {
          const converted = [];
          for (const file of [...files].filter((file) => file.size > 0))
            converted.push(await convertHeicFile(file));
          if (append) addSelected(converted);
          else setSelected(converted);
        } catch (error) {
          $("#upload-status").textContent = error.message;
          toast(error.message);
        }
      };
      $("#file").addEventListener("change", (event) =>
        prepareFiles(event.target.files),
      );
      const zone = $("#drop-zone");
      for (const name of ["dragenter", "dragover"]) {
        zone.addEventListener(name, (event) => {
          event.preventDefault();
          zone.classList.add("drag");
        });
      }
      for (const name of ["dragleave", "drop"]) {
        zone.addEventListener(name, (event) => {
          event.preventDefault();
          zone.classList.remove("drag");
        });
      }
      zone.addEventListener("drop", (event) =>
        prepareFiles(event.dataTransfer.files, { append: true }),
      );
      document.addEventListener("paste", (event) => {
        const files = [...event.clipboardData.files];
        if (files.length) {
          prepareFiles(files, { append: true });
          location.hash = "upload";
        }
      }, { signal: events.signal });
      $("#visibility").addEventListener("change", () =>
        $("#access-password-wrap").classList.toggle(
          "hidden",
          $("#visibility").value !== "protected",
        ),
      );
      $("#multi-mode").addEventListener("change", () =>
        $("#bundle-name-wrap").classList.toggle(
          "hidden",
          $("#multi-mode").value !== "bundle",
        ),
      );

      const xhrChunk = (uploadId, blob, offset, onProgress) =>
        new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          state.xhr = xhr;
          xhr.open("PUT", `/api/uploads/${uploadId}`);
          xhr.setRequestHeader("Upload-Offset", String(offset));
          xhr.setRequestHeader("Content-Type", "application/octet-stream");
          xhr.upload.onprogress = (event) => onProgress(event.loaded);
          xhr.onload = async () => {
            let data = {};
            try {
              data = JSON.parse(xhr.responseText) || {};
            } catch {}
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve(data);
              return;
            }
            try {
              const recovered = await recoverBrowserSession(
                "/api/uploads", xhr.status, data.code, data.message || data.error,
              );
              reject(new Error(recovered ? "Sign in again to continue." : data.error || `Upload failed (${xhr.status})`));
            } catch (error) {
              reject(error);
            }
          };
          xhr.onerror = () => reject(new Error("Connection interrupted."));
          xhr.onabort = () =>
            reject(new DOMException("Cancelled", "AbortError"));
          xhr.send(blob);
        });
      const readChunk = async (file, start, end) => {
        try {
          return await file.slice(start, end).arrayBuffer();
        } catch {
          const error = new Error(
            `${file.name} changed or is still syncing. Wait for it to finish, then select it again.`,
          );
          error.name = "FileChangedError";
          throw error;
        }
      };
      const uploadFile = async (file, fileIndex, totalFiles, options) => {
        const fingerprint = `${file.name}:${file.size}:${file.lastModified}:${options.visibility}:${options.expiry}:${options.transcode}:${options.keepLocation}:${options.muteAudio}`;
        const saved = JSON.parse(
          localStorage.getItem(`dacho-upload:${fingerprint}`) || "null",
        );
        let session;
        if (saved) {
          try {
            session = await api(`/uploads/${saved.uploadId}`);
          } catch {
            localStorage.removeItem(`dacho-upload:${fingerprint}`);
          }
        }
        if (!session) {
          session = await api("/uploads", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: file.name,
              type: file.type,
              size: file.size,
              visibility: options.visibility,
              expiry: options.expiry,
              password: options.password,
              transcode: options.transcode,
              keepLocation: options.keepLocation,
              muteAudio: options.muteAudio,
            }),
          });
          localStorage.setItem(
            `dacho-upload:${fingerprint}`,
            JSON.stringify({ uploadId: session.uploadId }),
          );
        }
        let offset = Number(session.offset || 0);
        const size = Number(session.chunkSize || 8388608);
        const totalBytes = state.selected.reduce(
          (sum, item) => sum + item.size,
          0,
        );
        const priorBytes = state.selected
          .slice(0, fileIndex)
          .reduce((sum, item) => sum + item.size, 0);
        while (offset < file.size) {
          if (state.cancelled)
            throw new DOMException("Cancelled", "AbortError");
          const end = Math.min(offset + size, file.size);
          const chunk = await readChunk(file, offset, end);
          let response;
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              response = await xhrChunk(
                session.uploadId,
                chunk,
                offset,
                (loaded) => {
                  const sent = priorBytes + offset + loaded;
                  const overall = (sent / totalBytes) * 100;
                  const elapsed = Math.max(
                    0.1,
                    (performance.now() - state.startedAt) / 1000,
                  );
                  const speed = sent / elapsed;
                  const eta = speed
                    ? Math.max(0, (totalBytes - sent) / speed)
                    : 0;
                  $("#progress span").style.width = `${overall}%`;
                  $("#upload-status").textContent =
                    `${file.name} · ${Math.round(overall)}% · ${formatBytes(speed)}/s · ${Math.ceil(eta)}s left`;
                },
              );
              break;
            } catch (error) {
              if (error.name === "AbortError" || attempt === 3) throw error;
              $("#upload-status").textContent =
                `Connection interrupted · retry ${attempt}/3`;
              await new Promise((resolve) =>
                setTimeout(resolve, 1000 * attempt),
              );
            }
          }
          offset = Number(response.offset);
          if (response.complete) {
            localStorage.removeItem(`dacho-upload:${fingerprint}`);
            return response.file;
          }
        }
      };
      const showResults = (files) => {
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
        result.querySelectorAll("[data-qr-result]").forEach(
          (button) =>
            (button.onclick = () =>
              showQr(
                "file",
                files.find((file) => file.id === button.dataset.qrResult),
              )),
        );
        result.querySelector("[data-copy-all]").onclick = () => copy(urls);
        result.querySelector("[data-copy-markdown]").onclick = () =>
          copy(markupFor(files, "markdown"));
        result.querySelector("[data-copy-html]").onclick = () =>
          copy(markupFor(files, "html"));
        result.querySelector("[data-copy-bbcode]").onclick = () =>
          copy(markupFor(files, "bbcode"));
        result.querySelector("[data-open]").onclick = () =>
          open(first.url, "_blank", "noopener");
        result.querySelector("[data-view]").onclick = () =>
          open(first.viewUrl, "_blank", "noopener");
        copy(urls).catch(() => {});
      };
      const showBundleResult = (bundle) => {
        const result = $("#result");
        result.innerHTML = `<h2>${escapeHtml(bundle.name)}</h2><p>${bundle.files.length} files in one shareable collection</p><a class="result-url" href="${bundle.url}" target="_blank" rel="noopener">${escapeHtml(bundle.url)}</a><div class="toolbar"><button data-copy-bundle>Copy collection URL</button><button data-qr-bundle>QR</button><button data-open-bundle>Open collection</button><a href="${bundle.downloadUrl}">Download ZIP</a></div>`;
        result.classList.remove("hidden");
        result.querySelector("[data-copy-bundle]").onclick = () =>
          copy(bundle.url);
        result.querySelector("[data-qr-bundle]").onclick = () =>
          showQr("collection", bundle);
        result.querySelector("[data-open-bundle]").onclick = () =>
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
        state.cancelled = false;
        state.startedAt = performance.now();
        $("#cancel-button").classList.remove("hidden");
        $("#upload-button").disabled = true;
        $("#progress").classList.remove("hidden");
        try {
          const uploaded = [];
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
              await uploadFile(file, index, state.selected.length, {
                ...options,
                muteAudio: state.mutedVideos.has(file),
              }),
            );
          }
          $("#progress span").style.width = "100%";
          $("#upload-status").textContent =
            `Uploaded ${state.selected.length} file${state.selected.length === 1 ? "" : "s"}`;
          if (bundleMode) {
            const data = await api("/bundles", {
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
            error.name === "AbortError"
              ? "Upload paused - select the same file to resume"
              : error.message;
        } finally {
          $("#cancel-button").classList.add("hidden");
          $("#upload-button").disabled = !state.selected.length;
          state.xhr = null;
        }
      });
      $("#cancel-button").addEventListener("click", () => {
        state.cancelled = true;
        state.xhr?.abort();
      });

      const filters = [
        ["#library-type", "all", "Type"],
        ["#library-visibility", "all", "Visibility"],
        ["#library-sort", "newest", "Sort"],
      ];
      function renderFilters() {
        $("#active-filters").replaceChildren(...filters.flatMap(([selector, initial, label]) => {
          const control = $(selector);
          if (control.value === initial) return [];
          const clear = document.createElement("button");
          const text = label + ": " + control.selectedOptions[0].textContent;
          clear.type = "button";
          clear.textContent = text + " ×";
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
        if (filterMenu.open && !filterMenu.contains(event.target)) filterMenu.open = false;
        for (const menu of $("#file-list").querySelectorAll("details[open]")) {
          if (!menu.contains(event.target)) menu.open = false;
        }
      }, { signal: events.signal });
      filterMenu.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && filterMenu.open) {
          filterMenu.open = false;
          filterMenu.querySelector("summary").focus();
        }
      });

      let selecting = false;
      function updateSelection() {
        const count = state.selectedLibrary.size;
        $("#bulk-bar").classList.toggle("hidden", !count);
        $("#bulk-count").textContent = count + " selected";
      }
      const renderFiles = (hasMore) => {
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
            : `<span class="file-glyph"></span>`;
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
            <details class="file-menu"><summary aria-label="Actions for ${name}">⋯</summary>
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
          const menu = row.querySelector("details");
          const closeMenu = () => {
            menu.open = false;
            menu.querySelector("summary").focus();
          };
          menu.querySelector("summary").addEventListener("click", () => {
            list.querySelectorAll("details[open]").forEach((other) => {
              if (other !== menu) other.open = false;
            });
          });
          menu.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && menu.open) closeMenu();
          });
          row.querySelector("[data-copy]").onclick = () => {
            closeMenu();
            copy(file.url).catch((error) => toast(error.message));
          };
          row.querySelector("[data-qr]").onclick = () => {
            closeMenu();
            showQr("file", file);
          };
          row.querySelector(".file-menu-actions a").onclick = closeMenu;
          row.querySelector("[data-delete]").onclick = async () => {
            closeMenu();
            if (!confirm(`Delete ${file.name}? This cannot be undone.`)) return;
            try {
              await api(`/files/${file.id}`, { method: "DELETE" });
              await loadFiles();
            } catch (error) {
              toast(error.message);
            }
          };
        });
      };
      $("#toggle-selection").onclick = (event) => {
        selecting = !selecting;
        if (!selecting) state.selectedLibrary.clear();
        event.currentTarget.setAttribute("aria-pressed", String(selecting));
        renderFiles(state.files.length < state.fileTotal);
      };
      let refreshPending = false;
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
            offset: state.files.length,
            limit: 24,
            q: $("#library-search").value,
            type: $("#library-type").value,
            visibility: $("#library-visibility").value,
            sort: $("#library-sort").value,
          });
          const data = await api(`/files?${parameters}`);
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
          loadBundles();
        } catch (error) {
          if (events.signal.aborted) return;
          if (error.message.includes("Sign in")) setSignedIn(false);
          else
            $("#file-list").innerHTML =
              `<p class="empty">${escapeHtml(error.message)}</p>`;
        } finally {
          state.filesLoading = false;
          more.disabled = false;
          if (refreshPending && !events.signal.aborted) {
            refreshPending = false;
            void loadFiles();
          }
        }
      }
      $("#refresh").addEventListener("click", () => loadFiles(true));
      $("#load-more").addEventListener("click", () => loadFiles(false));
      let searchTimer;
      $("#library-search").addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => loadFiles(true), 250);
      });
      for (const [selector] of filters)
        $(selector).addEventListener("change", () => loadFiles(true));
      $("#bulk-clear").addEventListener("click", () => {
        state.selectedLibrary.clear();
        renderFiles(state.files.length < state.fileTotal);
      });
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
      });
      $("#bulk-add-collection").addEventListener("click", async () => {
        const bundle = state.bundles.find(
          (item) => item.id === $("#bulk-collection").value,
        );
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
      });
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
      });

      const bundleExpiry = (bundle) => {
        if (!bundle.expiresAt) return "permanent";
        const duration = bundle.expiresAt - bundle.createdAt;
        if (duration < 43200000) return "1h";
        if (duration < 129600000) return "1d";
        if (duration < 345600000) return "2d";
        if (duration < 1598400000) return "7d";
        return "30d";
      };
      function renderBundles() {
        const list = $("#bundle-list");
        if (!state.bundles.length) {
          list.innerHTML = '<p class="empty">No collections yet.</p>';
          return;
        }
        list.innerHTML = state.bundles
          .map((bundle) => {
            const memberIds = new Set(bundle.files.map((file) => file.id));
            const choices = state.files.filter(
              (file) => !memberIds.has(file.id),
            );
            const files =
              bundle.files
                .map(
                  (file) =>
                    `<span class="bundle-file"><span title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span><button data-remove-bundle="${bundle.id}" data-file-id="${file.id}" aria-label="Remove ${escapeHtml(file.name)}">×</button></span>`,
                )
                .join("") || '<span class="meta">Empty collection</span>';
            return `<article class="bundle"><div class="bundle-head"><div><a class="bundle-title" href="${bundle.url}" target="_blank" rel="noopener">${escapeHtml(bundle.name)}</a><div class="meta">${bundle.files.length} item${bundle.files.length === 1 ? "" : "s"} · ${bundle.visibility}${bundle.expiresAt ? ` · expires ${new Date(bundle.expiresAt).toLocaleString()}` : ""}</div></div><div class="card-actions"><button data-copy-bundle-id="${bundle.id}">Copy link</button><button data-qr-bundle-id="${bundle.id}">QR</button><a href="${bundle.downloadUrl}">ZIP</a><button data-rename-bundle="${bundle.id}">Rename</button><button class="danger" data-delete-bundle="${bundle.id}">Delete</button></div></div><div class="options"><label class="field"><span>Visibility</span><select data-bundle-visibility="${bundle.id}"><option value="public"${bundle.visibility === "public" ? " selected" : ""}>Public, unlisted</option><option value="protected"${bundle.visibility === "protected" ? " selected" : ""}>Password protected</option><option value="private"${bundle.visibility === "private" ? " selected" : ""}>Only your account</option></select></label><label class="field"><span>Expires</span><select data-bundle-expiry="${bundle.id}"><option value="permanent"${bundleExpiry(bundle) === "permanent" ? " selected" : ""}>Never</option><option value="1h"${bundleExpiry(bundle) === "1h" ? " selected" : ""}>After 1 hour</option><option value="1d"${bundleExpiry(bundle) === "1d" ? " selected" : ""}>After 24 hours</option><option value="2d"${bundleExpiry(bundle) === "2d" ? " selected" : ""}>After 48 hours</option><option value="7d"${bundleExpiry(bundle) === "7d" ? " selected" : ""}>After 7 days</option><option value="30d"${bundleExpiry(bundle) === "30d" ? " selected" : ""}>After 30 days</option></select></label></div><div class="bundle-files">${files}</div>${choices.length ? `<div class="bundle-add"><label class="field"><span>Add existing media</span><select data-add-select="${bundle.id}">${choices.map((file) => `<option value="${file.id}">${escapeHtml(file.name)}</option>`).join("")}</select></label><button data-add-bundle="${bundle.id}">Add</button></div>` : ""}</article>`;
          })
          .join("");
        list
          .querySelectorAll("[data-copy-bundle-id]")
          .forEach(
            (button) =>
              (button.onclick = () =>
                copy(
                  state.bundles.find(
                    (bundle) => bundle.id === button.dataset.copyBundleId,
                  ).url,
                )),
          );
        list.querySelectorAll("[data-qr-bundle-id]").forEach(
          (button) =>
            (button.onclick = () =>
              showQr(
                "collection",
                state.bundles.find(
                  (bundle) => bundle.id === button.dataset.qrBundleId,
                ),
              )),
        );
        list.querySelectorAll("[data-rename-bundle]").forEach(
          (button) =>
            (button.onclick = async () => {
              const bundle = state.bundles.find(
                (item) => item.id === button.dataset.renameBundle,
              );
              const name = prompt("Collection name", bundle.name);
              if (!name?.trim()) return;
              await api(`/bundles/${bundle.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name }),
              });
              loadBundles();
            }),
        );
        list.querySelectorAll("[data-delete-bundle]").forEach(
          (button) =>
            (button.onclick = async () => {
              if (
                !confirm(
                  "Delete this collection? Its media files will be kept.",
                )
              )
                return;
              await api(`/bundles/${button.dataset.deleteBundle}`, {
                method: "DELETE",
              });
              loadBundles();
            }),
        );
        list.querySelectorAll("[data-remove-bundle]").forEach(
          (button) =>
            (button.onclick = async () => {
              await api(
                `/bundles/${button.dataset.removeBundle}/files/${button.dataset.fileId}`,
                { method: "DELETE" },
              );
              loadBundles();
            }),
        );
        list.querySelectorAll("[data-add-bundle]").forEach(
          (button) =>
            (button.onclick = async () => {
              const select = list.querySelector(
                `[data-add-select="${button.dataset.addBundle}"]`,
              );
              const bundle = state.bundles.find(
                (item) => item.id === button.dataset.addBundle,
              );
              const file = state.files.find((item) => item.id === select.value);
              const confirmExposure =
                bundle.visibility !== "public" ||
                file.visibility === "public" ||
                confirm(
                  "This makes a non-public file accessible through a public collection. Continue?",
                );
              if (!confirmExposure) return;
              await api(`/bundles/${button.dataset.addBundle}/files`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ fileId: select.value, confirmExposure }),
              });
              loadBundles();
            }),
        );
        list.querySelectorAll("[data-bundle-visibility]").forEach(
          (select) =>
            (select.onchange = async () => {
              const body = { visibility: select.value };
              if (
                select.value === "public" &&
                !confirm(
                  "Making this collection public may expose its non-public files. Continue?",
                )
              ) {
                loadBundles();
                return;
              }
              if (select.value === "public") body.confirmExposure = true;
              if (select.value === "protected") {
                const password = prompt(
                  "Viewer password (at least 10 characters)",
                );
                if (!password) {
                  loadBundles();
                  return;
                }
                body.password = password;
              }
              try {
                await api(`/bundles/${select.dataset.bundleVisibility}`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(body),
                });
                loadBundles();
              } catch (error) {
                toast(error.message);
                loadBundles();
              }
            }),
        );
        list.querySelectorAll("[data-bundle-expiry]").forEach(
          (select) =>
            (select.onchange = async () => {
              await api(`/bundles/${select.dataset.bundleExpiry}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ expiry: select.value }),
              });
              loadBundles();
            }),
        );
      }
      async function loadBundles() {
        try {
          const data = await api("/bundles");
          state.bundles = data.bundles;
          const select = $("#bulk-collection");
          select.innerHTML = state.bundles.length
            ? state.bundles
                .map(
                  (bundle) =>
                    `<option value="${bundle.id}">${escapeHtml(bundle.name)}</option>`,
                )
                .join("")
            : '<option value="">No collections</option>';
          $("#bulk-add-collection").disabled = !state.bundles.length;
          renderBundles();
        } catch (error) {
          $("#bundle-list").innerHTML =
            `<p class="empty">${escapeHtml(error.message)}</p>`;
        }
      }
      $("#bundle-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        await api("/bundles", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: $("#new-bundle-name").value,
            visibility: "private",
            expiry: "permanent",
            fileIds: [],
          }),
        });
        $("#new-bundle-name").value = "";
        toast("Collection created");
        loadBundles();
      });

      const shortExpiry = (link) => {
        if (!link.expiresAt) return "permanent";
        const remaining = link.expiresAt - Date.now();
        if (remaining <= 0) return "expired";
        if (remaining <= 3600000) return "1h";
        if (remaining <= 86400000) return "1d";
        if (remaining <= 604800000) return "7d";
        return "30d";
      };
      function renderLinks() {
        const list = $("#short-list");
        if (!state.links.length) {
          list.innerHTML = '<p class="empty">No short links yet.</p>';
          return;
        }
        list.innerHTML = state.links
          .map((link) => {
            const expiry = shortExpiry(link);
            const expiryText =
              expiry === "expired"
                ? "expired"
                : link.expiresAt
                  ? `expires ${new Date(link.expiresAt).toLocaleString()}`
                  : "never expires";
            return `<article class="short-link"><div class="short-link-head"><div><a class="short-link-title" href="${link.url}" target="_blank" rel="noopener">${escapeHtml(link.url)}</a><span class="short-target" title="${escapeHtml(link.target)}">${escapeHtml(link.target)}</span><div class="meta">${link.accessCount} visit${link.accessCount === 1 ? "" : "s"} · ${expiryText}${link.lastAccessedAt ? ` · last used ${new Date(link.lastAccessedAt).toLocaleString()}` : ""}</div></div><div class="card-actions"><button data-copy-link="${link.id}">Copy link</button><button data-qr-link="${link.id}"${expiry === "expired" ? " disabled" : ""}>QR</button><button data-edit-link="${link.id}">edit</button><button class="danger" data-delete-link="${link.id}">Delete</button></div></div><label class="field"><span>Expires</span><select data-link-expiry="${link.id}">${expiry === "expired" ? '<option value="" selected disabled>Expired</option>' : ""}<option value="permanent"${expiry === "permanent" ? " selected" : ""}>Never</option><option value="1h"${expiry === "1h" ? " selected" : ""}>After 1 hour</option><option value="1d"${expiry === "1d" ? " selected" : ""}>After 1 day</option><option value="7d"${expiry === "7d" ? " selected" : ""}>After 7 days</option><option value="30d"${expiry === "30d" ? " selected" : ""}>After 30 days</option></select></label></article>`;
          })
          .join("");
        list
          .querySelectorAll("[data-copy-link]")
          .forEach(
            (button) =>
              (button.onclick = () =>
                copy(
                  state.links.find(
                    (link) => link.id === button.dataset.copyLink,
                  ).url,
                )),
          );
        list.querySelectorAll("[data-qr-link]").forEach(
          (button) =>
            (button.onclick = () =>
              showQr(
                "link",
                state.links.find((link) => link.id === button.dataset.qrLink),
              )),
        );
        list.querySelectorAll("[data-edit-link]").forEach(
          (button) =>
            (button.onclick = async () => {
              const link = state.links.find(
                (item) => item.id === button.dataset.editLink,
              );
              const name = prompt("Link name", link.name);
              if (name === null) return;
              const target = prompt("Destination URL", link.target);
              if (target === null) return;
              const slug = prompt("Short slug", link.slug);
              if (slug === null) return;
              try {
                await api(`/links/${link.id}`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ name, target, slug }),
                });
                toast("Short link updated");
                loadLinks();
              } catch (error) {
                toast(error.message);
              }
            }),
        );
        list.querySelectorAll("[data-delete-link]").forEach(
          (button) =>
            (button.onclick = async () => {
              const link = state.links.find(
                (item) => item.id === button.dataset.deleteLink,
              );
              if (!confirm(`Delete ${link.url}?`)) return;
              await api(`/links/${link.id}`, { method: "DELETE" });
              toast("Short link deleted");
              loadLinks();
            }),
        );
        list.querySelectorAll("[data-link-expiry]").forEach(
          (select) =>
            (select.onchange = async () => {
              try {
                await api(`/links/${select.dataset.linkExpiry}`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ expiry: select.value }),
                });
                toast("Expiry updated");
                loadLinks();
              } catch (error) {
                toast(error.message);
                loadLinks();
              }
            }),
        );
      }
      async function loadLinks() {
        try {
          const data = await api("/links");
          state.links = data.links;
          renderLinks();
        } catch (error) {
          $("#short-list").innerHTML =
            `<p class="empty">${escapeHtml(error.message)}</p>`;
        }
      }
      $("#short-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const status = $("#short-status");
        status.textContent = "Creating…";
        try {
          const data = await api("/links", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              target: $("#short-target").value,
              slug: $("#short-slug").value,
              expiry: $("#short-expiry").value,
            }),
          });
          $("#short-target").value = "";
          $("#short-slug").value = "";
          status.textContent = `Created ${data.link.url}`;
          copy(data.link.url).catch(() => toast("Link created"));
          loadLinks();
        } catch (error) {
          status.textContent = error.message;
        }
      });

      return () => {
        events.abort();
        clearTimeout(searchTimer);
        clearTimeout(toast.timer);
      };
}
