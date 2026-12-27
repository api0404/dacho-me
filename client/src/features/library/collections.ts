import { html, renderHtml } from "../../shared/html";
import { icon } from "../../shared/icons";
import { apiJson as api } from "../../shared/api";
import { required, failure, type LibraryContext } from "./context";
import type { CollectionRecord } from "../../shared/types";
import { requireElement } from "./elements";
export function mountCollections(
  { $, state, toast, copy, showQr, signal }: LibraryContext,
  onLoaded: () => void,
) {
  const bundleExpiry = (bundle: CollectionRecord) => {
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
      renderHtml(list, html`<p class="empty">No collections yet.</p>`);
      return;
    }
    renderHtml(
      list,
      state.bundles.map((bundle) => {
        const memberIds = new Set(bundle.files.map((file) => file.id));
        const choices = state.files.filter((file) => !memberIds.has(file.id));
        const files = bundle.files.length
          ? bundle.files.map(
              (file) =>
                html`<span class="bundle-file"
                  ><span title="${file.name}">${file.name}</span
                  ><button
                    data-remove-bundle="${bundle.id}"
                    data-file-id="${file.id}"
                    aria-label="Remove ${file.name}"
                  >
                    ${icon("close", 16)}
                  </button></span
                >`,
            )
          : html`<span class="meta">Empty collection</span>`;
        return html`<article class="bundle">
          <div class="bundle-head">
            <div>
              <a
                class="bundle-title"
                href="${bundle.url}"
                target="_blank"
                rel="noopener"
                >${bundle.name}</a
              >
              <div class="meta">
                ${bundle.files.length}
                item${bundle.files.length === 1 ? "" : "s"} ·
                ${bundle.visibility}${bundle.expiresAt ? ` · expires ${new Date(bundle.expiresAt).toLocaleString()}` : ""}
              </div>
            </div>
            <div class="card-actions">
              <button data-copy-bundle-id="${bundle.id}">Copy link</button
              ><button data-qr-bundle-id="${bundle.id}">QR</button
              ><a href="${bundle.downloadUrl}">ZIP</a
              ><button data-rename-bundle="${bundle.id}">Rename</button
              ><button class="danger" data-delete-bundle="${bundle.id}">
                Delete
              </button>
            </div>
          </div>
          <div class="options">
            <label class="field"
              ><span>Visibility</span
              ><select data-bundle-visibility="${bundle.id}">
                <option
                  value="public"
                  ${bundle.visibility === "public" ? " selected" : ""}
                >
                  Public, unlisted
                </option>
                <option
                  value="protected"
                  ${bundle.visibility === "protected" ? " selected" : ""}
                >
                  Password protected
                </option>
                <option
                  value="private"
                  ${bundle.visibility === "private" ? " selected" : ""}
                >
                  Only your account
                </option>
              </select></label
            ><label class="field"
              ><span>Expires</span
              ><select data-bundle-expiry="${bundle.id}">
                <option
                  value="permanent"
                  ${bundleExpiry(bundle) === "permanent" ? " selected" : ""}
                >
                  Never
                </option>
                <option
                  value="1h"
                  ${bundleExpiry(bundle) === "1h" ? " selected" : ""}
                >
                  After 1 hour
                </option>
                <option
                  value="1d"
                  ${bundleExpiry(bundle) === "1d" ? " selected" : ""}
                >
                  After 24 hours
                </option>
                <option
                  value="2d"
                  ${bundleExpiry(bundle) === "2d" ? " selected" : ""}
                >
                  After 48 hours
                </option>
                <option
                  value="7d"
                  ${bundleExpiry(bundle) === "7d" ? " selected" : ""}
                >
                  After 7 days
                </option>
                <option
                  value="30d"
                  ${bundleExpiry(bundle) === "30d" ? " selected" : ""}
                >
                  After 30 days
                </option>
              </select></label
            >
          </div>
          <div class="bundle-files">${files}</div>
          ${
            choices.length
              ? html`<div class="bundle-add">
                  <label class="field"
                    ><span>Add existing media</span
                    ><select data-add-select="${bundle.id}">
                      ${choices.map((file) => html`<option value="${file.id}">${file.name}</option>`)}
                    </select></label
                  ><button data-add-bundle="${bundle.id}">Add</button>
                </div>`
              : ""
          }
        </article>`;
      }),
    );
    list
      .querySelectorAll<HTMLElement>("[data-copy-bundle-id]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            copy(
              required(
                state.bundles.find(
                  (bundle) => bundle.id === button.dataset.copyBundleId,
                ),
              ).url,
            )),
      );
    list
      .querySelectorAll<HTMLElement>("[data-qr-bundle-id]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            showQr(
              "collection",
              required(
                state.bundles.find(
                  (bundle) => bundle.id === button.dataset.qrBundleId,
                ),
              ),
            )),
      );
    list.querySelectorAll<HTMLElement>("[data-rename-bundle]").forEach(
      (button) =>
        (button.onclick = async () => {
          const bundle = required(
            state.bundles.find(
              (item) => item.id === button.dataset.renameBundle,
            ),
          );
          const name = prompt("Collection name", bundle.name);
          if (!name?.trim()) return;
          await api(`/bundles/${bundle.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
          });
          void loadBundles();
        }),
    );
    list.querySelectorAll<HTMLElement>("[data-delete-bundle]").forEach(
      (button) =>
        (button.onclick = async () => {
          if (!confirm("Delete this collection? Its media files will be kept."))
            return;
          await api(`/bundles/${button.dataset.deleteBundle}`, {
            method: "DELETE",
          });
          void loadBundles();
        }),
    );
    list.querySelectorAll<HTMLElement>("[data-remove-bundle]").forEach(
      (button) =>
        (button.onclick = async () => {
          await api(
            `/bundles/${button.dataset.removeBundle}/files/${button.dataset.fileId}`,
            { method: "DELETE" },
          );
          void loadBundles();
        }),
    );
    list.querySelectorAll<HTMLElement>("[data-add-bundle]").forEach(
      (button) =>
        (button.onclick = async () => {
          const select = requireElement<HTMLSelectElement>(
            list,
            `[data-add-select="${button.dataset.addBundle}"]`,
          );
          const bundle = required(
            state.bundles.find((item) => item.id === button.dataset.addBundle),
          );
          const file = required(
            state.files.find((item) => item.id === select.value),
          );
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
          void loadBundles();
        }),
    );
    list
      .querySelectorAll<HTMLSelectElement>("[data-bundle-visibility]")
      .forEach(
        (select) =>
          (select.onchange = async () => {
            const body: {
              visibility: string;
              confirmExposure?: boolean;
              password?: string;
            } = { visibility: select.value };
            if (
              select.value === "public" &&
              !confirm(
                "Making this collection public may expose its non-public files. Continue?",
              )
            ) {
              void loadBundles();
              return;
            }
            if (select.value === "public") body.confirmExposure = true;
            if (select.value === "protected") {
              const password = prompt(
                "Viewer password (at least 10 characters)",
              );
              if (!password) {
                void loadBundles();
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
              void loadBundles();
            } catch (error) {
              toast(failure(error));
              void loadBundles();
            }
          }),
      );
    list.querySelectorAll<HTMLSelectElement>("[data-bundle-expiry]").forEach(
      (select) =>
        (select.onchange = async () => {
          await api(`/bundles/${select.dataset.bundleExpiry}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expiry: select.value }),
          });
          void loadBundles();
        }),
    );
  }
  async function loadBundles() {
    try {
      const data = await api<{ bundles: CollectionRecord[] }>("/bundles");
      state.bundles = data.bundles;
      onLoaded();
      const select = $("#bulk-collection");
      renderHtml(
        select,
        state.bundles.length
          ? state.bundles.map(
              (bundle) =>
                html`<option value="${bundle.id}">${bundle.name}</option>`,
            )
          : html`<option value="">No collections</option>`,
      );
      $("#bulk-add-collection").disabled = !state.bundles.length;
      renderBundles();
    } catch (error) {
      renderHtml(
        $("#bundle-list"),
        html`<p class="empty">${failure(error)}</p>`,
      );
    }
  }
  $("#bundle-form").addEventListener(
    "submit",
    async (event) => {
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
      void loadBundles();
    },
    { signal: signal },
  );

  return { loadBundles, renderBundles };
}
