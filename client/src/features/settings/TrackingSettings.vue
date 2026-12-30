<script setup lang="ts">
import { computed } from "vue";
import { appGrants, appUser } from "../../shared/mobile/access";
import NutritionTargets from "./NutritionTargets.vue";
import NutrientTargets from "./NutrientTargets.vue";
import PreferredSleepTime from "./PreferredSleepTime.vue";
import OccupancyDisplaySettings from "./OccupancyDisplaySettings.vue";
const nutrition = computed(
  () => appUser.value?.role === "admin" || appGrants.value?.nutrition === true,
);
const activity = computed(
  () => appUser.value?.role === "admin" || appGrants.value?.boostcamp === true,
);
</script>
<template>
  <div class="dashboard-stack">
    <NutritionTargets v-if="nutrition" />
    <NutrientTargets v-if="nutrition" />
    <PreferredSleepTime v-if="activity" />
    <OccupancyDisplaySettings v-if="activity" />
  </div>
</template>
