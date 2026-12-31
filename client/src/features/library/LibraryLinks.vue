<script setup lang="ts">
import { formatDateTime } from "../../shared/format";
import { reactive, ref, watch } from "vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import type { ShortLinkRecord } from "../../shared/types";
import { failure, send, useLibrary } from "./library-store";
import { linkExpiry } from "./presentation";

const props = defineProps<{ active: boolean }>();
const { store, toast, copy, showQr, change } = useLibrary();
const { links, linksError } = store;
const draft = reactive({ target: "", slug: "", expiry: "permanent" });
const status = ref("");
// Links are only read once somebody opens them.
let requested = false;
watch(
  () => props.active,
  (active) => {
    if (!active || requested) return;
    requested = true;
    void store.loadLinks();
  },
  { immediate: true },
);
async function create() {
  status.value = "Creating…";
  try {
    const { link } = await send<{ link: ShortLinkRecord }>("/links", "POST", {
      ...draft,
    });
    draft.target = "";
    draft.slug = "";
    status.value = `Created ${link.url}`;
    void copy(link.url, () => toast("Link created"));
    await store.loadLinks();
  } catch (error) {
    status.value = failure(error);
  }
}
const expiryText = (link: ShortLinkRecord) =>
  linkExpiry(link) === "expired"
    ? "expired"
    : link.expiresAt
      ? `expires ${formatDateTime(link.expiresAt)}`
      : "never expires";
const update = (link: ShortLinkRecord, body: object, message: string) =>
  change(async () => {
    await send(`/links/${link.id}`, "PATCH", body);
    toast(message);
    await store.loadLinks();
  });
async function edit(link: ShortLinkRecord) {
  const name = prompt("Link name", link.name);
  if (name === null) return;
  const target = prompt("Destination URL", link.target);
  if (target === null) return;
  const slug = prompt("Short slug", link.slug);
  if (slug === null) return;
  await update(link, { name, target, slug }, "Short link updated");
}
async function changeExpiry(link: ShortLinkRecord, select: HTMLSelectElement) {
  if (!(await update(link, { expiry: select.value }, "Expiry updated")))
    select.value = linkExpiry(link);
}
async function remove(link: ShortLinkRecord) {
  if (!confirm(`Delete ${link.url}?`)) return;
  await change(async () => {
    await send(`/links/${link.id}`, "DELETE");
    toast("Short link deleted");
    await store.loadLinks();
  });
}
</script>

<template>
  <section
    id="links"
    class="section dashboard-panel dashboard-inset dashboard-popovers"
  >
    <div class="section-head">
      <h2 tabindex="-1">Short links</h2>
      <p>Public redirects owned by your account</p>
    </div>
    <form id="short-form" class="short-form" @submit.prevent="create">
      <label class="field"
        ><span>Destination URL</span
        ><input
          id="short-target"
          v-model="draft.target"
          type="url"
          maxlength="2048"
          placeholder="https://example.com/page"
          required /></label
      ><label class="field"
        ><span>Custom slug</span
        ><input
          id="short-slug"
          v-model="draft.slug"
          maxlength="64"
          pattern="[A-Za-z0-9_\-]{3,64}"
          placeholder="random" /></label
      ><label class="field"
        ><span>Expires</span
        ><select id="short-expiry" v-model="draft.expiry">
          <option value="permanent">Never</option>
          <option value="1h">1 hour</option>
          <option value="1d">1 day</option>
          <option value="7d">7 days</option>
          <option value="30d">30 days</option>
        </select></label
      ><button>Create link</button>
    </form>
    <p id="short-status" class="status" aria-live="polite">{{ status }}</p>
    <div id="short-list" class="short-links">
      <p v-if="linksError" class="empty">{{ linksError }}</p>
      <LoadingSkeleton
        v-else-if="!links"
        class="library-list-skeleton"
        label="Loading short links…"
      />
      <p v-else-if="!links.length" class="empty">No short links yet.</p>
      <template v-else>
        <article v-for="link in links" :key="link.id" class="short-link">
          <div class="short-link-head">
            <div>
              <a
                class="short-link-title"
                :href="link.url"
                target="_blank"
                rel="noopener"
                >{{ link.url }}</a><span
                class="short-target"
                :title="link.target"
                >{{ link.target }}</span
              >
              <div class="meta">
                {{ link.accessCount }} visit{{
                  link.accessCount === 1 ? "" : "s"
                }}
                · {{ expiryText(link)
                }}{{
                  link.lastAccessedAt
                    ? ` · last used ${formatDateTime(link.lastAccessedAt)}`
                    : ""
                }}
              </div>
            </div>
            <div class="card-actions">
              <button @click="copy(link.url)">Copy link</button
              ><button
                :disabled="linkExpiry(link) === 'expired'"
                @click="showQr('link', link)"
              >
                QR</button
              ><button @click="edit(link)">Edit</button
              ><button class="danger" @click="remove(link)">Delete</button>
            </div>
          </div>
          <label class="field"
            ><span>Expires</span
            ><select
              :value="linkExpiry(link)"
              @change="changeExpiry(link, $event.target as HTMLSelectElement)"
            >
              <option
                v-if="linkExpiry(link) === 'expired'"
                value="expired"
                disabled
              >
                Expired
              </option>
              <option value="permanent">Never</option>
              <option value="1h">After 1 hour</option>
              <option value="1d">After 1 day</option>
              <option value="7d">After 7 days</option>
              <option value="30d">After 30 days</option>
            </select></label
          >
        </article>
      </template>
    </div>
  </section>
</template>
