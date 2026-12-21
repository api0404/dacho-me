<script setup lang="ts">
import { ref } from "vue";
import DateRangePicker from "../../shared/DateRangePicker.vue";
import PlacesDisclosure from "./PlacesDisclosure.vue";
import type { HistoryDeletion } from "./model";

const props = defineProps<{
  visible: boolean;
  busy: boolean;
  savedRetentionDays: number | null;
  today: string;
  deleteHistory: (range: HistoryDeletion) => Promise<boolean>;
}>();
const retentionDays = defineModel<number | "">({ required: true });
const emit = defineEmits<{ save: [] }>();
const from = ref(props.today);
const to = ref(props.today);
const deletion = ref<"range" | "all">();

async function erase() {
  if (!deletion.value) return;
  const deleted = await props.deleteHistory(
    deletion.value === "all"
      ? { all: true }
      : { all: false, from: from.value, to: to.value },
  );
  if (deleted) deletion.value = undefined;
}
</script>

<template>
  <section
    v-if="visible"
    class="places-section places-panel dashboard-panel dashboard-inset"
  >
    <h2>Data &amp; privacy</h2>
    <div class="places-disclosures">
      <PlacesDisclosure
        label="History retention"
        icon="history"
        :value="
          savedRetentionDays
            ? savedRetentionDays + ' days'
            : 'Keep all'
        "
      >
        <form class="places-form" @submit.prevent="emit('save')">
          <label
            >Keep history (days)<input
              v-model="retentionDays"
              type="number"
              min="7"
              max="3650"
              placeholder="Keep all"
          /></label>
          <button type="submit" :disabled="busy">Save retention</button>
        </form>
      </PlacesDisclosure>
      <PlacesDisclosure label="Export data" icon="data">
        <div class="places-actions">
          <a href="/api/places/export?format=json" download>Export JSON</a
          ><a href="/api/places/export?format=csv" download>Export CSV</a>
        </div>
      </PlacesDisclosure>
      <PlacesDisclosure label="Privacy information" icon="security">
        <p class="muted">
          Deleted records are removed from live history. Copies may remain
          in backups until those backups expire. Revoking a device does not
          change location monitoring on the phone.
        </p>
        <p class="muted">
          Address searches send only entered text and a broad Austria
          preference to the search provider.
        </p>
      </PlacesDisclosure>
      <PlacesDisclosure label="Delete history" icon="trash">
        <form
          v-if="!deletion"
          class="places-form"
          @submit.prevent="deletion = 'range'"
        >
          <div class="places-grid two">
            <DateRangePicker
              v-model:from="from"
              v-model:to="to"
              required
              from-label="Delete from"
            />
          </div>
          <div class="places-actions">
            <button type="submit" :disabled="busy">
              Delete date range
            </button>
            <button
              type="button"
              :disabled="busy"
              @click="deletion = 'all'"
            >
              Delete all history
            </button>
          </div>
        </form>
        <div v-else class="places-form">
          <p>
            Delete
            {{
              deletion === "all"
                ? "all measurements and transitions"
                : "measurements and transitions from " +
                  from +
                  " through " +
                  to
            }}? Devices and zones stay configured.
          </p>
          <div class="places-actions">
            <button type="button" :disabled="busy" @click="erase">
              Confirm deletion
            </button>
            <button
              type="button"
              :disabled="busy"
              @click="deletion = undefined"
            >
              Cancel
            </button>
          </div>
        </div>
      </PlacesDisclosure>
    </div>
  </section>
</template>
