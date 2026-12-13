<script setup lang="ts">
import DatePicker from "../../shared/DatePicker.vue";
import PeriodSelector from "../../shared/PeriodSelector.vue";
import { useViewPreference } from "../../shared/mobile/preferences";
import PageToolbar from "../../shared/PageToolbar.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { navigate } from "../../shared/navigation";
import { useLocationUrl } from "../../shared/useLocationUrl";
import JournalContext from "../journal/JournalContext.vue";
import { appGrants, appUser } from "../../shared/mobile/access";
import {
  confirmBooking,
  pendingBooking,
  type PendingBooking,
} from "../../shared/pendingBooking";
import DecimalField from "../../shared/DecimalField.vue";
import { mobile, useViewState } from "../../shared/mobile/runtime";
import { toast } from "../../shared/mobile/toast";
import SectionHeading from "../../shared/SectionHeading.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import {
  computed,
  nextTick,
  onMounted,
  onActivated,
  reactive,
  ref,
  watch,
} from "vue";
import { apiJson } from "../../shared/api";
import JsonExportButton from "../../shared/JsonExportButton.vue";
import FoodEditor from "./FoodEditor.vue";
import FoodDiscovery from "./FoodDiscovery.vue";
import DailyIntake from "./DailyIntake.vue";
import {
  fmt,
  kcal,
  isCompleted,
  completenessLabel,
  intakeAverages,
  formatDay,
  targets,
  today,
  type Day,
  type Entry,
  type Food,
  type Goals,
  type Summary,
} from "./types";
import "./tracker.css";

const props = defineProps<{ settingsOnly?: boolean }>();
const tabs = ["Today", "History", "Foods"] as const;
type Tab = (typeof tabs)[number] | "Settings";
const { url: nutritionUrl } = useLocationUrl();
const locationHash = computed(() => nutritionUrl.value.hash.slice(1));
const currentTab = (): Tab =>
  props.settingsOnly
    ? "Settings"
    : (tabs.find((tab) => tab.toLowerCase() === locationHash.value) ?? "Today");
const tab = ref<Tab>(currentTab());
let currentDay = today();
function routeDay() {
  const value = nutritionUrl.value.searchParams.get("date");
  return value &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    value <= today()
    ? value
    : today();
}
const day = ref(routeDay());
const summary = ref<Day>();
const history = ref<Summary[]>();
const historyRanges = [7, 30];
const historyDays = useViewPreference(
  "nutrition:history-range",
  7,
  historyRanges,
);
const foods = ref<Food[]>([]);
const catalogLoaded = ref(false);
const goals = ref<Goals>(targets);
const goalsForm = ref({
  kcal: targets.kcal,
  protein: targets.protein,
  fat: targets.fat,
});
const draftCarbs = computed(() =>
  Math.round(
    (goalsForm.value.kcal -
      goalsForm.value.protein * 4 -
      goalsForm.value.fat * 9) /
      4,
  ),
);
const quickSearch = useViewState<string>("quick-search", "");
const quickList = ref<HTMLElement>();
const entryList = ref<HTMLElement>();

const expandedEntry = ref<string>();
const foodSearch = useViewState<string>("food-search", "");
const category = useViewState<string>("category", "");
const favoritesOnly = useViewPreference("nutrition:favorites-only", false, [
  false,
  true,
]);
const foodDraft = ref<Food | "new">();
const customFoodName = ref("");
const entryDraft = ref<{
  id: string;
  quantity: number | null;
  notes: string;
  revision: string;
}>();
const quantities = reactive<Record<string, number | null>>({});
const pendingFoods = reactive(new Set<string>());
const pendingEntries = reactive(
  new Map<string, { day: string; entry: Entry }>(),
);
function withEntries(value: Day, entries: Entry[]): Day {
  const totals = { ...value.totals };
  for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
    const values = entries
      .map((entry) => entry.macros[key])
      .filter((item): item is number => item != null);
    totals[key] = values.length
      ? values.reduce((sum, item) => sum + item, 0)
      : null;
  }
  return { ...value, entries, count: entries.length, totals };
}
const visibleSummary = computed(() => {
  if (!summary.value) return undefined;
  const pending = [...pendingEntries.values()]
    .filter((item) => item.day === day.value)
    .map((item) => item.entry);
  return pending.length
    ? withEntries(summary.value, [...summary.value.entries, ...pending])
    : summary.value;
});
const bookingIds = new Map<string, PendingBooking>();
const loading = ref(true);
const goalsLoaded = ref(false);
const saving = ref(false);
const feedback = ref("");
const error = ref("");
let readVersion = 0;
let lastCatalog = 0;

