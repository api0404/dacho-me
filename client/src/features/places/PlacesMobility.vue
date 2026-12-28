<script setup lang="ts">
import { duration, type Mobility } from "./model";
defineProps<{ data: Mobility; compact?: boolean }>();
</script>
<template>
  <dl class="places-history-stats places-mobility-stats">
    <div>
      <dt>{{ compact ? "Distance" : "Observed distance" }}</dt>
      <dd>
        {{
          data.observedMeters === null
            ? "—"
            : (data.observedMeters / 1000).toLocaleString(undefined, {
                maximumFractionDigits: 2,
              }) + " km"
        }}
      </dd>
    </div>
    <div>
      <dt>{{ compact ? "Trips" : "Estimated trips" }}</dt>
      <dd>{{ compact && data.tripCount ? "≈ " : "" }}{{ data.tripCount }}</dd>
    </div>
    <div>
      <dt>{{ compact ? "Travel time" : "Travel between places" }}</dt>
      <dd>
        {{ compact && data.travelDuration ? "≈ " : ""
        }}{{ duration(data.travelDuration) }}
      </dd>
    </div>
    <div v-if="data.commuteDuration">
      <dt>{{ compact ? "Commute" : "Estimated commute" }}</dt>
      <dd>{{ compact ? "≈ " : "" }}{{ duration(data.commuteDuration) }}</dd>
    </div>
  </dl>
  <small v-if="!compact"
    >Distance uses nearby reliable fixes from one device. Sparse reports leave
    gaps.</small
  >
  <ul v-if="!compact && data.pairs.length" class="places-list">
    <li
      v-for="pair in data.pairs"
      :key="pair.from + ':' + pair.to"
      class="places-entry"
    >
      <div>
        <strong>{{ pair.from }} → {{ pair.to }}</strong
        ><small
          >Estimated average {{ duration(pair.average)
          }}<template v-if="pair.departure">
            · Typically {{ pair.departure }}</template
          ></small
        >
      </div>
      <small>{{ pair.count }} {{ pair.count === 1 ? "trip" : "trips" }}</small>
    </li>
  </ul>
</template>
