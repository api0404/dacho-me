<script setup lang="ts">
import { computed } from "vue";
import { bodyGroups } from "./bodyModel";

const props = defineProps<{ name: string }>();
const known = bodyGroups.flatMap((group) => group.names);
const index = computed(() => known.indexOf(props.name));
const framing = computed(() => {
  if (index.value === 0) return "0 0 220 310";
  if (index.value === 4) return "0 0 205 190";
  if (index.value >= 9) return "35 155 150 155";
  if (index.value >= 7) return "40 105 140 105";
  return "15 0 190 190";
});
const rings: Record<number, { back: string; front: string }> = {
  2: { back: "M45 73 Q110 57 175 73", front: "M45 73 Q110 89 175 73" },
  3: { back: "M76 90 Q110 79 144 90", front: "M76 90 Q110 101 144 90" },
  4: {
    back: "M43 65 C37 73 42 89 51 97",
    front: "M43 65 C52 70 57 86 51 97",
  },
  5: { back: "M40 128 Q49 124 59 128", front: "M40 128 Q49 134 59 128" },
  6: { back: "M97 45 Q110 40 123 45", front: "M97 45 Q110 51 123 45" },
  7: { back: "M82 124 Q110 115 138 124", front: "M82 124 Q110 133 138 124" },
  8: { back: "M72 157 Q110 145 148 157", front: "M72 157 Q110 169 148 157" },
  9: { back: "M73 190 Q89 182 105 190", front: "M73 190 Q89 198 105 190" },
  10: { back: "M78 251 Q89 245 100 251", front: "M78 251 Q89 257 100 251" },
};
const ring = computed(() => rings[index.value]);
// Keep the flexed arm and torso in one outline to avoid a visible shoulder seam.
const torsoPath = computed(() => {
  const leftSide =
    index.value === 4
      ? "C60 60 54 61 49 66 C42 63 35 66 29 72 C28 61 30 49 33 42 L42 41 Q47 40 47 35 L44 27 Q42 23 37 24 L25 28 Q20 30 18 37 C13 49 8 65 7 78 Q5 89 15 93 C27 98 43 99 57 96 Q68 94 76 90"
      : "Q76 82 76 90";
  return `M98 43 L97 52 Q80 52 68 64 ${leftSide} L82 124 Q72 143 72 157 Q70 179 73 190 L78 222 L78 251 L80 286 L72 296 Q70 302 78 302 L98 302 L100 282 L103 250 L101 222 L105 190 L110 172 L115 190 L119 222 L117 250 L120 282 L122 302 L142 302 Q150 302 148 296 L140 286 L142 251 L142 222 L147 190 Q150 179 148 157 Q148 143 138 124 L144 90 Q144 82 152 64 Q140 52 123 52 L122 43 Z`;
});
</script>

<template>
  <div v-if="index >= 0" class="measurement-illustration">
    <svg
      :viewBox="framing"
      role="img"
      :aria-label="'Illustration: ' + name"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g class="figure">
        <ellipse cx="110" cy="24" rx="17" ry="22" />
        <path :d="torsoPath" />
        <path
          v-if="index !== 4"
          d="M68 64 Q52 58 45 73 L39 101 L40 128 L32 157 Q29 165 33 175 L40 181 Q46 182 48 175 L53 151 L59 128 L62 103 L76 90 Q76 76 68 64 Z"
        />
        <path d="M152 64 Q168 58 175 73 L181 101 L180 128 L188 157 Q191 165 187 175 L180 181 Q174 182 172 175 L167 151 L161 128 L158 103 L144 90 Q144 76 152 64 Z" />
      </g>
      <g class="contours">
        <path d="M110 57 V112 M77 78 Q91 92 108 85 M112 85 Q129 92 143 78 M82 124 Q110 136 138 124 M110 126 V130 M81 221 H100 M120 221 H139" />
        <path
          v-if="index === 4"
          d="M49 66 Q65 62 76 90 M29 72 Q26 78 22 80 M35 33 L38 40 M40 31 L43 39"
          stroke-linecap="round"
        />
      </g>
      <g v-if="index === 0" class="measure">
        <path d="M44 2 V302 M38 10 L44 2 L50 10 M38 294 L44 302 L50 294 M44 2 H92 M44 302 H70" />
      </g>
      <g v-else-if="index === 1" class="measure">
        <path d="M45 42 V73 M175 42 V73 M45 44 H175 M52 38 L45 44 L52 50 M168 38 L175 44 L168 50" />
      </g>
      <g v-else-if="ring" class="measure">
        <path :d="ring.back" stroke-dasharray="4 4" />
        <path :d="ring.front" stroke-width="3.5" />
      </g>
    </svg>
    <small v-if="index === 0 || index === 1">Straight-line distance</small>
    <small v-else>Measuring tape · dashed line indicates the hidden side</small>
  </div>
</template>

<style scoped>
.measurement-illustration {
  display: grid;
  justify-items: center;
  gap: 0.5rem;
  color: var(--muted);
  padding: 0.75rem;
  border: 1px solid var(--line);
  border-radius: 12px;
}
.measurement-illustration svg {
  display: block;
  width: 100%;
  height: clamp(150px, 30vh, 260px);
}
.figure {
  fill: currentColor;
  fill-opacity: 0.13;
  stroke: currentColor;
  stroke-width: 1.2;
  stroke-linejoin: round;
}
.contours {
  fill: none;
  stroke: currentColor;
  stroke-opacity: 0.5;
}
.measure {
  fill: none;
  stroke: #4a93da;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.measurement-illustration small {
  text-align: center;
}
</style>
