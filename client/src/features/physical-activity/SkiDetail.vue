<script setup lang="ts">
import { ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
type Graph = {
  minY?: number;
  maxY?: number;
  graphData: { x: number; y: number; time?: string; lift?: string }[];
};
type Record = {
  id: string;
  summary: {
    verticalMeters?: number;
    slopeDistance?: number;
    liftCount?: number;
  };
  graph?: Graph | null;
};
const props = defineProps<{ id: string; reviewRequired: boolean }>();
const records = ref<Record[]>(),
  error = ref(""),
  source = ref("");
watch(
  () => props.id,
  async (id) => {
    records.value = undefined;
    error.value = "";
    try {
      const result = await apiJson<{ records: Record[] }>(
        "/training/sports/skiline/" + encodeURIComponent(id),
      );
      if (props.id === id) {
        records.value = result.records;
        source.value = result.records[0]?.id ?? "";
      }
    } catch (e) {
      if (props.id === id)
        error.value =
          e instanceof Error ? e.message : "Could not load ski data.";
    }
  },
  { immediate: true },
);
const n = (x: number | undefined) =>
  x === undefined
    ? "—"
    : new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(x);
function profile(g: Graph) {
  if (
    g.graphData.length < 2 ||
    g.minY === undefined ||
    g.maxY === undefined ||
    g.maxY <= g.minY
  )
    return "";
  const first = g.graphData[0].x,
    last = g.graphData.at(-1)!.x;
  if (
    last <= first ||
    g.graphData.some(
      (p, i) => p.y < 0 || p.y > 1000 || (i > 0 && p.x < g.graphData[i - 1].x),
    )
  )
    return "";
  return g.graphData
    .map(
      (p) =>
        30 +
        ((p.x - first) / (last - first)) * 285 +
        "," +
        (8 + (p.y / 1000) * 100),
    )
    .join(" ");
}
</script>
<template>
  <InlineNotice v-if="error" tone="error">{{ error }}</InlineNotice>
  <LoadingSkeleton
    v-else-if="!records"
    layout="chart"
    label="Loading ski profile…"
  />
  <template v-else>
    <InlineNotice v-if="reviewRequired"
      >Overlapping records may represent the same outing. Do not add them
      together.</InlineNotice
    >
    <section
      v-for="record in records.filter((r) => r.id === source)"
      :key="record.id"
      class="sport-detail-section"
    >
      <h2>Ski day</h2>
      <dl class="workout-kpis ski-kpis">
        <div>
          <dt>Vertical</dt>
          <dd>{{ n(record.summary.verticalMeters) }} m</dd>
        </div>
        <div>
          <dt>Piste distance</dt>
          <dd>
            {{
              n(
                record.summary.slopeDistance === undefined
                  ? undefined
                  : record.summary.slopeDistance / 1000,
              )
            }}
            km
          </dd>
        </div>
        <div>
          <dt>Lift rides</dt>
          <dd>{{ n(record.summary.liftCount) }}</dd>
        </div>
      </dl>
      <template v-if="record.graph && profile(record.graph)">
        <h3>Altitude profile</h3>
        <svg
          viewBox="0 0 320 128"
          role="img"
          aria-label="Modelled Skiline altitude profile"
          class="activity-ski-chart"
        >
          <g v-for="fraction in [0, 0.5, 1]" :key="fraction">
            <line
              x1="30"
              x2="315"
              :y1="8 + 100 * fraction"
              :y2="8 + 100 * fraction"
              stroke="currentColor"
              opacity=".15"
            />
            <text
              x="0"
              :y="12 + 100 * fraction"
              font-size="8"
              fill="currentColor"
            >
              {{
                Math.round(
                  record.graph.maxY! -
                    (record.graph.maxY! - record.graph.minY!) * fraction,
                )
              }}
            </text>
          </g>
          <polyline
            :points="profile(record.graph)"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            vector-effect="non-scaling-stroke"
          />
          <text x="30" y="124" font-size="9" fill="currentColor">
            {{ record.graph.graphData.find((p) => p.time)?.time }}
          </text>
          <text
            x="315"
            y="124"
            text-anchor="end"
            font-size="9"
            fill="currentColor"
          >
            {{
              [...record.graph.graphData].reverse().find((p) => p.time)?.time
            }}
          </text>
        </svg>
        <p class="muted sport-source">
          Modelled profile and piste distance · Skiline, not GPS
        </p>
        <h3>Lift history</h3>
        <ol class="ski-lifts">
          <li
            v-for="(point, index) in record.graph.graphData.filter(
              (p) => p.lift,
            )"
            :key="index"
          >
            <time>{{ point.time ?? "—" }}</time
            ><span>{{ point.lift }}</span>
          </li>
        </ol>
      </template>
    </section>
    <details class="sport-detail-section sport-source-records">
      <summary>Source records · {{ records.length }}</summary>
      <label v-if="records.length > 1"
        >Provider record<select v-model="source">
          <option v-for="r in records" :key="r.id" :value="r.id">
            {{ r.id }}
          </option>
        </select></label
      >
      <p v-else class="muted">Record {{ records[0]?.id }}</p>
      <p class="muted">One canonical activity</p>
    </details>
  </template>
</template>
