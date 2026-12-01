<script setup lang="ts">defineProps<{ label: string; failed?: boolean }>();</script>
<template><p class="connection-status" :class="{ 'connection-failed': failed }" role="status"><span aria-hidden="true"></span>{{ label }}</p></template>
