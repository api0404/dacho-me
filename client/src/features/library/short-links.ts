import { html, renderHtml } from "../../shared/html";
import { apiJson as api } from "../../shared/api";
import { required, failure, type LibraryContext } from "./context";
import type { ShortLinkRecord } from "../../shared/types";
export function mountShortLinks({
  $,
  state,
  toast,
  copy,
  showQr,
  signal,
}: LibraryContext) {
  const shortExpiry = (link: ShortLinkRecord) => {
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
      renderHtml(list, html`<p class="empty">No short links yet.</p>`);
      return;
    }
    renderHtml(
      list,
      state.links.map((link) => {
        const expiry = shortExpiry(link);
        const expiryText =
          expiry === "expired"
            ? "expired"
            : link.expiresAt
              ? `expires ${new Date(link.expiresAt).toLocaleString()}`
              : "never expires";
        return html`<article class="short-link">
          <div class="short-link-head">
            <div>
              <a
                class="short-link-title"
                href="${link.url}"
                target="_blank"
                rel="noopener"
                >${link.url}</a
              ><span class="short-target" title="${link.target}"
                >${link.target}</span
              >
              <div class="meta">
                ${link.accessCount} visit${link.accessCount === 1 ? "" : "s"} ·
                ${expiryText}${link.lastAccessedAt ? ` · last used ${new Date(link.lastAccessedAt).toLocaleString()}` : ""}
              </div>
            </div>
            <div class="card-actions">
              <button data-copy-link="${link.id}">Copy link</button
              ><button
                data-qr-link="${link.id}"
                ${expiry === "expired" ? " disabled" : ""}
              >
                QR</button
              ><button data-edit-link="${link.id}">edit</button
              ><button class="danger" data-delete-link="${link.id}">
                Delete
              </button>
            </div>
          </div>
          <label class="field"
            ><span>Expires</span
            ><select data-link-expiry="${link.id}">
              ${expiry === "expired" ? html`<option value="" selected disabled>Expired</option>` : ""}
              <option
                value="permanent"
                ${expiry === "permanent" ? " selected" : ""}
              >
                Never
              </option>
              <option value="1h" ${expiry === "1h" ? " selected" : ""}>
                After 1 hour
              </option>
              <option value="1d" ${expiry === "1d" ? " selected" : ""}>
                After 1 day
              </option>
              <option value="7d" ${expiry === "7d" ? " selected" : ""}>
                After 7 days
              </option>
              <option value="30d" ${expiry === "30d" ? " selected" : ""}>
                After 30 days
              </option>
            </select></label
          >
        </article>`;
      }),
    );
    list
      .querySelectorAll<HTMLElement>("[data-copy-link]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            copy(
              required(
                state.links.find((link) => link.id === button.dataset.copyLink),
              ).url,
            )),
      );
    list
      .querySelectorAll<HTMLElement>("[data-qr-link]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            showQr(
              "link",
              required(
                state.links.find((link) => link.id === button.dataset.qrLink),
              ),
            )),
      );
    list.querySelectorAll<HTMLElement>("[data-edit-link]").forEach(
      (button) =>
        (button.onclick = async () => {
          const link = required(
            state.links.find((item) => item.id === button.dataset.editLink),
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
            void loadLinks();
          } catch (error) {
            toast(failure(error));
          }
        }),
    );
    list.querySelectorAll<HTMLElement>("[data-delete-link]").forEach(
      (button) =>
        (button.onclick = async () => {
          const link = required(
            state.links.find((item) => item.id === button.dataset.deleteLink),
          );
          if (!confirm(`Delete ${link.url}?`)) return;
          await api(`/links/${link.id}`, { method: "DELETE" });
          toast("Short link deleted");
          void loadLinks();
        }),
    );
    list.querySelectorAll<HTMLSelectElement>("[data-link-expiry]").forEach(
      (select) =>
        (select.onchange = async () => {
          try {
            await api(`/links/${select.dataset.linkExpiry}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ expiry: select.value }),
            });
            toast("Expiry updated");
            void loadLinks();
          } catch (error) {
            toast(failure(error));
            void loadLinks();
          }
        }),
    );
  }
  async function loadLinks() {
    try {
      const data = await api<{ links: ShortLinkRecord[] }>("/links");
      state.links = data.links;
      renderLinks();
    } catch (error) {
      renderHtml(
        $("#short-list"),
        html`<p class="empty">${failure(error)}</p>`,
      );
    }
  }
  $("#short-form").addEventListener(
    "submit",
    async (event) => {
      event.preventDefault();
      const status = $("#short-status");
      status.textContent = "Creating…";
      try {
        const data = await api<{ link: ShortLinkRecord }>("/links", {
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
        void loadLinks();
      } catch (error) {
        status.textContent = failure(error);
      }
    },
    { signal: signal },
  );

  return { loadLinks };
}
