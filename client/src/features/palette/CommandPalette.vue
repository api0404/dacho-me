<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  watch,
} from "vue";
import { apiJson } from "../../shared/api";
import { calendarDay } from "../../shared/calendar";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { appGrants, appUser } from "../../shared/mobile/access";
import { useAccountPreference } from "../../shared/mobile/preferences";
import { mobile } from "../../shared/mobile/runtime";
import { isWorkspace, locationUrl, navigate } from "../../shared/navigation";
import {
  entryForUrl,
  frequentFoods,
  noVisits,
  recentPalette,
  recordVisit,
  restoreVisits,
  searchPalette,
  type PaletteAccess,
  type PaletteRow,
} from "../../shared/palette";
import { affectedDomains } from "../../shared/records";
import { loggable, type Food } from "../nutrition/types";
import { paletteOpen, registerPalette } from "./control";
import LogFood from "./LogFood.vue";
import LogWeight from "./LogWeight.vue";
import { paletteRegister } from "./register";
import "./palette.css";

const listId = useId();
const dialog = ref<HTMLDialogElement>();
const input = ref<HTMLInputElement>();
const list = ref<HTMLElement>();
const query = ref("");
const active = ref(0);
const logFood = ref<InstanceType<typeof LogFood>>();
// Set while the amount of one food is chosen.
const food = shallowRef<Food>();
// Set while a typed weight is reviewed.
const weight = ref<number>();
const today = ref(calendarDay());
// Until the keyboard reports its height, keep the input clear of where it will be.
const awaitingKeyboard = ref(false);
let keyboardTimer: ReturnType<typeof setTimeout> | undefined;

const known = new Set(paletteRegister.map((entry) => entry.id));
// Only page ids are kept, on this device. Searches and opened days are not.
const visits = useAccountPreference("palette:visits", noVisits(), (value) =>
  restoreVisits(value, known),
);
const allowed: PaletteAccess = (grant) =>
  appUser.value?.role === "admin" ||
  (grant !== "admin" && appGrants.value?.[grant] === true);
const entries = computed(() =>
  appUser.value
    ? paletteRegister.filter((entry) => entry.visible(allowed))
    : [],
);
const current = computed(() =>
  isWorkspace(locationUrl.value.pathname)
    ? entryForUrl(entries.value, locationUrl.value)?.id
    : undefined,
);
watch(
  [current, () => appUser.value?.id],
  ([id]) => {
    if (id && visits.value.recent[0] !== id)
      visits.value = recordVisit(visits.value, id);
  },
  { immediate: true },
);

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const dayLabel = (day: string) =>
  dayFormat.format(new Date(day + "T12:00:00Z"));
const searching = computed(() => !!query.value.trim());

// The catalog is read once and kept in memory until a nutrition record changes.
const foods = shallowRef<Food[]>();
const foodsFailed = ref(false);
let foodsStale = true;
let foodsRequest: Promise<void> | undefined;
const foodsAllowed = computed(() => allowed("nutrition"));
function loadFoods() {
  if (!foodsAllowed.value || !foodsStale || foodsRequest) return;
  const owner = appUser.value?.id;
  foodsStale = false;
  foodsFailed.value = false;
  foodsRequest = apiJson<{ foods: Food[] }>("/nutrition/foods")
    .then((result) => {
      if (appUser.value?.id === owner)
        foods.value = result.foods.filter(loggable);
    })
    .catch(() => {
      foodsStale = true;
      foodsFailed.value = !foods.value;
    })
    .finally(() => {
      foodsRequest = undefined;
    });
}
function recordsChanged(event: Event) {
  const path = (event as CustomEvent<{ path?: string }>).detail?.path;
  if (affectedDomains(path).includes("nutrition")) foodsStale = true;
}
watch([() => appUser.value?.id, foodsAllowed], () => {
  foods.value = undefined;
  foodsStale = true;
});

