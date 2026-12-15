<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import {
  dismissFitnessTransfer,
  fitnessTransfers,
  retryFitnessTransfer,
  type Transfer,
} from "./transfers";

const phaseLabels: Record<Transfer["phase"], string> = {
  queued: "Queued",
  converting: "Preparing photo…",
  uploading: "Uploading…",
  retrying: "Reconnecting…",
  processing: "Processing media…",
  saving: "Saving attachment…",
  saved: "Attachment saved",
  failed: "Upload could not finish",
};
</script>

<template>
  <div
    v-if="fitnessTransfers.length"
    class="fitness-transfers"
    role="region"
    aria-label="Fitness uploads"
  >
    <article
      v-for="transfer in fitnessTransfers"
      :key="transfer.id"
      class="fitness-transfer"
    >
      <div class="fitness-transfer-detail">
        <p class="fitness-transfer-name">{{ transfer.name }}</p>
        <p class="fitness-transfer-status" role="status">
          {{ phaseLabels[transfer.phase] }}
        </p>
        <p v-if="transfer.error" class="fitness-transfer-error" role="alert">
          {{ transfer.error }}
        </p>
      </div>
      <span
        v-if="transfer.phase === 'uploading'"
        class="fitness-transfer-percent"
        aria-hidden="true"
        >{{ transfer.progress }}%</span
      >
      <button
        v-if="transfer.phase === 'failed'"
        type="button"
        @click="retryFitnessTransfer(transfer)"
      >
        Retry
      </button>
      <button
        v-if="transfer.phase === 'failed' || transfer.phase === 'saved'"
        type="button"
        :aria-label="'Dismiss upload for ' + transfer.name"
        @click="dismissFitnessTransfer(transfer)"
      >
        <AppIcon name="close" :size="16" />
      </button>
      <progress
        v-if="!['queued', 'saved', 'failed'].includes(transfer.phase)"
        max="100"
        :value="transfer.phase === 'uploading' ? transfer.progress : undefined"
        :aria-label="'Upload progress for ' + transfer.name"
      />
    </article>
  </div>
</template>

<style scoped>
.fitness-transfers {
  display: grid;
  gap: 6px;
  justify-self: center;
  inline-size: min(100%, 22rem);
  max-block-size: min(40dvh, 17rem);
  overflow: auto;
  pointer-events: auto;
}
.fitness-transfer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--control);
  border-radius: 12px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 8px 30px #0003;
  font-size: 0.85rem;
}
.fitness-transfer p {
  margin: 0;
}
.fitness-transfer-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fitness-transfer-status,
.fitness-transfer-percent {
  color: var(--muted);
  font-size: 0.75rem;
}
.fitness-transfer-error {
  overflow-wrap: anywhere;
}
.fitness-transfer button {
  min-block-size: 36px;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.fitness-transfer progress {
  grid-column: 1 / -1;
  width: 100%;
  height: 5px;
  accent-color: var(--accent);
}
</style>
