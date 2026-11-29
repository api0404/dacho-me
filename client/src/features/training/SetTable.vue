<script setup lang="ts">
import { computed } from "vue";
import { number, setLabel, type Exercise } from "./model";
const props = defineProps<{ exercise: Pick<Exercise, "sets" | "mode" | "perSide"> }>();
const rows = computed(() => props.exercise.sets.map(set => ({
  ...set, note: set.note.split("\n").filter(line =>
    !/^(Gerätewert gemäß Boostcamp|Langhantel-Gesamtgewicht|Gewicht je Kurzhantel|Körpergewicht|Wiederholungen je Seite|Per side|Per leg)$/i.test(line.trim())
      || (!props.exercise.perSide && /^(Per side|Per leg)$/i.test(line.trim()))
  ).join("\n").trim(),
})));
const showRir = computed(() => rows.value.some(set => set.rir !== null));
</script>
<template>
  <table class="training-sets">
    <thead><tr><th scope="col">Set</th><th scope="col">Load</th><th scope="col">{{ exercise.perSide ? 'Reps / side' : 'Reps' }}</th><th v-if="showRir" scope="col">RIR</th></tr></thead>
    <tbody><template v-for="set in rows" :key="set.id">
      <tr><td>{{ number(set.order) }}</td><td>{{ setLabel(set, exercise.mode) }}</td><td>{{ number(set.reps) }}</td><td v-if="showRir">{{ number(set.rir) }}</td></tr>
      <tr v-if="set.note">
        <td :colspan="showRir ? 4 : 3" class="training-set-note">{{ set.note }}</td>
      </tr>
    </template></tbody>
  </table>
</template>
