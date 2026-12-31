<script setup lang="ts">
import { normalizeSearch } from "../../shared/searchText";
import { computed } from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import { formatDate } from "../../shared/format";
import { useViewState } from "../../shared/mobile/runtime";
import { changelog } from "./entries";

const query = useViewState<string>("search", "");
const area = useViewState<string>("area", "");
const areas = [
  ...new Set(
    changelog.flatMap((period) => period.changes.map(([name]) => name)),
  ),
].sort();
const visible = computed(() => {
  const terms = normalizeSearch(query.value).split(" ");
  return changelog
    .map((period) => ({
      ...period,
      changes: period.changes.filter(
        (change) =>
          (!area.value || area.value === change[0]) &&
          terms.every((term) =>
            normalizeSearch(change.join(" ")).includes(term),
          ),
      ),
    }))
    .filter((period) => period.changes.length);
});
const visibleCount = computed(() =>
  visible.value.reduce((sum, period) => sum + period.changes.length, 0),
);
</script>

<template>
  <main class="changelog-page dashboard-page page-grid site-frame">
    <PageHeader
      title="Changelog"
      subtitle="Changes from the app’s Git history, grouped by date and feature."
    />
    <div class="page-body">
      <PageToolbar class="changelog-controls">
        <label>
          <span>Search</span>
          <input v-model="query" type="search" placeholder="Search changes" />
        </label>
        <label>
          <span>Area</span>
          <select v-model="area">
            <option value="">All areas</option>
            <option v-for="name in areas" :key="name" :value="name">
              {{ name }}
            </option>
          </select>
        </label>
      </PageToolbar>
      <p
        v-if="query.trim() || area"
        class="changelog-results muted"
        role="status"
      >
        {{
          visibleCount
            ? `${visibleCount} ${visibleCount === 1 ? "change" : "changes"}`
            : "No matching changes."
        }}
      </p>
      <section
        v-for="period in visible"
        :key="period.to"
        class="changelog-period"
        :aria-labelledby="'changes-' + period.to"
      >
        <h2 :id="'changes-' + period.to">
          <template v-if="period.from !== period.to">
            <time :datetime="period.from">{{ formatDate(period.from) }}</time> –
          </template>
          <time :datetime="period.to">{{ formatDate(period.to) }}</time>
        </h2>
        <ul class="changelog-entries">
          <li
            v-for="[category, title, description] in period.changes"
            :key="title"
          >
            <p class="changelog-area muted">{{ category }}</p>
            <h3>{{ title }}</h3>
            <p class="changelog-description">{{ description }}</p>
          </li>
        </ul>
      </section>
    </div>
  </main>
</template>

<style scoped>
.changelog-page > .page-body {
  max-width: 56rem;
  width: 100%;
}
.changelog-controls :deep(.page-toolbar-controls) {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  inline-size: min(100%, 32rem);
  margin-inline-start: 0;
}
.changelog-controls label {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.changelog-controls input,
.changelog-controls select {
  width: 100%;
  min-width: 0;
}
.changelog-controls span,
.changelog-area,
.changelog-results {
  font-size: 0.82rem;
}
.changelog-results {
  margin: 0.4rem 0 0;
}
.changelog-period {
  display: grid;
  grid-template-columns: minmax(0, 10rem) minmax(0, 1fr);
  gap: 0.75rem 1.5rem;
  padding-block: 1.2rem;
  border-block-end: 1px solid var(--line);
}
.changelog-page .changelog-period h2 {
  margin: 0;
  font-size: 0.94rem;
  font-weight: 650;
}
.changelog-entries {
  display: grid;
  gap: 0.95rem;
  list-style: none;
  margin: 0;
  padding: 0;
}
.changelog-area,
.changelog-description {
  margin: 0;
}
.changelog-page .changelog-period h3 {
  margin: 0.05rem 0 0.14rem;
  font-size: 1rem;
  font-weight: 650;
}
.changelog-description {
  color: var(--muted);
  line-height: 1.5;
}
@media (max-width: 640px) {
  .changelog-period {
    grid-template-columns: 1fr;
  }
  .changelog-controls :deep(.page-toolbar-controls) {
    grid-template-columns: 1fr;
  }
}
</style>
