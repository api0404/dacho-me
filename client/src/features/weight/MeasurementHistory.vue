<script setup lang="ts">
import { ref } from "vue";
import { formatDay } from "../nutrition/types";
import { formatValue, fieldLabel, fieldUnit, type BodyRow } from "./bodyModel";
defineProps<{ rows: BodyRow[]; fields: string[]; busy: boolean }>();
const emit = defineEmits<{ edit: [BodyRow]; remove: [BodyRow] }>();
const expanded = ref<string[]>([]);
const limit = ref(10);
function toggle(id: string) {
  expanded.value = expanded.value.includes(id)
    ? expanded.value.filter((item) => item !== id)
    : [...expanded.value, id];
}
</script>
<template>
  <section
    class="dashboard-panel dashboard-inset measurement-history"
    aria-label="Measurement history"
  >
    <header class="history-heading">
      <h2>Measurement history</h2>
      <span class="muted">{{ rows.length }} sessions</span>
    </header>
    <p v-if="!rows.length" class="muted">No sessions in this range.</p>
    <article
      v-for="row in rows.slice(0, limit)"
      :key="row.id"
      class="history-item"
    >
      <div class="history-heading">
        <button
          type="button"
          class="history-toggle"
          :aria-expanded="expanded.includes(row.id)"
          @click="toggle(row.id)"
        >
          <strong
            >{{ formatDay(row.day)
            }}<template v-if="row.time"> · {{ row.time }}</template></strong
          >
          <small class="muted"
            >{{
              row.values.filter((value) => fields.includes(value.field)).length
            }}
            measurements ·
            {{ expanded.includes(row.id) ? "Hide" : "View" }} details</small
          >
        </button>
        <div class="actions">
          <button
            type="button"
            class="weight-link"
            :disabled="busy"
            @click="emit('edit', row)"
          >
            Edit</button
          ><button
            type="button"
            class="weight-link danger"
            :disabled="busy"
            @click="emit('remove', row)"
          >
            Delete
          </button>
        </div>
      </div>
      <template v-if="expanded.includes(row.id)">
        <dl class="body-session-values">
          <div
            v-for="value in row.values.filter((value) =>
              fields.includes(value.field),
            )"
            :key="value.field"
          >
            <dt>{{ fieldLabel(value.field) }}</dt>
            <dd>
              {{ formatValue(value.value, 6) }} {{ fieldUnit(value.field) }}
            </dd>
          </div>
        </dl>
        <p v-if="row.notes" class="body-session-notes">{{ row.notes }}</p>
      </template>
    </article>
    <button v-if="rows.length > limit" type="button" @click="limit += 10">
      Show more sessions
    </button>
  </section>
</template>
<style scoped>
.history-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.history-heading h2 {
  margin: 0;
}
.history-item {
  border-top: 1px solid var(--line);
  padding: 0.5rem 0;
}
.history-toggle {
  display: grid;
  gap: 0.25rem;
  text-align: left;
  background: transparent;
  border: 0;
  padding: 0.35rem 0;
  flex: 1;
  min-width: 0;
}
</style>
