<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ name: string }>();
// Geometry identifiers are independent of measurement profile ordering.
const known = [
  "Height",
  "Bideltoid width",
  "Shoulder circumference",
  "Chest circumference",
  "Upper arm circumference",
  "Forearm circumference",
  "Neck circumference",
  "Waist circumference",
  "Hip circumference",
  "Thigh circumference",
  "Calf circumference",
];
const index = computed(() => known.indexOf(props.name));
const framing = computed(() => {
  if (index.value === 0) return "0 0 220 310";
  if (index.value === 4) return "0 0 205 190";
  if (index.value >= 9) return "35 155 150 155";
  if (index.value >= 7) return "40 105 140 105";
  return "15 0 190 190";
});
const rings: Record<number, { back: string; front: string }> = {
  2: { back: "M50 83 Q110 68 170 83", front: "M50 83 Q110 98 170 83" },
  3: { back: "M78 89 Q110 79 142 89", front: "M78 89 Q110 99 142 89" },
  4: {
    back: "M44 65 C39 74 43 88 52 95",
    front: "M44 65 C53 71 58 86 52 95",
  },
  5: { back: "M44 139 Q54 133 63 139", front: "M44 139 Q54 145 63 139" },
  6: { back: "M99 49 Q110 44 121 49", front: "M99 49 Q110 54 121 49" },
  7: { back: "M82 124 Q110 116 138 124", front: "M82 124 Q110 132 138 124" },
  8: { back: "M76 156 Q110 145 144 156", front: "M76 156 Q110 166 144 156" },
  9: { back: "M78 190 Q92 183 106 190", front: "M78 190 Q92 197 106 190" },
  10: { back: "M80 251 Q92 245 103 251", front: "M80 251 Q92 257 103 251" },
};
const ring = computed(() => rings[index.value]);
// Keep the flexed arm and torso in one outline to avoid a visible shoulder seam.
const torsoPath = computed(() => {
  const leftSide =
    index.value === 4
      ? "C62 59 56 60 51 65 C44 63 38 65 32 70 C31 59 33 48 36 41 L44 40 Q48 39 48 35 L45 28 Q43 24 39 24 L28 28 Q23 30 21 37 C16 49 12 64 11 77 Q9 87 18 91 C29 96 43 97 56 95 Q67 93 78 89"
      : "Q78 80 78 89";
  return `M100 43 L99 52 Q84 52 73 63 ${leftSide} L84 120 Q76 140 76 156 Q75 176 78 192 L82 222 Q83 230 81 239 Q79 250 81 262 L84 286 L76 296 Q74 302 81 302 L98 302 L100 284 Q104 261 103 250 L102 222 L106 191 L110 171 L114 191 L118 222 L117 250 Q116 261 120 284 L122 302 L139 302 Q146 302 144 296 L136 286 L139 262 Q141 250 139 239 Q137 230 138 222 L142 192 Q145 176 144 156 Q144 140 136 120 L142 89 Q142 80 147 63 Q136 52 121 52 L120 43 Z`;
});
</script>

<template>
  <div v-if="name === 'blood-pressure'" class="measurement-illustration">
    <svg
      viewBox="0 0 280 150"
      role="img"
      aria-label="Seated blood pressure measurement with supported arm"
    >
      <g
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <circle cx="62" cy="28" r="15" />
        <path
          d="M57 44 L47 85 L85 92 L106 132 H146 M39 49 V116 H86 M86 116 V143 M39 116 V143 M47 85 L39 112 M66 50 L82 79 H135 M119 88 H258 M139 88 V144 M242 88 V144"
        />
        <rect x="187" y="46" width="59" height="39" rx="6" />
        <path d="M187 72 C153 72 163 39 85 61" stroke-dasharray="4 3" />
        <rect
          x="64"
          y="58"
          width="23"
          height="14"
          rx="3"
          transform="rotate(58 75 65)"
          fill="currentColor"
        />
        <path d="M80 79 H168" stroke-dasharray="3 4" />
      </g>
      <text
        x="216"
        y="61"
        font-size="9"
        text-anchor="middle"
        fill="currentColor"
      >
        SYS
      </text>
      <text
        x="216"
        y="73"
        font-size="9"
        text-anchor="middle"
        fill="currentColor"
      >
        DIA
      </text>
    </svg>
    <small>Seated position · supported arm at heart level</small>
  </div>
  <div v-else-if="index >= 0" class="measurement-illustration">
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
          d="M73 63 Q59 58 52 72 Q48 87 47 100 L48 126 Q44 134 44 139 L42 153 Q40 162 43 171 L49 177 Q54 178 56 171 L60 149 Q63 138 65 126 L67 103 L78 89 Q78 80 73 63 Z"
        />
        <path
          d="M147 63 Q161 58 168 72 Q172 87 173 100 L172 126 Q176 134 176 139 L178 153 Q180 162 177 171 L171 177 Q166 178 164 171 L160 149 Q157 138 155 126 L153 103 L142 89 Q142 80 147 63 Z"
        />
      </g>
      <g class="contours">
        <path
          d="M110 57 V110 M80 77 Q92 89 107 83 M113 83 Q128 89 140 77 M110 124 V128 M84 221 Q92 224 100 221 M120 221 Q128 224 136 221"
        />
        <path
          v-if="index === 4"
          d="M51 65 Q67 61 78 89 M32 70 Q29 76 25 78 M37 33 L40 40 M42 31 L45 39"
          stroke-linecap="round"
        />
      </g>
      <g v-if="index === 0" class="measure">
        <path
          d="M44 2 V302 M38 10 L44 2 L50 10 M38 294 L44 302 L50 294 M44 2 H92 M44 302 H78"
        />
      </g>
      <g v-else-if="index === 1" class="measure">
        <path
          d="M50 43 V83 M170 43 V83 M50 44 H170 M57 38 L50 44 L57 50 M163 38 L170 44 L163 50"
        />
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
