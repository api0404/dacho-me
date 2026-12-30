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
    <header class="home-card-heading" data-widget-region="header">
      <component :is="'h' + headingLevel" :id="headingId">
        <component
          :is="href ? 'a' : 'span'"
          :href="href"
          class="widget-title"
          :title="title"
        >
          <AppIcon v-if="icon" :name="icon" /><span>{{ title }}</span
          ><AppIcon v-if="href" name="right" class="widget-title-chevron" />
        </component>
      </component>
      <span v-if="context" class="widget-heading-context">{{ context }}</span>
      <div v-if="$slots.controls" class="widget-header-controls">
        <slot name="controls" />
      </div>
    </header>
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