const groups = computed(() => {
  if (searching.value) {
    const { rows, selected } = searchPalette(entries.value, query.value, {
      today: today.value,
      counts: visits.value.counts,
      dayLabel,
      foods: foodsAllowed.value ? foods.value : undefined,
      weight: allowed("weight"),
    });
    return {
      selected,
      items: rows.length
        ? [{ label: selected < 0 ? "Choose one" : "Results", rows }]
        : [],
    };
  }
  const frequent =
    foodsAllowed.value && foods.value ? frequentFoods(foods.value) : [];
  const pages = recentPalette(
    entries.value,
    visits.value,
    current.value,
    frequent.length ? 4 : undefined,
  );
  return {
    selected: 0,
    items: [
      { label: pages.recent ? "Recently visited" : "Pages", rows: pages.rows },
      { label: "Log again", rows: frequent },
    ].filter((group) => group.rows.length),
  };
});
const rows = computed(() => groups.value.items.flatMap((group) => group.rows));
const indexOf = (row: PaletteRow) => rows.value.indexOf(row);
const status = computed(() =>
  !searching.value
    ? ""
    : (rows.value.length === 1 ? "1 result" : rows.value.length + " results") +
      (rows.value.length && groups.value.selected < 0
        ? ". Several foods match, choose one."
        : ""),
);
watch(
  () => [query.value, rows.value] as const,
  ([text, next], [previousText, previous]) => {
    const key = previous[active.value]?.key;
    const kept =
      text === previousText ? next.findIndex((row) => row.key === key) : -1;
    // Foods can arrive while someone is choosing. Keep the row they are on.
    active.value = kept >= 0 ? kept : groups.value.selected;
  },
  { flush: "sync" },
);
watch(query, () => {
  void nextTick(() => {
    if (list.value) list.value.scrollTop = 0;
  });
});