const categories = computed(() =>
  [...new Set(foods.value.map((food) => food.category).filter(Boolean))].sort(),
);
const normalizeFoodSearch = (value: string) =>
  value.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase()
    .replace(/ß/g, "ss").replace(/[^\p{Letter}\p{Number}]+/gu, " ").trim();
const searchMatches = (food: Food, query: string) => {
  const haystack = normalizeFoodSearch([food.name, food.brand, food.category].join(" "));
  return normalizeFoodSearch(query).split(" ").every(term => haystack.includes(term));
};
const loggable = (food: Food) =>
  !!food.unit && Object.values(food.macros).every((value) => value != null);
const matchingQuick = computed(() =>
  foods.value.filter(
    (food) => loggable(food) && searchMatches(food, quickSearch.value),
  ),
);
const quickFoods = computed(() =>
  quickSearch.value.trim()
    ? matchingQuick.value
    : matchingQuick.value.slice(0, 6),
);
const quickQuantitySize = computed(() => ({
  "--quick-number-width":
    Math.max(
      4,
      ...quickFoods.value.map(
        (food) => String(quantities[food.id] ?? "").length,
      ),
    ) + "ch",
}));
const filteredFoods = computed(() =>
  foods.value.filter(
    (food) =>
      searchMatches(food, foodSearch.value) &&
      (!category.value || food.category === category.value) &&
      (!favoritesOnly.value || food.favorite),
  ),
);
const foodsById = computed(
  () => new Map(foods.value.map((food) => [food.id, food])),
);
const optionsDate = ref<string>();
const optionsDay = computed(() =>
  history.value?.find((item) => item.day === optionsDate.value),
);
const tracked = computed(
  () => history.value?.filter((day) => day.count > 0) ?? [],
);
const averages = computed(() => intakeAverages(history.value ?? []));
const historyBarMax = computed(() =>
  Math.max(
    goals.value.kcal,
    ...tracked.value.map((day) => day.totals.kcal ?? 0),
  ),
);
const historyBarWidth = (kcal: number) =>
  (Math.max(0, kcal) / historyBarMax.value) * 100 + "%";
const errorText = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Could not load nutrition data.";

watch(locationHash, changeTab);
watch(
  () => nutritionUrl.value.searchParams.get("date"),
  () => {
    if (
      !props.settingsOnly &&
      location.pathname.replace(/\/$/, "") === "/nutrition"
    )
      applyRouteDay();
  },
);
function applyRouteDay() {
  const value = routeDay();
  if (day.value === value) return;
  day.value = value;
  summary.value = undefined;
  entryDraft.value = undefined;
  if (tab.value === "Today") void load();
}
function changeTab() {
  const next = currentTab();
  if (next === tab.value) return;
  tab.value = next;
  expandedEntry.value = undefined;
  feedback.value = "";
  error.value = "";
  foodDraft.value = undefined;
  entryDraft.value = undefined;
  void load(false, next === "Foods");
}
function chooseDate(value: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    value > today()
  )
    return;
  const target = new URL(nutritionUrl.value.href);
  if (value === today()) target.searchParams.delete("date");
  else target.searchParams.set("date", value);
  target.hash = "today";
  if (target.href === nutritionUrl.value.href) {
    applyRouteDay();
    return;
  }
  navigate(target.href, { replace: tab.value === "Today" });
}
watch(historyDays, () => {
  if (tab.value !== "History") return;
  history.value = undefined;
  void load();
});

