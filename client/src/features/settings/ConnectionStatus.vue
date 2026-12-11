<script setup lang="ts">
defineProps<{ label: string; failed?: boolean }>();
</script>
<template>
  <p
    class="connection-status"
    :class="{ 'connection-failed': failed }"
    role="status"
  >
    <span aria-hidden="true"></span>{{ label }}
  </p>
</template>

<style scoped>
.connection-status {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text);
}
.connection-status > span {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--muted);
}
.connection-failed {
  color: var(--danger);
}
.connection-failed > span {
  background: var(--danger);
}
</style>
