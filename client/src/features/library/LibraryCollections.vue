<script setup lang="ts">
import { ref } from "vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import LibraryCollection from "./LibraryCollection.vue";
import { send, useLibrary } from "./library-store";

const { store, toast, change } = useLibrary();
const { bundles, bundlesError } = store;
const name = ref("");
const create = () =>
  change(async () => {
    await send("/bundles", "POST", {
      name: name.value,
      visibility: "private",
      expiry: "permanent",
      fileIds: [],
    });
    name.value = "";
    toast("Collection created");
    await store.loadBundles();
  });
</script>

<template>
  <section
    id="collections"
    class="section dashboard-panel dashboard-inset dashboard-popovers"
  >
    <div class="section-head">
      <h2 tabindex="-1">Collections</h2>
      <p>Add or remove items without deleting files</p>
    </div>
    <form id="bundle-form" class="compact-form" @submit.prevent="create">
      <label class="field"
        ><span>New empty collection</span
        ><input
          id="new-bundle-name"
          v-model="name"
          maxlength="100"
          placeholder="Project references"
          required /></label
      ><button>Create collection</button>
    </form>
    <div id="bundle-list" class="bundles">
      <p v-if="bundlesError" class="empty">{{ bundlesError }}</p>
      <LoadingSkeleton
        v-else-if="!bundles"
        class="library-list-skeleton"
        label="Loading collections…"
      />
      <p v-else-if="!bundles.length" class="empty">No collections yet.</p>
      <template v-else>
        <LibraryCollection
          v-for="bundle in bundles"
          :key="bundle.id"
          :bundle="bundle"
        />
      </template>
    </div>
  </section>
</template>