async function load(quiet = false, refreshCatalog = false) {
  const version = ++readVersion,
    freshnessVersion = refresh.freshness.capture();
  const date = day.value,
    view = tab.value;
  if (!quiet) {
    error.value = "";
    loading.value = true;
  }
  try {
    const results = await Promise.allSettled([
      view === "Today"
        ? apiJson<Day>("/nutrition/day?date=" + date)
        : Promise.resolve(null),
      view === "History"
        ? apiJson<{ days: Summary[] }>(
            "/nutrition/history?days=" + historyDays.value,
          )
        : Promise.resolve(null),
      (view === "Foods" || view === "Today") &&
      (!catalogLoaded.value ||
        refreshCatalog ||
        Date.now() - lastCatalog > 45_000)
        ? apiJson<{ foods: Food[] }>("/nutrition/foods")
        : Promise.resolve(null),
      view === "Settings" || view === "Today" || view === "History"
        ? apiJson<Goals>("/nutrition/goals")
        : Promise.resolve(null),
    ]);
    if (version !== readVersion) return;
    const [activeDayResult, pastResult, catalogResult, goalsResult] = results;
    const activeDay =
      activeDayResult.status === "fulfilled" ? activeDayResult.value : null;
    const past = pastResult.status === "fulfilled" ? pastResult.value : null;
    const catalog =
      catalogResult.status === "fulfilled" ? catalogResult.value : null;
    const dailyGoals =
      goalsResult.status === "fulfilled" ? goalsResult.value : null;
    if (activeDay) summary.value = activeDay;
    if (past) history.value = past.days;
    if (catalog) {
      foods.value = catalog.foods;
      lastCatalog = Date.now();
      catalogLoaded.value = true;
      for (const food of foods.value) {
        if (!(food.id in quantities))
          quantities[food.id] = food.suggested ?? food.typical ?? 100;
      }
    }
    if (dailyGoals) {
      goals.value = dailyGoals;
      goalsLoaded.value = true;
      if (view === "Settings" && !quiet)
        goalsForm.value = {
          kcal: dailyGoals.kcal,
          protein: dailyGoals.protein,
          fat: dailyGoals.fat,
        };
    }
    const failure = results.find((result) => result.status === "rejected");
    error.value =
      failure?.status === "rejected" ? errorText(failure.reason) : "";
    if (!error.value) refresh.freshness.markFresh(freshnessVersion);
  } catch (cause) {
    if (version === readVersion) error.value = errorText(cause);
  } finally {
    if (version === readVersion) loading.value = false;
  }
}
const refresh = useRecordRefresh({
  domains: ["nutrition"],
  isActive: () =>
    !props.settingsOnly &&
    location.pathname.replace(/\/$/, "") === "/nutrition",
  canRefresh: () =>
    !loading.value &&
    !saving.value &&
    !pendingFoods.size &&
    tab.value !== "Settings",
  load: () => load(true),
  beforeRefresh: rollover,
});

function rollover() {
  if (
    props.settingsOnly ||
    location.pathname.replace(/\/$/, "") !== "/nutrition" ||
    document.hidden
  )
    return;
  const now = today();
  if (now !== currentDay) {
    const previous = currentDay;
    currentDay = now;
    if (day.value === previous) {
      const target = new URL(location.href);
      target.searchParams.delete("date");
      if (target.href !== location.href)
        navigate(target.href, { replace: true });
      else applyRouteDay();
      return;
    }
  }
}

watch(feedback, (value) => {
  if (
    mobile.value &&
    value &&
    !["Day included in averages.", "Day excluded from averages."].includes(
      value,
    )
  )
    toast(value);
});
onActivated(() => {
  if (
    !props.settingsOnly &&
    location.pathname.replace(/\/$/, "") === "/nutrition"
  ) {
    rollover();
    applyRouteDay();
  }
});
watch(quickSearch, () => {
  if (quickList.value) quickList.value.scrollTop = 0;
});
watch(day, () => {
  expandedEntry.value = undefined;
  if (entryList.value) entryList.value.scrollTop = 0;
});

async function startEditing(entry: Entry) {
  expandedEntry.value = entry.id;
  entryDraft.value = {
    id: entry.id,
    quantity: entry.quantity,
    notes: entry.notes,
    revision: entry.revision,
  };
  await nextTick();
  document.querySelector<HTMLInputElement>(".food-edit input")?.focus();
}

function entryName(entry: Entry) {
  return (
    (entry.foodId && foodsById.value.get(entry.foodId)?.name) ||
    entry.name ||
    "Food entry"
  );
}
function previewQuantity(food: Food) {
  const value = quantities[food.id];
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0.01 &&
    value <= 100000
    ? value
    : null;
}
function previewMacro(food: Food, key: keyof Food["macros"]) {
  const quantity = previewQuantity(food),
    value = food.macros[key];
  return quantity === null || value === null ? null : (value * quantity) / 100;
}
function preview(food: Food) {
  const energy = previewMacro(food, "kcal");
  return energy === null ? "Enter a quantity" : kcal(energy) + " kcal";
}
async function createCustomFood(query = "") {
  if (tab.value !== "Foods") {
    const target = new URL(nutritionUrl.value.href);
    target.hash = "foods";
    navigate(target.href);
    await nextTick();
  }
  customFoodName.value = /^\d{8,14}$/.test(query.trim()) ? "" : query.trim().slice(0,150);
  foodDraft.value = "new";
}
async function handleDiscovered(food: Food, amount: number | null, date?: string) {
  // Retain the canonical personal ID and existing booking/retry flow.
  ++readVersion;
  foods.value = [food, ...foods.value.filter(item => item.id !== food.id)];
  quantities[food.id] = amount ?? food.typical ?? 100;
  if (date && tab.value === "Today" && day.value === date) {
    quickSearch.value = food.name;
    if (amount !== null) {
      await quickAdd(food);
      return;
    }
  } else if (tab.value === "Foods") {
    foodSearch.value = food.name;
    category.value = "";
    favoritesOnly.value = false;
  }
  feedback.value = "Food added to your catalog. Review the saved profile before logging.";
  await load(true, true);
}

