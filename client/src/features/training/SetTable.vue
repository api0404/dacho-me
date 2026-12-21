<script setup lang="ts">
import { computed } from "vue";
import { Paperclip } from "@lucide/vue";
import { number, setLabel, type Exercise, type SetEntry } from "./model";
const props = defineProps<{
  exercise: Pick<Exercise, "sets" | "mode" | "perSide">;
  mediaCount?: (set: SetEntry) => number;
  mediaHref?: (set: SetEntry) => string;
  compare?: boolean;
}>();
const emit = defineEmits<{ navigate: [event: MouseEvent] }>();
const showMedia = computed(
  () => !!props.mediaHref && props.exercise.sets.some((set) => set.pageId),
);
const mediaLabel = (set: SetEntry) => {
  const count = props.mediaCount?.(set) ?? 0;
  return count
    ? `Set ${number(set.order)}: ${count} ${count === 1 ? "attachment" : "attachments"}`
    : `Attach media to set ${number(set.order)}`;
};
const rows = computed(() =>
  props.exercise.sets.map((set) => ({
    ...set,
    note: set.note
      .split("\n")
      .filter(
        (line) =>
          !/^(Gerätewert gemäß Boostcamp|Langhantel-Gesamtgewicht|Gewicht je Kurzhantel|Körpergewicht|Wiederholungen je Seite|Per side|Per leg)$/i.test(
            line.trim(),
          ) ||
          (!props.exercise.perSide &&
            /^(Per side|Per leg)$/i.test(line.trim())),
      )
      .join("\n")
      .trim(),
  })),
);
const showRir = computed(() => rows.value.some((set) => set.rir !== null));
const showEstimate = computed(
  () => props.compare && rows.value.some((set) => set.estimate != null),
);
const showPrevious = computed(
  () => props.compare && rows.value.some((set) => set.previous),
);
</script>
<template>
  <table class="training-sets">
    <thead>
      <tr>
        <th scope="col">Set</th>
        <th scope="col">Load</th>
        <th scope="col">{{ exercise.perSide ? "Reps / side" : "Reps" }}</th>
        <th v-if="showRir" scope="col">RIR</th>
        <th v-if="showEstimate" scope="col">e1RM</th>
        <th v-if="showPrevious" scope="col">Previous</th>
        <th v-if="showMedia" scope="col" aria-label="Attachments"></th>
      </tr>
    </thead>
    <tbody>
      <template v-for="set in rows" :key="set.id">
        <tr>
          <td>{{ number(set.order) }}</td>
          <td>{{ setLabel(set, exercise.mode) }}</td>
          <td>{{ number(set.reps) }}</td>
          <td v-if="showRir">{{ number(set.rir) }}</td>
          <td v-if="showEstimate">{{ number(set.estimate ?? null) }}</td>
          <td v-if="showPrevious">
            {{
              set.previous
                ? [
                    set.previous.load === null
                      ? null
                      : number(set.previous.load),
                    set.previous.reps === null
                      ? null
                      : number(set.previous.reps),
                  ]
                    .filter(Boolean)
                    .join(" × ") || "—"
                : "—"
            }}
          </td>
          <td v-if="showMedia" class="set-media-cell">
            <a
              v-if="set.pageId && mediaHref"
              :href="mediaHref(set)"
              :aria-label="mediaLabel(set)"
              :title="mediaLabel(set)"
              class="set-media-action"
              :class="{ 'has-attachments': mediaCount?.(set) }"
              @click="emit('navigate', $event)"
            >
              <Paperclip :size="15" aria-hidden="true" /><span
                v-if="mediaCount?.(set)"
                aria-hidden="true"
                >{{ mediaCount(set) }}</span
              >
            </a>
          </td>
        </tr>
        <tr v-if="set.note">
          <td
            :colspan="
              3 +
              Number(showRir) +
              Number(showMedia) +
              Number(showEstimate) +
              Number(showPrevious)
            "
            class="training-set-note"
          >
            {{ set.note }}
          </td>
        </tr>
      </template>
    </tbody>
  </table>
</template>

<style scoped>
.set-media-cell {
  width: 1%;
}
.set-media-action {
  display: inline-flex;
  min-width: 32px;
  min-height: 34px;
  align-items: center;
  justify-content: center;
  gap: 3px;
  color: var(--muted);
  text-decoration: none;
}
.set-media-action:is(:hover, :focus-visible, .has-attachments) {
  color: var(--text);
}
.set-media-action span {
  font-size: 0.75rem;
}
</style>
