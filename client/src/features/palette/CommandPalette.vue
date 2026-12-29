<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  watch,
} from "vue";
import { calendarDay } from "../../shared/calendar";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { appGrants, appUser } from "../../shared/mobile/access";
import { useAccountPreference } from "../../shared/mobile/preferences";
import { mobile } from "../../shared/mobile/runtime";
import { isWorkspace, locationUrl, navigate } from "../../shared/navigation";
import {
  entryForUrl,
  noVisits,
  recentPalette,
  recordVisit,
  restoreVisits,
  searchPalette,
  type PaletteRow,
} from "../../shared/palette";
import { paletteOpen, registerPalette } from "./control";
import { paletteRegister } from "./register";
import "./palette.css";

const listId = useId();
const dialog = ref<HTMLDialogElement>();
const input = ref<HTMLInputElement>();
const list = ref<HTMLElement>();
const query = ref("");
const active = ref(0);
const today = ref(calendarDay());
// Until the keyboard reports its height, keep the input clear of where it will be.
const awaitingKeyboard = ref(false);
let keyboardTimer: ReturnType<typeof setTimeout> | undefined;

const known = new Set(paletteRegister.map((entry) => entry.id));
// Only page ids are kept, on this device. Searches and opened days are not.
const visits = useAccountPreference("palette:visits", noVisits(), (value) =>
  restoreVisits(value, known),
);
const entries = computed(() =>
  appUser.value
    ? paletteRegister.filter((entry) =>
        entry.visible((grant) =>
          appUser.value?.role === "admin"
            ? true
            : grant !== "admin" && appGrants.value?.[grant] === true,
        ),
      )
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
const recent = computed(() =>
  recentPalette(entries.value, visits.value, current.value),
);
const rows = computed(() =>
  searching.value
    ? searchPalette(entries.value, query.value, {
        today: today.value,
        counts: visits.value.counts,
        dayLabel,
      })
    : recent.value.rows,
);
const heading = computed(() =>
  searching.value
    ? "Results"
    : recent.value.recent
      ? "Recently visited"
      : "Pages",
);
const status = computed(() =>
  !searching.value
    ? ""
    : rows.value.length === 1
      ? "1 result"
      : rows.value.length + " results",
);
watch(query, () => {
  active.value = 0;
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
  active.value = 0;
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
function run(row?: PaletteRow) {
  if (!row || !paletteOpen.value) return;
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
  active.value = (active.value + step + count) % count;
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
});
onBeforeUnmount(() => {
  registerPalette();
  finish();
  window.removeEventListener("keydown", shortcut);
  window.removeEventListener("popstate", onBack);
});
</script>
<template>
  <!-- Always present: the input has to exist before the tap that focuses it. -->
  <dialog
    ref="dialog"
    class="command-palette"
    :class="{ 'is-mobile': mobile, 'awaiting-keyboard': awaitingKeyboard }"
    aria-label="Search"
    @cancel.prevent="dismiss"
    @close="!dialog?.open && dismiss()"
    @click="
      (event) => {
        if (event.target === dialog) dismiss();
      }
    "
  >
    <div class="palette-panel">
      <div class="palette-field">
        <AppIcon name="search" :size="20" />
        <input
          ref="input"
          v-model="query"
          type="text"
          role="combobox"
          aria-label="Search pages and days"
          aria-autocomplete="list"
          :aria-expanded="paletteOpen && rows.length > 0"
          :aria-controls="listId"
          :aria-activedescendant="
            rows.length ? listId + '-' + active : undefined
          "
          placeholder="Search pages or a date"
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
        <p v-if="rows.length" class="palette-heading" aria-hidden="true">
          {{ heading }}
        </p>
        <ul
          v-show="rows.length"
          :id="listId"
          ref="list"
          class="palette-list"
          role="listbox"
          :aria-label="heading"
        >
          <li
            v-for="(row, index) in paletteOpen ? rows : []"
            :id="listId + '-' + index"
            :key="row.key"
            role="option"
            :aria-selected="active === index"
            :aria-label="[...row.parents, row.title].join(', ')"
            @mousedown.prevent
            @pointermove="
              (event) => {
                if (event.pointerType === 'mouse') active = index;
              }
            "
            @click="run(row)"
          >
            <AppIcon :name="row.icon" :size="20" />
            <span
              ><template v-for="parent in row.parents" :key="parent"
                ><span class="palette-parent">{{ parent }} › </span></template
              >{{ row.title }}</span
            >
          </li>
        </ul>
        <p v-if="searching && !rows.length" class="palette-empty">
          Nothing found. Try a page such as Sleep, or a past day such as
          yesterday or 21.12.
        </p>
      </div>
      <p class="visually-hidden" role="status">{{ status }}</p>
    </div>
  </dialog>
</template>