async function quickAdd(food: Food) {
  const quantity = quantities[food.id];
  if (
    pendingFoods.has(food.id) ||
    typeof quantity !== "number" ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  )
    return;
  const date = day.value;
  const key = [date, food.id, quantity].join("/");
  pendingFoods.add(food.id);
  const booking =
    bookingIds.get(key) ??
    (await pendingBooking(
      "nutrition",
      { day: date, foodId: food.id, quantity },
      appUser.value?.id,
    ));
  const bookingId = booking.id;
  bookingIds.set(key, booking);
  ++readVersion;
  pendingEntries.set(bookingId, {
    day: date,
    entry: {
      id: "pending:" + bookingId,
      foodId: food.id,
      name: food.name,
      quantity,
      unit: food.unit || "g",
      macros: Object.fromEntries(
        Object.entries(food.macros).map(([key, value]) => [
          key,
          value == null ? null : (value * quantity) / 100,
        ]),
      ) as Food["macros"],
      quantityStatus: "Genau",
      source: "Manuell",
      notes: "",
      revision: "",
    },
  });
  feedback.value = "";
  error.value = "";
  try {
    const created = await apiJson<Entry>("/nutrition/entries", {
      method: "POST",
      body: JSON.stringify({ day: date, foodId: food.id, quantity, bookingId }),
    });
    if (!created?.id || !created.macros)
      throw new Error(
        "The save could not be confirmed. Refresh this day before retrying.",
      );
    if (
      day.value === date &&
      summary.value &&
      !summary.value.entries.some((entry) => entry.id === created.id)
    )
      summary.value = withEntries(summary.value, [
        ...summary.value.entries,
        created,
      ]);
    pendingEntries.delete(bookingId);
    await confirmBooking(booking);
    bookingIds.delete(key);
    feedback.value =
      "Added " + food.name + " · " + fmt(quantity) + " " + food.unit + ".";
    if (pendingFoods.size === 1) await load(true);
  } catch (cause) {
    pendingEntries.delete(bookingId);
    error.value =
      errorText(cause) + " Retry uses the same booking to avoid duplicates.";
  } finally {
    pendingFoods.delete(food.id);
  }
}
async function submitEntry() {
  if (!entryDraft.value || saving.value) return;
  const entry = entryDraft.value;
  saving.value = true;
  error.value = "";
  try {
    await apiJson("/nutrition/entries/" + entry.id, {
      method: "PATCH",
      body: JSON.stringify(entry),
    });
    entryDraft.value = undefined;
    expandedEntry.value = undefined;
    feedback.value = "Entry updated.";
    await load(true);
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    saving.value = false;
  }
}
async function removeEntry(entry: Entry) {
  if (
    saving.value ||
    !confirm("Remove " + entryName(entry) + " from this day?")
  )
    return;
  saving.value = true;
  error.value = "";
  try {
    await apiJson(
      "/nutrition/entries/" +
        entry.id +
        "?revision=" +
        encodeURIComponent(entry.revision),
      { method: "DELETE" },
    );
    if (entryDraft.value?.id === entry.id) entryDraft.value = undefined;
    if (expandedEntry.value === entry.id) expandedEntry.value = undefined;
    feedback.value = "Entry removed.";
    await load(true);
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    saving.value = false;
  }
}
async function toggleDayCompletion(log: Summary) {
  if (!log.count || saving.value || loading.value || pendingFoods.size) return;
  const complete = !isCompleted(log);
  saving.value = true;
  feedback.value = "";
  error.value = "";
  try {
    await apiJson("/nutrition/day/completion", {
      method: "PUT",
      body: JSON.stringify({ day: log.day, complete }),
    });
    feedback.value = complete
      ? "Day included in averages."
      : "Day excluded from averages.";
    if (mobile.value) toast(feedback.value);
    await load(true);
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    saving.value = false;
  }
}

async function saveGoals() {
  saving.value = true;
  error.value = "";
  try {
    const response = await apiJson<{ goals: Goals }>("/nutrition/goals", {
      method: "PUT",
      body: JSON.stringify(goalsForm.value),
    });
    goals.value = response.goals;
    feedback.value = "Targets saved.";
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    saving.value = false;
  }
}
onMounted(() => {
  document.title = "Nutrition";
  void load();
});

