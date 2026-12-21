<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import { ChevronLeft, ChevronRight, Video } from "@lucide/vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { contextualBack } from "../../shared/navigation";
import { useViewState } from "../../shared/mobile/runtime";
import { journalHref } from "../journal/model";
import SetTable from "./SetTable.vue";
import {
  dateLabel,
  durationLabel,
  loadType,
  number,
  range,
  sessionLabel,
  sessionPlanLabel,
  sessionTime,
  setLabel,
  type Exercise,
  type Session,
  type SetEntry,
} from "./model";

const props = defineProps<{
  session: Session;
  canUseJournal: boolean;
  canUseMedia: boolean;
  mediaCount: (set: SetEntry) => number;
  mediaHref: (exercise?: Exercise, set?: SetEntry) => string;
  sessionHref: (id: string) => string;
  exerciseHref: (id: string) => string;
}>();
const emit = defineEmits<{ navigate: [MouseEvent] }>();
const pager = ref<HTMLElement>();
const height = ref<number>();
const saved = useViewState<number>("workout-exercise:" + props.session.id, 0);
const selected = computed(() =>
  Math.max(0, Math.min(saved.value, props.session.exercises.length - 1)),
);
const metadata = computed(() =>
  [sessionTime(props.session), sessionPlanLabel(props.session)]
    .filter(Boolean)
    .join(" · "),
);
const adherence = computed(() => props.session.adherence);
const duration = computed(() => props.session.durationSeconds ?? 0);
let monitor: ResizeObserver | undefined;
let frame = 0;
const panel = (index: number) =>
  pager.value?.children[index] as HTMLElement | undefined;
function measure() {
  const active = panel(selected.value);
  if (!active) return;
  height.value = Math.ceil(active.getBoundingClientRect().height);
}
function observeActive() {
  monitor?.disconnect();
  const active = panel(selected.value);
  if (active) monitor?.observe(active);
  measure();
}
function scrollToExercise(index: number, smooth = true) {
  const target = panel(index);
  const viewport = pager.value;
  if (!target || !viewport) return;
  const left =
    target.getBoundingClientRect().left -
    viewport.getBoundingClientRect().left +
    viewport.scrollLeft;
  viewport.scrollTo({
    left,
    behavior:
      smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "smooth"
        : "instant",
  });
  if (!smooth) saved.value = index;
}
function onScroll() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const viewport = pager.value;
    if (viewport?.clientWidth)
      saved.value = Math.round(viewport.scrollLeft / viewport.clientWidth);
  });
}
function onKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (
    (event.target as HTMLElement)?.closest(
      "input,textarea,select,[contenteditable=true]",
    )
  )
    return;
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  scrollToExercise(selected.value + (event.key === "ArrowRight" ? 1 : -1));
}
watch(selected, observeActive, { flush: "post" });
onMounted(async () => {
  monitor = new ResizeObserver(measure);
  await nextTick();
  scrollToExercise(selected.value, false);
  observeActive();
});
onBeforeUnmount(() => {
  monitor?.disconnect();
  cancelAnimationFrame(frame);
});

function setSummary(exercise: Exercise) {
  const set = exercise.performance?.bestSet;
  return set
    ? [
        set.load === null ? null : setLabel(set, exercise.mode),
        set.reps === null
          ? null
          : `${number(set.reps)}${set.load === null ? " reps" : ""}`,
      ]
        .filter(Boolean)
        .join(" × ") || "—"
    : "—";
}
function effortUnit(exercise: Exercise) {
  return exercise.mode === "dumbbell"
    ? "kg / dumbbell"
    : exercise.mode === "weighted"
      ? "kg added"
      : "kg";
}
function plannedReps(exercise: Exercise) {
  const target = exercise.target;
  if (!target) return null;
  if (target.reps.some((value) => value !== null)) return range(target.reps);
  const values = target.prescriptions?.map((set) => {
    if (
      !["rep", "reps", "reps_range", "repetition", "repetitions"].includes(
        set.targetType.toLowerCase(),
      )
    )
      return null;
    return range([set.targetMin ?? set.target, set.targetMax ?? set.target]);
  });
  return values?.some((value) => value !== null && value !== "—")
    ? values.map((value) => value ?? "—").join(" / ")
    : null;
}
function recordedReps(exercise: Exercise) {
  return exercise.sets
    .filter((set) => set.setType !== "warmup")
    .map((set) => number(set.reps))
    .join(" / ");
}
const signed = (value: number) => (value > 0 ? "+" : "") + number(value);
</script>

