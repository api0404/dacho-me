<template>
  <div
    class="widget-metric-pair"
    :class="{ 'widget-metric-pair-split': !!$slots.secondary }"
  >
    <div class="widget-metric-pair-main"><slot /></div>
    <div v-if="$slots.secondary" class="widget-metric-pair-secondary">
      <slot name="secondary" />
    </div>
  </div>
</template>