let handledQuickAction = "";
async function focusQuickAction() {
  if (nutritionUrl.value.searchParams.get("action") !== "quick-add") {
    handledQuickAction = "";
    return;
  }
  if (
    loading.value ||
    tab.value !== "Today" ||
    handledQuickAction === nutritionUrl.value.href
  )
    return;
  await nextTick();
  const field = document.querySelector<HTMLInputElement>(
    '[aria-labelledby="quick-heading"] input[type="search"]',
  );
  if (
    !field ||
    location.pathname !== nutritionUrl.value.pathname ||
    nutritionUrl.value.searchParams.get("action") !== "quick-add"
  )
    return;
  handledQuickAction = nutritionUrl.value.href;
  const clean = new URL(nutritionUrl.value.href);
  clean.searchParams.delete("action");
  navigate(clean.href, { replace: true, restore: true });
  requestAnimationFrame(() => {
    field.scrollIntoView({ block: "center" });
    field.focus({ preventScroll: true });
  });
}
watch([() => nutritionUrl.value.href, loading], focusQuickAction);
onActivated(() => {
  void focusQuickAction();
});
</script>

<template>
  <component
    :is="settingsOnly ? 'div' : 'main'"
    :class="{ 'settings-embedded': settingsOnly }"
    class="account-page nutrition-tracker dashboard-page page-grid site-frame"
  >
    <PageHeader
      v-if="!settingsOnly"
      :title="settingsOnly ? 'Nutrition settings' : 'Nutrition'"
    >
      <template #actions
        ><JsonExportButton v-if="!settingsOnly" scope="nutrition" /><a
          v-if="!settingsOnly"
          class="module-link"
          href="/more?settings=nutrition"
          >Settings</a
        ></template
      >
    </PageHeader>
    <PageTabs v-if="!settingsOnly" class="nutrition-nav" label="Nutrition">
      <a
        v-for="option in tabs"
        :key="option"
        :href="
          option === 'Today'
            ? '/nutrition#today'
            : '/nutrition#' + option.toLowerCase()
        "
        :aria-current="tab === option ? 'location' : undefined"
        >{{ option }}</a
      >
    </PageTabs>
    <div class="page-body">
      <PageToolbar v-if="tab === 'Today'" title="Daily intake"
        ><DatePicker
          :model-value="day"
          label="Log date"
          :max="today()"
          @update:model-value="chooseDate"
          toolbar
      /></PageToolbar>
      <PageToolbar v-if="tab === 'History'" title="History"
        ><PeriodSelector
          v-model="historyDays"
          label="Date range"
          :options="
            historyRanges.map((value) => ({
              value,
              label: 'Last ' + value + ' days',
            }))
          "
          toolbar
      /></PageToolbar>
      <InlineNotice v-if="feedback && !mobile" class="nutrition-feedback">{{
        feedback
      }}</InlineNotice>
      <InlineNotice v-if="error" class="nutrition-error" tone="error"
        >{{ error }}
        <button type="button" @click="load()">Refresh</button></InlineNotice
      >
      <template v-if="tab === 'Today'">
        <section
          class="nutrition-intake page-section-flush"
          aria-label="Daily nutrition"
        >
          <LoadingSkeleton
            v-if="loading && !visibleSummary"
            layout="cards"
            label="Loading this day…"
          />
          <DailyIntake v-else :summary="visibleSummary" :goals="goals" />
        </section>
        <JournalContext
          v-if="appUser?.role === 'admin' || appGrants?.journal"
          kind="nutrition_day"
          :target="day"
          :day="day"
        />
        <div class="nutrition-columns dashboard-panels">
          <section
            class="nutrition-panel dashboard-panel"
            aria-labelledby="quick-heading"
          >
            <header class="dashboard-panel-header">
              <SectionHeading heading-id="quick-heading" title="Quick add">
                <span
                  v-if="quickSearch.trim() && catalogLoaded"
                  class="nutrition-panel-meta"
                  role="status"
                >
                  {{ quickFoods.length }}
                  {{ quickFoods.length === 1 ? "match" : "matches" }}
                </span>
                <a v-else href="#foods">Food catalog</a>
              </SectionHeading>
              <label
                ><span class="visually-hidden">Search foods to add</span
                ><input
                  v-model="quickSearch"
                  class="nutrition-search"
                  type="search"
                  placeholder="Food, brand, or barcode"
                  maxlength="120"
              /></label>
            </header>
            <LoadingSkeleton
              v-if="loading && !catalogLoaded"
              class="dashboard-inset"
              label="Loading foods to add…"
            />
            <p
              v-else-if="catalogLoaded && !quickFoods.length"
              class="nutrition-panel-empty"
            >
              No matching personal foods.
            </p>
            <div
              v-if="quickFoods.length"
              ref="quickList"
              class="nutrition-scroll"
              :style="quickQuantitySize"
              role="region"
              aria-label="Foods to add"
              tabindex="0"
            >
              <ul class="nutrition-list">
                <li v-for="food in quickFoods" :key="food.id">
                  <form class="quick-add-row" @submit.prevent="quickAdd(food)">
                    <div class="nutrition-food-label">
                      <strong>{{ food.name }}</strong>
                      <small
                        ><template v-if="food.brand"
                          >{{ food.brand }} · </template
                        >{{ preview(food) }}</small
                      >
                      <small
                        v-if="previewQuantity(food) !== null"
                        class="quick-macros"
                        aria-label="Macronutrients for selected quantity"
                      >
                        <span
                          >P {{ fmt(previewMacro(food, "protein")) }} g</span
                        >
                        <span>C {{ fmt(previewMacro(food, "carbs")) }} g</span>
                        <span>F {{ fmt(previewMacro(food, "fat")) }} g</span>
                      </small>
                    </div>
                    <label class="quick-quantity">
                      <span class="visually-hidden"
                        >Quantity for {{ food.name }} in
                        {{ food.unit === "ml" ? "milliliters" : "grams" }}</span
                      >
                      <DecimalField
                        v-model="quantities[food.id]"
                        min="0.01"
                        max="100000"
                        required
                        :disabled="pendingFoods.has(food.id)"
                      />
                      <span class="quick-unit" aria-hidden="true">{{
                        food.unit
                      }}</span>
                    </label>
                    <button
                      type="submit"
                      class="quick-add-button dashboard-primary"
                      :aria-label="'Add ' + food.name"
                      :disabled="pendingFoods.has(food.id) || !visibleSummary"
                    >
                      <AppIcon
                        :name="pendingFoods.has(food.id) ? 'loading' : 'add'"
                        :class="{ 'icon-spinning': pendingFoods.has(food.id) }"
                        :size="18"
                      />
                    </button>
                  </form>
                </li>
              </ul>
            </div>
            <FoodDiscovery
              :query="quickSearch"
              :day="day"
              :disabled="!visibleSummary || loading"
              @imported="handleDiscovered"
              @custom="createCustomFood(quickSearch)"
            />
          </section>
          <section
            class="nutrition-panel dashboard-panel"
            aria-labelledby="entries-heading"
          >
            <header class="dashboard-panel-header">
              <SectionHeading
                heading-id="entries-heading"
                :title="day === today() ? 'Today’s food' : 'Logged food'"
              >
                <span v-if="visibleSummary?.count"
                  >{{ visibleSummary.count }} logged</span
                >
              </SectionHeading>
            </header>
            <LoadingSkeleton
              v-if="loading && !visibleSummary"
              class="dashboard-inset"
              label="Loading logged food…"
            />
            <p
              v-else-if="visibleSummary && !visibleSummary.count"
              class="nutrition-panel-empty"
            >
              Foods you add will appear here.
            </p>
            <div
              v-if="visibleSummary?.entries.length"
              ref="entryList"
              class="nutrition-scroll"
              role="region"
              aria-label="Logged food entries"
              tabindex="0"
            >
              <ul class="nutrition-list">
                <li
                  v-for="entry in visibleSummary?.entries"
                  :key="entry.id"
                  :aria-busy="entry.id.startsWith('pending:')"
                >
                  <div class="nutrition-entry">
                    <div class="nutrition-food-label">
                      <strong>{{ entryName(entry) }}</strong
                      ><small
                        v-if="entry.id.startsWith('pending:')"
                        role="status"
                        >Saving…</small
                      >
                      <small
                        >{{ fmt(entry.quantity) }} {{ entry.unit
                        }}<template
                          v-if="
                            entry.quantityStatus &&
                            entry.quantityStatus !== 'Genau'
                          "
                        >
                          ·
                          {{
                            entry.quantityStatus === "Geschätzt"
                              ? "Estimated"
                              : "Unconfirmed"
                          }}</template
                        ></small
                      >
                    </div>
                    <div class="nutrition-entry-macros">
                      <strong>{{ kcal(entry.macros.kcal) }} kcal</strong>
                      <small
                        >P {{ fmt(entry.macros.protein) }} · C
                        {{ fmt(entry.macros.carbs) }} · F
                        {{ fmt(entry.macros.fat) }}</small
                      >
                    </div>
                    <button
                      type="button"
                      class="nutrition-entry-more"
                      :aria-label="'Details for ' + entryName(entry)"
                      :aria-expanded="expandedEntry === entry.id"
                      :aria-controls="'entry-details-' + entry.id"
                      @click="
                        expandedEntry =
                          expandedEntry === entry.id ? undefined : entry.id
                      "
                    >
                      <AppIcon name="more" />
                    </button>
                  </div>
                  <div
                    v-show="expandedEntry === entry.id"
                    :id="'entry-details-' + entry.id"
                    class="nutrition-entry-details"
                  >
                    <p v-if="entry.notes" class="nutrition-entry-note">
                      {{ entry.notes }}
                    </p>
                    <div class="nutrition-entry-actions">
                      <button
                        type="button"
                        :disabled="saving"
                        @click="
                          !entry.id.startsWith('pending:') &&
                          startEditing(entry)
                        "
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        class="danger"
                        :disabled="saving || entry.id.startsWith('pending:')"
                        :aria-label="'Remove ' + entryName(entry)"
                        @click="removeEntry(entry)"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                  <form
                    v-if="entryDraft?.id === entry.id"
                    class="food-edit"
                    @submit.prevent="submitEntry"
                  >
                    <label
                      >Quantity ({{ entry.unit }})<DecimalField
                        v-model="entryDraft.quantity"
                        min="0.01"
                        max="100000"
                        step="any"
                    /></label>
                    <label
                      >Note<input v-model="entryDraft.notes" maxlength="800"
                    /></label>
                    <div class="actions">
                      <button type="submit" :disabled="saving">
                        Save entry</button
                      ><button
                        type="button"
                        :disabled="saving"
                        @click="entryDraft = undefined"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                </li>
              </ul>
            </div>
          </section>
        </div>
      </template>

      <section
        class="page-section-flush"
        v-if="tab === 'History'"
        aria-label="Nutrition history"
      >
        <LoadingSkeleton v-if="loading && !history" label="Loading history…" />
        <template v-if="history">
          <div class="nutrition-history-summary dashboard-stat-grid">
            <div
              class="dashboard-stat dashboard-stat-primary nutrition-history-primary"
            >
              <span>Daily average</span
              ><strong>{{ kcal(averages.completed) }} kcal</strong
              ><small
                >{{ averages.completedCount }}
                {{
                  averages.completedCount === 1 ? "day" : "days"
                }}
                included</small
              >
            </div>
            <div v-if="averages.partialCount" class="dashboard-stat">
              <span>All logged days</span
              ><strong>{{ kcal(averages.logged) }} kcal</strong
              ><small
                >{{ averages.loggedCount }} logged
                {{ averages.loggedCount === 1 ? "day" : "days" }}</small
              >
            </div>
            <div class="dashboard-stat">
              <span>Data coverage</span
              ><strong>{{ tracked.length }} / {{ historyDays }}</strong
              ><small v-if="averages.partialCount"
                >{{ averages.partialCount }} excluded</small
              >
            </div>
          </div>
          <p class="nutrition-history-key">
            <span class="nutrition-goal-key" aria-hidden="true"></span> Current
            goal · {{ kcal(goals.kcal) }} kcal/day
            <span class="nutrition-over-key" aria-hidden="true"></span> Above
            goal
          </p>

          <ul class="nutrition-list">
            <li
              v-for="item in history"
              :key="item.day"
              class="nutrition-history-item"
            >
              <button
                class="nutrition-history-row"
                type="button"
                @click="chooseDate(item.day)"
              >
                <span
                  ><strong>{{ formatDay(item.day) }}</strong
                  ><small v-if="!item.count || !isCompleted(item)">{{
                    completenessLabel(item)
                  }}</small></span
                >
                <span
                  v-if="item.totals.kcal !== null"
                  class="nutrition-history-bar"
                  aria-hidden="true"
                >
                  <span
                    class="nutrition-history-fill"
                    :style="{
                      width: historyBarWidth(
                        Math.min(item.totals.kcal, goals.kcal),
                      ),
                    }"
                  ></span>
                  <span
                    v-if="item.totals.kcal > goals.kcal"
                    class="nutrition-history-over"
                    :style="{
                      width: historyBarWidth(item.totals.kcal - goals.kcal),
                    }"
                  ></span>
                  <span
                    class="nutrition-history-goal"
                    :style="{ left: historyBarWidth(goals.kcal) }"
                  ></span>
                </span>
                <span v-else></span>
                <span
                  >{{
                    item.totals.kcal === null
                      ? "—"
                      : kcal(item.totals.kcal) + " kcal"
                  }}
                  <small v-if="item.totals.kcal === goals.kcal"
                    >Goal reached</small
                  >
                  <small
                    v-else-if="
                      item.totals.kcal !== null && item.totals.kcal > goals.kcal
                    "
                    >+{{ kcal(item.totals.kcal - goals.kcal) }} kcal over</small
                  >
                </span>
              </button>
              <button
                v-if="item.count"
                type="button"
                class="nutrition-entry-more"
                aria-haspopup="dialog"
                :aria-label="'Day options for ' + formatDay(item.day)"
                @click="optionsDate = item.day"
              >
                <AppIcon name="more" :size="18" />
              </button>
            </li>
          </ul>
        </template>
      </section>

      <section
        class="page-section-flush"
        v-if="tab === 'Foods'"
        aria-labelledby="foods-heading"
      >
        <div class="page-toolbar nutrition-catalog-toolbar">
          <SectionHeading heading-id="foods-heading" title="Food catalog"
            ><button type="button" @click="createCustomFood()">
              Add food
            </button></SectionHeading
          >
          <div class="nutrition-food-filters">
            <label
              >Search foods<input
                v-model="foodSearch"
                type="search"
                placeholder="Food, brand, category, or barcode"
                maxlength="120"
            /></label>
            <label
              >Category<select v-model="category">
                <option value="">All categories</option>
                <option v-for="item in categories" :key="item">
                  {{ item }}
                </option>
              </select></label
            >
            <label class="check"
              ><input v-model="favoritesOnly" type="checkbox" />Favorites</label
            >
          </div>
        </div>
        <FoodEditor
          v-if="foodDraft"
          :key="foodDraft === 'new' ? 'new' : foodDraft.id"
          :food="foodDraft === 'new' ? undefined : foodDraft"
          :initial-name="customFoodName"
          :categories="categories"
          @cancel="foodDraft = undefined"
          @saved="
            foodDraft = undefined;
            feedback = 'Food saved.';
            load(false, true);
          "
        />
        <LoadingSkeleton
          v-if="loading && !catalogLoaded"
          label="Loading foods…"
        />
        <p v-else-if="!filteredFoods.length">No foods match these filters.</p>
        <ul class="nutrition-list">
          <li
            v-for="food in filteredFoods"
            :key="food.id"
            class="nutrition-catalog-row"
          >
            <div class="nutrition-food-label">
              <strong>{{ food.name }}</strong>
              <small>{{
                [
                  food.brand,
                  food.category,
                  food.favorite ? "Favorite" : "",
                  {
                    Etikett: "Verified label",
                    Standardwert: "Standard reference",
                    Schätzung: "Estimate",
                  }[food.source] || "Source unspecified",
                ]
                  .filter(Boolean)
                  .join(" · ")
              }}</small>
              <small
                >{{ kcal(food.macros.kcal) }} kcal / 100
                {{ food.unit ?? "—" }}</small
              >
            </div>
            <button
              type="button"
              :aria-label="'Edit ' + food.name"
              @click="foodDraft = food"
            >
              Edit
            </button>
          </li>
        </ul>
        <FoodDiscovery
          v-if="!foodDraft"
          :query="foodSearch"
          @imported="handleDiscovered"
          @custom="createCustomFood(foodSearch)"
        />
      </section>

      <template v-if="tab === 'Settings'">
        <section class="page-section-flush">
          <h2>Daily targets</h2>
          <LoadingSkeleton
            v-if="loading && !goalsLoaded"
            layout="form"
            label="Loading daily targets…"
          />
          <form v-else @submit.prevent="saveGoals">
            <label
              >Calories (kcal)<input
                v-model.number="goalsForm.kcal"
                type="number"
                inputmode="numeric"
                min="1"
                max="20000"
                step="1"
                required
            /></label>
            <div class="nutrient-inputs">
              <label
                >Protein (g)<input
                  v-model.number="goalsForm.protein"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  max="1000"
                  step="any"
                  required
              /></label>
              <label
                >Fat (g)<input
                  v-model.number="goalsForm.fat"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  max="1000"
                  step="any"
                  required
              /></label>
            </div>
            <p>
              Carbs {{ draftCarbs >= 0 ? fmt(draftCarbs) + " g" : "—" }} ·
              calculated
            </p>
            <button type="submit" :disabled="saving || loading">
              {{ saving ? "Saving…" : "Save targets" }}
            </button>
          </form>
        </section>
      </template>
    </div>
    <AppSheet
      :open="!!optionsDay && tab === 'History'"
      :title="optionsDay ? formatDay(optionsDay.day) : 'Day options'"
      @close="optionsDate = undefined"
    >
      <template v-if="optionsDay">
        <p v-if="error" role="alert">{{ error }}</p>
        <button
          type="button"
          class="app-menu-link"
          :disabled="saving || loading"
          @click="toggleDayCompletion(optionsDay)"
        >
          {{
            isCompleted(optionsDay) ? "Mark incomplete" : "Include in averages"
          }}
        </button>
      </template>
    </AppSheet>
  </component>
</template>
