<script setup lang="ts">
import type { WidgetRow } from "./widgetModels";
import WidgetRecordList from "./WidgetRecordList.vue";
defineProps<{ rows: WidgetRow[] }>();
</script>
<template><WidgetRecordList :rows="rows" kind="ranking" /></template>
