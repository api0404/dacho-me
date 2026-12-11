<script setup lang="ts">
import GymOccupancy from "./GymOccupancy.vue";
import GymOccupancyHistory from "./GymOccupancyHistory.vue";
</script>

<template>
  <div class="dashboard-stack">
    <GymOccupancy standalone v-slot="{ studio, accuracy }">
      <GymOccupancyHistory
        :key="studio.id"
        :studio="studio"
        :accuracy="accuracy"
      />
    </GymOccupancy>
  </div>
</template>