<template>
  <article class="workout-detail" @keydown="onKey">
    <a
      href="/training#sessions"
      data-app-navigation="ignore"
      class="workout-back"
      @click.prevent="contextualBack('/training#sessions')"
    >
      <ChevronLeft :size="18" aria-hidden="true" /> Sessions
    </a>
    <header>
      <h1>{{ sessionLabel(session) }}</h1>
      <p class="muted workout-metadata">{{ metadata }}</p>
      <dl class="workout-kpis">
        <div>
          <dt>Duration</dt>
          <dd :title="durationLabel(duration)">
            {{
              durationLabel(
                duration >= 60 ? Math.floor(duration / 60) * 60 : duration,
              )
            }}
          </dd>
        </div>
        <div>
          <dt>Sets</dt>
          <dd>{{ session.count }}</dd>
        </div>
        <div>
          <dt>Exercises</dt>
          <dd>{{ session.exercises.length }}</dd>
        </div>
        <div v-if="adherence">
          <dt>Plan sets</dt>
          <dd>{{ adherence.matched }}/{{ adherence.prescribed }}</dd>
        </div>
      </dl>
      <div v-if="canUseJournal || canUseMedia" class="workout-actions">
        <a
          v-if="canUseJournal"
          :href="journalHref('workout', session.id, session.day)"
          @click="emit('navigate', $event)"
        >
          <AppIcon name="journal" :size="17" /> Journal
        </a>
        <a
          v-if="canUseMedia"
          :href="mediaHref()"
          @click="emit('navigate', $event)"
        >
          <Video :size="17" aria-hidden="true" /> Recordings
        </a>
      </div>
      <details
        v-if="
          adherence &&
          (adherence.skipped.length ||
            adherence.incomplete.length ||
            adherence.additional.length ||
            adherence.substitutions.length ||
            adherence.ambiguous)
        "
        class="workout-adherence"
      >
        <summary>Plan comparison</summary>
        <p v-if="adherence.skipped.length">
          Skipped · {{ adherence.skipped.join(", ") }}
        </p>
        <p v-if="adherence.incomplete.length">
          Incomplete · {{ adherence.incomplete.join(", ") }}
        </p>
        <p v-if="adherence.additional.length">
          Unmatched or added · {{ adherence.additional.join(", ") }}
        </p>
        <p v-if="adherence.substitutions.length">
          Substituted ·
          {{
            adherence.substitutions
              .map((item) => item.planned + " → " + item.recorded)
              .join(", ")
          }}
        </p>
        <p v-if="adherence.ambiguous">
          Ambiguous prescription matches · {{ adherence.ambiguous }}
        </p>
      </details>
    </header>

    <section
      v-if="session.exercises.length"
      class="workout-exercises page-section-flush"
      aria-label="Exercises"
    >
      <div class="workout-pager-navigation">
        <p aria-live="polite">
          Exercise {{ selected + 1 }} of {{ session.exercises.length }}
        </p>
        <div>
          <button
            type="button"
            aria-label="Previous exercise"
            :disabled="selected === 0"
            @click="scrollToExercise(selected - 1)"
          >
            <ChevronLeft :size="20" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Next exercise"
            :disabled="selected === session.exercises.length - 1"
            @click="scrollToExercise(selected + 1)"
          >
            <ChevronRight :size="20" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div class="workout-segments" aria-label="Choose exercise">
        <button
          v-for="(exercise, index) in session.exercises"
          :key="exercise.series"
          type="button"
          :aria-label="`Exercise ${index + 1}: ${exercise.name}`"
          :aria-current="index === selected ? 'step' : undefined"
          @click="scrollToExercise(index)"
        />
      </div>
      <div
        ref="pager"
        class="workout-pager"
        role="region"
        aria-label="Exercise pages"
        tabindex="0"
        :style="{ height: height ? height + 'px' : undefined }"
        @scroll.passive="onScroll"
      >
        <section
          v-for="(exercise, index) in session.exercises"
          :key="exercise.series"
          class="workout-slide page-section-flush"
          :inert="index !== selected"
        >
          <h2>
            <a
              :href="exerciseHref(exercise.series)"
              @click="emit('navigate', $event)"
              >{{ exercise.name }}</a
            >
          </h2>
          <p class="muted workout-metadata">
            {{ loadType(exercise.mode)
            }}{{ exercise.perSide ? " · per side" : "" }} ·
            {{ exercise.sets.length }}
            {{ exercise.sets.length === 1 ? "set" : "sets" }}
          </p>
          <dl class="workout-kpis exercise-kpis">
            <div>
              <dt>Best set</dt>
              <dd>{{ setSummary(exercise) }}</dd>
            </div>
            <div v-if="exercise.performance?.estimate != null">
              <dt>Estimated 1RM</dt>
              <dd>
                {{ number(exercise.performance.estimate) }}
                {{ effortUnit(exercise) }}
              </dd>
            </div>
          </dl>
          <p v-if="exercise.performance?.previous" class="workout-previous">
            <a
              :href="sessionHref(exercise.performance.previous.id)"
              @click="emit('navigate', $event)"
              >Previous · {{ dateLabel(exercise.performance.previous.day) }}</a
            >
            <span
              >{{ number(exercise.performance.previous.value) }}
              {{
                exercise.performance.metric === "reps"
                  ? "reps"
                  : effortUnit(exercise)
              }}</span
            >
            <span v-if="exercise.performance.change !== null"
              >{{ signed(exercise.performance.change)
              }}<template v-if="exercise.performance.changePercent !== null">
                ({{ signed(exercise.performance.changePercent) }}%)</template
              ></span
            >
            <strong
              v-if="exercise.performance.personalRecord"
              title="Best in recorded comparable history"
              >PR</strong
            >
          </p>
          <p v-if="exercise.target" class="muted workout-target">
            Plan ·
            {{
              exercise.sets.filter((set) => set.setType !== "warmup").length
            }}/{{ exercise.target.sets }} sets
            <template v-if="plannedReps(exercise)">
              · {{ recordedReps(exercise) }} reps completed ·
              {{ plannedReps(exercise) }} planned</template
            >
            <template v-if="exercise.substitution">
              · replaces {{ exercise.target.name }}</template
            >
          </p>
          <SetTable
            :exercise="exercise"
            compare
            :media-count="canUseMedia ? mediaCount : undefined"
            :media-href="
              canUseMedia ? (set) => mediaHref(exercise, set) : undefined
            "
            @navigate="emit('navigate', $event)"
          />
          <p v-if="exercise.performance?.volume != null" class="workout-volume">
            <span class="muted">Recorded volume</span
            ><strong
              >{{ number(exercise.performance.volume) }}
              {{ effortUnit(exercise) }}</strong
            >
          </p>
        </section>
      </div>
    </section>
  </article>
</template>
