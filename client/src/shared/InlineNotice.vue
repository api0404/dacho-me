<script setup lang="ts">
withDefaults(defineProps<{ tone?: "neutral" | "error" }>(), {
  tone: "neutral",
});
</script>

<template>
  <p
    class="inline-notice"
    :data-tone="tone"
    :role="tone === 'error' ? 'alert' : 'status'"
  >
    <slot />
  </p>
</template>
