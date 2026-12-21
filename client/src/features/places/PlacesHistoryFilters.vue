<script setup lang="ts">
import DateRangePicker from "../../shared/DateRangePicker.vue";
import type { Config } from "./model";

defineProps<{ config: Pick<Config, "devices" | "zones" | "categories"> }>();
const from = defineModel<string>("from", { required: true });
const to = defineModel<string>("to", { required: true });
const device = defineModel<string>("device", { required: true });
const zone = defineModel<string>("zone", { required: true });
const category = defineModel<string>("category", { required: true });
const emit = defineEmits<{ apply: [] }>();
</script>

<template>
  <form
    id="places-history-filters"
    class="places-form"
    @submit.prevent="emit('apply')"
  >
    <div class="places-grid two">
      <DateRangePicker
        v-model:from="from"
        v-model:to="to"
        required
      />
      <label
        >Device<select
          v-model="device"
          aria-label="Device"
        >
          <option value="">All devices</option>
          <option
            v-for="item in config.devices"
            :key="item.id"
            :value="item.id"
          >
            {{ item.name }}
          </option>
        </select></label
      >
      <label
        >Zone<select
          v-model="zone"
          aria-label="Zone"
        >
          <option value="">All zones</option>
          <option
            v-for="item in config.zones"
            :key="item.id"
            :value="item.id"
          >
            {{ item.name }}
          </option>
        </select></label
      >
      <label
        >Category<select
          v-model="category"
          aria-label="Category"
        >
          <option value="">All categories</option>
          <option v-for="item in config.categories" :key="item">
            {{ item }}
          </option>
        </select></label
      >
    </div>
    <button type="submit">Apply filters</button>
  </form>
</template>