const historyKey = crypto.randomUUID();
let overflow = "";
let ownsHistory = false;
// Everything up to focus() has to run inside the tap; see openPalette().
function open() {
  if (
    !dialog.value ||
    !input.value ||
    !appUser.value ||
    document.querySelector("dialog[open]")
  )
    return;
  query.value = "";
  leaveStep();
  active.value = 0;
  loadFoods();
  today.value = calendarDay();
  overflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  // Back closes only the palette, as in the other sheets.
  history.pushState(
    { ...history.state, dachoSheet: historyKey },
    "",
    location.href,
  );
  ownsHistory = true;
  if (mobile.value && window.matchMedia("(pointer: coarse)").matches) {
    awaitingKeyboard.value = true;
    dialog.value.classList.add("awaiting-keyboard");
    window.visualViewport?.addEventListener("resize", keyboardShown);
    keyboardTimer = setTimeout(keyboardShown, 800);
  }
  dialog.value.showModal();
  input.value.focus({ preventScroll: true });
  paletteOpen.value = true;
}
function keyboardShown() {
  clearTimeout(keyboardTimer);
  window.visualViewport?.removeEventListener("resize", keyboardShown);
  awaitingKeyboard.value = false;
}
function finish() {
  if (!paletteOpen.value) return;
  paletteOpen.value = false;
  keyboardShown();
  document.body.style.overflow = overflow;
  dialog.value?.close();
}
function dismiss() {
  if (!paletteOpen.value) return;
  const back = ownsHistory && history.state?.dachoSheet === historyKey;
  ownsHistory = false;
  finish();
  if (back) history.back();
}
function onBack() {
  if (paletteOpen.value && history.state?.dachoSheet !== historyKey) {
    ownsHistory = false;
    finish();
  }
}
function leaveStep() {
  food.value = undefined;
  weight.value = undefined;
  // Shown before the next render, so the search can take the focus at once.
  dialog.value?.classList.remove("is-logging", "is-weighing");
}
function backToSearch() {
  leaveStep();
  input.value?.focus({ preventScroll: true });
}
function chooseFood(id: string) {
  food.value = foods.value?.find((item) => item.id === id);
  if (!food.value) return;
  // Shown before the next render, because focus has to move within this tap.
  dialog.value?.classList.add("is-logging");
  logFood.value?.focus();
}
function run(row?: PaletteRow) {
  if (!row || !paletteOpen.value) return;
  if (row.foodId) chooseFood(row.foodId);
  weight.value = row.weight;
  if (!row.href) return;
  ownsHistory = false;
  finish();
  const target = new URL(row.href, location.href);
  if (!isWorkspace(target.pathname)) {
    location.replace(target.href);
    return;
  }
  // This replaces the history entry of the palette, unless the page is already open.
  navigate(target.href);
  if (history.state?.dachoSheet === historyKey) history.back();
}
function move(step: number) {
  const count = rows.value.length;
  if (!count) return;
  active.value =
    active.value < 0
      ? step > 0
        ? 0
        : count - 1
      : (active.value + step + count) % count;
  void nextTick(() =>
    list.value
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" }),
  );
}
function key(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === "Enter") {
    event.preventDefault();
    if (!event.repeat) run(rows.value[active.value]);
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    // On the phone the list grows upwards from the input.
    move((event.key === "ArrowDown") === mobile.value ? -1 : 1);
  }
}
function shortcut(event: KeyboardEvent) {
  if (
    !(event.metaKey || event.ctrlKey) ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== "k" ||
    !appUser.value
  )
    return;
  event.preventDefault();
  if (event.repeat) return;
  if (paletteOpen.value) dismiss();
  else open();
}
watch(
  () => appUser.value?.id,
  () => dismiss(),
);
onMounted(() => {
  registerPalette(open);
  window.addEventListener("keydown", shortcut);
  window.addEventListener("popstate", onBack);
  window.addEventListener("dacho:data-changed", recordsChanged);
});
onBeforeUnmount(() => {
  registerPalette();
  finish();
  window.removeEventListener("keydown", shortcut);
  window.removeEventListener("popstate", onBack);
  window.removeEventListener("dacho:data-changed", recordsChanged);
});
</script>
<template>
  <!-- Always present: the input has to exist before the tap that focuses it. -->
  <dialog
    ref="dialog"
    class="command-palette"
    :class="{
      'is-mobile': mobile,
      'awaiting-keyboard': awaitingKeyboard,
      'is-logging': food,
      'is-weighing': weight !== undefined,
    }"
    aria-label="Search"
    @cancel.prevent="food || weight !== undefined ? backToSearch() : dismiss()"
    @close="!dialog?.open && dismiss()"
    @click="
      (event) => {
        if (event.target === dialog) dismiss();
      }
    "
  >
    <div class="palette-panel palette-search">
      <div class="palette-field">
        <AppIcon name="search" :size="20" />
        <input
          ref="input"
          v-model="query"
          type="text"
          role="combobox"
          :aria-label="
            foodsAllowed
              ? 'Search pages, days and foods'
              : 'Search pages and days'
          "
          aria-autocomplete="list"
          :aria-expanded="paletteOpen && rows.length > 0"
          :aria-controls="listId"
          :aria-activedescendant="
            active >= 0 && rows.length ? listId + '-' + active : undefined
          "
          :placeholder="
            foodsAllowed ? 'Pages, dates or foods' : 'Search pages or a date'
          "
          autocomplete="off"
          autocorrect="off"
          autocapitalize="none"
          spellcheck="false"
          enterkeyhint="go"
          maxlength="100"
          @keydown="key"
        />
        <button type="button" aria-label="Close search" @click="dismiss">
          <AppIcon name="close" :size="20" />
        </button>
      </div>
      <div class="palette-results">
        <div
          v-show="rows.length"
          :id="listId"
          ref="list"
          class="palette-list"
          role="listbox"
          :aria-label="searching ? 'Results' : 'Suggestions'"
        >
          <div
            v-for="group in paletteOpen ? groups.items : []"
            :key="group.label"
            class="palette-group"
            role="group"
            :aria-label="group.label"
          >
            <p class="palette-heading" aria-hidden="true">{{ group.label }}</p>
            <div class="palette-rows" role="presentation">
              <div
                v-for="row in group.rows"
                :id="listId + '-' + indexOf(row)"
                :key="row.key"
                class="palette-row"
                role="option"
                :aria-selected="active === indexOf(row)"
                :aria-label="
                  (row.href ? '' : 'Log ') +
                  [...row.parents, row.title, row.detail]
                    .filter(Boolean)
                    .join(', ')
                "
                @mousedown.prevent
                @pointermove="
                  (event) => {
                    if (event.pointerType === 'mouse') active = indexOf(row);
                  }
                "
                @click="run(row)"
              >
                <AppIcon :name="row.icon" :size="20" />
                <span class="palette-label"
                  ><template v-for="parent in row.parents" :key="parent"
                    ><span class="palette-parent"
                      >{{ parent }} ›&nbsp;</span
                    ></template
                  >{{ row.title
                  }}<span v-if="row.detail" class="palette-parent">
                    · {{ row.detail }}</span
                  ></span
                >
                <span v-if="!row.href" class="palette-detail">Log</span>
              </div>
            </div>
          </div>
        </div>
        <p v-if="searching && !rows.length" class="palette-empty">
          <template v-if="foodsAllowed && !foods && !foodsFailed"
            >Loading foods…</template
          >
          <template v-else
            >Nothing found. Try a page such as Sleep, or a past day such as
            yesterday or 21.12.</template
          >
        </p>
        <p v-if="foodsFailed" class="palette-empty">
          Your foods could not be loaded.
          <button type="button" @click="loadFoods">Retry</button>
        </p>
      </div>
      <p class="visually-hidden" role="status">{{ status }}</p>
    </div>
    <LogFood
      ref="logFood"
      :food="food"
      @back="backToSearch"
      @close="dismiss"
      @logged="dismiss"
    />
    <LogWeight
      v-if="weight !== undefined"
      :kg="weight"
      @back="backToSearch"
      @close="dismiss"
      @logged="dismiss"
    />
  </dialog>
</template>
