<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { formatNumber } from "../../shared/format";
import { scaleOffset, scaleValue, type Scale } from "./quickFood";
/** Slide or tap to set an amount. The text field beside it is the accessible control. */
const props = defineProps<{
  value: number | null;
  scale: Scale;
  disabled?: boolean;
}>();
const emit = defineEmits<{ change: [value: number] }>();
const el = ref<HTMLElement>();
const track = computed(() => scaleOffset(props.scale, props.scale.max));
const labels = computed(() => {
  const every = props.scale.step * props.scale.major;
  return Array.from(
    { length: Math.round(props.scale.max / every) + 1 },
    (_, index) => index * every,
  );
});
const at = (value: number) =>
  "calc(50% + " + (scaleOffset(props.scale, value) - track.value / 2) + "px)";
// Only a person's own movement sets the amount, not the scale following it.
let byHand = false,
  sent: number | null = null,
  pressed: { x: number; left: number; moved: boolean } | undefined;
function place() {
  if (!el.value) return;
  byHand = false;
  el.value.scrollLeft = scaleOffset(props.scale, props.value ?? 0);
}
onMounted(place);
watch(
  () => [props.value, props.scale] as const,
  ([value, scale], [, before]) => {
    if (scale === before && value === sent) return;
    sent = null;
    void nextTick(place);
  },
);
function send(value: number) {
  if (value === props.value || props.disabled) return;
  sent = value;
  emit("change", value);
}
function slide() {
  if (byHand && el.value) send(scaleValue(props.scale, el.value.scrollLeft));
}
function hold() {
  byHand = true;
}
function press(event: PointerEvent) {
  hold();
  pressed = {
    x: event.clientX,
    left: el.value?.scrollLeft ?? 0,
    moved: false,
  };
}
// Touch scrolls by itself. A mouse has to drag.
function drag(event: PointerEvent) {
  if (!pressed || !el.value || event.pointerType !== "mouse") return;
  if (event.buttons !== 1) return;
  const distance = event.clientX - pressed.x;
  if (Math.abs(distance) > 3) pressed.moved = true;
  el.value.scrollLeft = pressed.left - distance;
}
function tap(event: MouseEvent) {
  const moved = pressed?.moved;
  pressed = undefined;
  if (moved || !el.value || props.disabled) return;
  const box = el.value.getBoundingClientRect();
  const offset = el.value.scrollLeft + event.clientX - box.left - box.width / 2;
  if (offset < 0 || offset > track.value) return;
  emit("change", scaleValue(props.scale, offset));
}
</script>
<template>
  <div class="amount-scale" aria-hidden="true">
    <div
      ref="el"
      class="amount-scale-view"
      tabindex="-1"
      @scroll.passive="slide"
      @wheel.passive="hold"
      @touchstart.passive="hold"
      @pointerdown="press"
      @pointermove="drag"
      @click="tap"
    >
      <div
        class="amount-scale-track"
        :style="{ '--track': track + 'px', '--gap': scale.gap + 'px' }"
      >
        <i
          v-for="mark in scale.marks"
          :key="'mark' + mark"
          class="amount-scale-mark"
          :style="{ left: at(mark) }"
        /><span
          v-for="label in labels"
          :key="label"
          :style="{ left: at(label) }"
          >{{ formatNumber(label, 1) }}</span
        >
      </div>
    </div>
  </div>
</template>
<style>
.amount-scale {
  position: relative;
  margin-inline: calc(-1 * var(--home-card-padding, 16px));
  mask-image: linear-gradient(90deg, #0000, #000 30% 70%, #0000);
}
.amount-scale::after {
  content: "";
  position: absolute;
  inset: 0 auto auto calc(50% - 1px);
  width: 3px;
  height: 32px;
  border-radius: 2px;
  background: var(--text);
  pointer-events: none;
}
.amount-scale-view {
  overflow: auto hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  touch-action: pan-x pan-y;
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
  outline: 0;
}
.amount-scale-view::-webkit-scrollbar {
  display: none;
}
.amount-scale-track {
  position: relative;
  width: calc(100% + var(--track));
  height: 58px;
}
.amount-scale-track::before {
  content: "";
  position: absolute;
  top: 8px;
  left: calc(50% - var(--track) / 2);
  width: calc(var(--track) + 1px);
  height: 16px;
  background: repeating-linear-gradient(
    90deg,
    color-mix(in srgb, var(--control) 75%, var(--panel)) 0 1px,
    #0000 1px var(--gap)
  );
}
.amount-scale-mark {
  position: absolute;
  top: 8px;
  width: 3px;
  height: 16px;
  margin-left: -1px;
  border-radius: 2px;
  background: var(--accent-secondary);
}
.amount-scale-track > span {
  position: absolute;
  top: 38px;
  width: 60px;
  margin-left: -30px;
  color: var(--muted);
  font-size: 0.8rem;
  line-height: 16px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
</style>
