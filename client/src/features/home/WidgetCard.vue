<script setup lang="ts">
import AppIcon from "../../shared/mobile/AppIcon.vue";
import WidgetRefreshNotice from "./WidgetRefreshNotice.vue";
withDefaults(
  defineProps<{
    title: string;
    icon?: string;
    href?: string;
    context?: string;
    headingId?: string;
    headingLevel?: 2 | 3;
    tag?: "article" | "section";
    surface?: boolean;
    refreshError?: string;
    refreshBusy?: boolean;
  }>(),
  { headingLevel: 3, tag: "article", surface: true },
);
defineEmits<{ retry: [] }>();
</script>
<template>
  <component :is="tag" :class="{ 'home-card': surface }" data-widget-shell>
    <component
      :is="href && !$slots.controls ? 'a' : 'header'"
      :href="href && !$slots.controls ? href : undefined"
      class="home-card-heading"
      data-widget-region="header"
    >
      <component :is="'h' + headingLevel" :id="headingId"
        ><AppIcon v-if="icon" :name="icon" />{{ title }}</component
      >
      <span v-if="context" class="widget-heading-context">{{ context }}</span>
      <div v-if="$slots.controls" class="widget-header-controls">
        <slot name="controls" />
      </div>
      <AppIcon v-if="href && !$slots.controls" name="right" :size="18" />
    </component>
    <div class="widget-card-body" data-widget-region="body">
      <slot /><WidgetRefreshNotice
        v-if="refreshError"
        :message="refreshError"
        :busy="refreshBusy"
        :title="title"
        @retry="$emit('retry')"
      />
    </div>
    <footer
      v-if="$slots.footer"
      class="widget-footer"
      data-widget-region="footer"
    >
      <slot name="footer" />
    </footer>
  </component>
</template>
