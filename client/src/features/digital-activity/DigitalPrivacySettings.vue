<script setup lang="ts">
defineProps<{ busy: boolean }>();
const retention = defineModel<number>({ required: true });
const emit = defineEmits<{ save: [] }>();
</script>

<template>
  <section
    class="tracker-section tracker-panel dashboard-panel dashboard-inset"
  >
    <h2>Data &amp; privacy</h2>
    <form class="tracker-form" @submit.prevent="emit('save')">
      <label
        >Remote retention (days)<input
          v-model.number="retention"
          type="number"
          min="7"
          max="365"
          required
      /></label>
      <button :disabled="busy">Save settings</button>
    </form>
    <p class="muted">
      Retention and deletion affect PostgreSQL only. ActivityWatch and local
      queues are independent. Remote deletion prevents replay of deleted UTC
      hours. Revoke a device to stop future uploads; pause from its local
      bridge.
    </p>
  </section>
</template>

<style scoped src="./digital-page.css"></style>
