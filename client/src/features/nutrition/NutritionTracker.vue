<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import DatePicker from "../../shared/DatePicker.vue";
import PeriodSelector from "../../shared/PeriodSelector.vue";
import {
  useAccountPreference,
  useViewPreference,
} from "../../shared/mobile/preferences";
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
import EntryEditor from "./EntryEditor.vue";
import FoodEditor from "./FoodEditor.vue";
import FoodCatalog from "./FoodCatalog.vue";
import QuickAddPanel from "./QuickAddPanel.vue";
import {
  entryRequest,
  fullAmount,
  loggedQuantity,
  type AddDetails,
  type Amount,
} from "./log-amount";
import { undoEntry } from "../palette/undo";
import DailyIntake from "./DailyIntake.vue";
import { dailyIntake } from "./daily-intake";
import MealsView from "./MealsView.vue";
import MealSuggestions from "./MealSuggestions.vue";
import PlanSheet, { type OpenPlan } from "./PlanSheet.vue";
import type { Meal, Values } from "./meals";
import { planFromMeal, planOptions, restoreOptions } from "./plans";
import SaveMealSheet from "./SaveMealSheet.vue";
import NutritionHistory from "./NutritionHistory.vue";
import NutrientsView from "./NutrientsView.vue";
import {
  completenessLabel,
  entryAmount,
  entryGroups,
  fmt,
  kcal,
  isCompleted,
  formatDay,
  mealTime,
  searchMatches,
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
const tabs = ["Today", "Meals", "History", "Nutrients", "Foods"] as const;
type Tab = (typeof tabs)[number] | "Settings";
const { url: nutritionUrl } = useLocationUrl();
const locationHash = computed(() => nutritionUrl.value.hash.slice(1));
const currentTab = (): Tab =>
  props.settingsOnly
    ? "Settings"
    : (tabs.find(
        (tab) => tab.toLowerCase() === locationHash.value.split(":")[0],
      ) ?? "Today");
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
const entryList = ref<HTMLElement>();

const expandedEntry = ref<string>();
const foodSearch = useViewState<string>("food-search", "");
const category = useViewState<string>("category", "");
const favoritesOnly = useViewPreference("nutrition:favorites-only", false, [
  false,
  true,
]);
const foodDraft = ref<Food | "new">();
const foodSheet = ref<InstanceType<typeof AppSheet>>();
const customFoodName = ref("");
const editing = ref<string>();
/** The food in Quick add whose amount is being set. */
const openFoods = ref<string[]>([]);
const addFailure = ref<{ foodId: string; text: string }>();
const savingMeal = ref(false);
const meals = ref<Meal[]>([]);
const openPlan = ref<OpenPlan>();
/** For the suggestions of today. A new day starts without any. */
const mealOptions = useAccountPreference(
  "nutrition:meal-options",
  planOptions(today()),
  (value) => restoreOptions(value, today()),
);
/** What is left of the shown day, or null while a total is unknown. */
const remaining = computed<Values | null>(() => {
  const { totals, count } = visibleSummary.value ?? {};
  const goals = dayGoals.value;
  const keys = ["kcal", "protein", "carbs", "fat"] as const;
  if (!totals || !goals || (count && keys.some((key) => totals[key] == null)))
    return null;
  return Object.fromEntries(
    keys.map((key) => [key, goals[key] - (totals[key] ?? 0)]),
  ) as Values;
});
/** Suggestions are out of date when the day, the goals or the meals changed. */
const suggestionState = computed(() =>
  JSON.stringify([
    summary.value?.totals,
    dayGoals.value,
    meals.value.map((meal) => meal.revision),
  ]),
);
function mealSaved(meal: Meal) {
  meals.value = [meal, ...meals.value.filter((item) => item.id !== meal.id)];
}
function exclude(food: { foodId: string; name: string }) {
  const { excluded } = mealOptions.value;
  mealOptions.value = {
    ...mealOptions.value,
    excluded: [...new Set([...excluded, food.foodId])],
  };
  toast("Suggestions for today leave out " + food.name + ".");
}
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
const groups = computed(() =>
  entryGroups(visibleSummary.value?.entries ?? []).map((group) => ({
    ...group,
    kcal: group.entries.reduce(
      (sum, entry) => sum + (entry.macros.kcal ?? 0),
      0,
    ),
  })),
);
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
/** The goal that applied on the shown day. */
const dayGoals = computed(() => {
  const current = goalsLoaded.value ? goals.value : undefined;
  return !visibleSummary.value || visibleSummary.value.day === today()
    ? current
    : (visibleSummary.value.targets ?? current);
});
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
const errorText = (cause: unknown) =>
  errorMessage(cause, "Could not load nutrition data.");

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
  editing.value = undefined;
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
  editing.value = undefined;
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
      ["Foods", "Today", "Meals"].includes(view) &&
      (!catalogLoaded.value ||
        refreshCatalog ||
        Date.now() - lastCatalog > 45_000)
        ? apiJson<{ foods: Food[] }>("/nutrition/foods")
        : Promise.resolve(null),
      view === "Settings" || view === "Today" || view === "History"
        ? apiJson<Goals>("/nutrition/goals")
        : Promise.resolve(null),
      view === "Today"
        ? apiJson<{ meals: Meal[] }>("/nutrition/meals")
        : Promise.resolve(null),
    ]);
    if (version !== readVersion) return;
    const [
      activeDayResult,
      pastResult,
      catalogResult,
      goalsResult,
      mealsResult,
    ] = results;
    if (mealsResult.status === "fulfilled" && mealsResult.value)
      meals.value = mealsResult.value.meals ?? [];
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
    mealOptions.value = planOptions(now);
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
watch(day, () => {
  expandedEntry.value = undefined;
  addFailure.value = undefined;
  if (entryList.value) entryList.value.scrollTop = 0;
});

function startEditing(entry: Entry) {
  expandedEntry.value = entry.id;
  editing.value = entry.id;
}
async function entrySaved(savedDay: string) {
  editing.value = undefined;
  expandedEntry.value = undefined;
  feedback.value =
    savedDay === day.value
      ? "Entry updated."
      : "Entry moved to " + formatDay(savedDay) + ".";
  await load(true);
}
async function confirmAmount(entry: Entry) {
  if (saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    await apiJson("/nutrition/entries/" + entry.id, {
      method: "PATCH",
      body: JSON.stringify({ estimated: false, revision: entry.revision }),
    });
    expandedEntry.value = undefined;
    feedback.value = "Amount confirmed.";
    await load(true);
  } catch (cause) {
    error.value = errorText(cause);
  } finally {
    saving.value = false;
  }
}

function entryName(entry: Entry) {
  return (
    (entry.foodId && foodsById.value.get(entry.foodId)?.name) ||
    entry.name ||
    "Food entry"
  );
}
async function createCustomFood(query = "") {
  if (tab.value !== "Foods") {
    const target = new URL(nutritionUrl.value.href);
    target.hash = "foods";
    navigate(target.href);
    await nextTick();
  }
  customFoodName.value = /^\d{8,14}$/.test(query.trim())
    ? ""
    : query.trim().slice(0, 150);
  foodDraft.value = "new";
}
async function handleDiscovered(
  food: Food,
  amount: number | null,
  date?: string,
) {
  // Retain the canonical personal ID and existing booking/retry flow.
  ++readVersion;
  foods.value = [food, ...foods.value.filter((item) => item.id !== food.id)];
  if (date && tab.value === "Today" && day.value === date) {
    quickSearch.value = food.name;
    if (amount !== null) {
      await quickAdd(food, { unit: "base", value: amount });
      return;
    }
    openFoods.value = [food.id];
  } else if (tab.value === "Foods") {
    foodSearch.value = food.name;
    category.value = "";
    favoritesOnly.value = false;
  }
  feedback.value =
    "Food added to your catalog. Review the saved profile before logging.";
  await load(true, true);
}

async function quickAdd(food: Food, amount: Amount, details?: AddDetails) {
  const quantity = loggedQuantity(food, amount);
  if (pendingFoods.has(food.id) || quantity === null) return false;
  const date = day.value;
  const values = { ...entryRequest(food, amount, date), ...details };
  const key = JSON.stringify(values);
  pendingFoods.add(food.id);
  const booking =
    bookingIds.get(key) ??
    (await pendingBooking("nutrition", values, appUser.value?.id));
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
      quantityStatus: "estimated" in values ? "Geschätzt" : "Genau",
      source: "Manuell",
      notes: "",
      revision: "",
    },
  });
  feedback.value = "";
  addFailure.value = undefined;
  try {
    const created = await apiJson<Entry>("/nutrition/entries", {
      method: "POST",
      body: JSON.stringify({ ...values, bookingId }),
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
    toast(
      "Logged " + food.name + " · " + fullAmount(amount, food) + ".",
      "neutral",
      {
        label: "Undo",
        run: () => undoEntry("/nutrition/entries", created, food.name),
      },
    );
    if (pendingFoods.size === 1) void load(true);
    return true;
  } catch (cause) {
    pendingEntries.delete(bookingId);
    addFailure.value = {
      foodId: food.id,
      text: errorText(cause) + " Trying again will not log it twice.",
    };
    return false;
  } finally {
    pendingFoods.delete(food.id);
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
    if (editing.value === entry.id) editing.value = undefined;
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
/** A link that brings the name of a food to add. The form still has to be saved. */
async function openNewFood() {
  const target = new URL(nutritionUrl.value.href);
  if (
    target.searchParams.get("action") !== "new-food" ||
    location.pathname !== target.pathname
  )
    return;
  const name = target.searchParams.get("name") ?? "";
  target.searchParams.delete("action");
  target.searchParams.delete("name");
  navigate(target.href, { replace: true, restore: true });
  await createCustomFood(name);
}
watch(() => nutritionUrl.value.href, openNewFood, { flush: "post" });
onMounted(openNewFood);
onActivated(openNewFood);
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
          href="/more?settings=preferences"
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
        <button type="button" @click="load()">Retry</button></InlineNotice
      >
      <template v-if="tab === 'Today'">
        <section
          v-if="loading || visibleSummary"
          class="nutrition-intake page-section-flush"
          aria-label="Daily nutrition"
        >
          <LoadingSkeleton
            v-if="loading && !visibleSummary"
            layout="cards"
            label="Loading this day…"
          />
          <DailyIntake
            v-else-if="visibleSummary"
            :view="dailyIntake(visibleSummary.totals, dayGoals)"
          />
          <p
            v-if="
              visibleSummary &&
              day !== today() &&
              (!visibleSummary.count || !isCompleted(visibleSummary))
            "
            class="nutrition-intake-status"
          >
            {{ completenessLabel(visibleSummary) }}
          </p>
        </section>
        <JournalContext
          v-if="appUser?.role === 'admin' || appGrants?.journal"
          kind="nutrition_day"
          :target="day"
          :day="day"
        />
        <div class="nutrition-columns dashboard-panels">
          <div class="dashboard-stack nutrition-add">
            <MealSuggestions
              v-if="day === today() && catalogLoaded && summary"
              v-model:options="mealOptions"
              :foods="foodsById"
              :state="suggestionState"
              @open="(plan, target) => (openPlan = { ...plan, target })"
            />
            <QuickAddPanel
              v-model:search="quickSearch"
              v-model:open="openFoods"
              :foods="foods"
              :meals="meals"
              :catalog-loaded="catalogLoaded"
              :loading="loading"
              :ready="!!visibleSummary"
              :day="day"
              :eaten="visibleSummary?.totals.kcal"
              :goal="dayGoals?.kcal"
              :pending="pendingFoods"
              :failure="addFailure"
              :add="quickAdd"
              @discovered="handleDiscovered"
              @custom="createCustomFood(quickSearch)"
              @meal="openPlan = planFromMeal($event)"
            />
          </div>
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
                <button
                  v-if="summary?.count && catalogLoaded"
                  type="button"
                  @click="savingMeal = true"
                >
                  Save as meal
                </button>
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
                <template v-for="group in groups" :key="group.key">
                  <li v-if="group.name" class="nutrition-meal">
                    <strong>{{ group.name }}</strong>
                    <span>{{ kcal(group.kcal) }} kcal</span>
                  </li>
                  <li
                    v-for="entry in group.entries"
                    :key="entry.id"
                    :class="{ 'is-in-meal': group.name }"
                    :aria-busy="entry.id.startsWith('pending:')"
                  >
                    <div class="nutrition-entry">
                      <div class="nutrition-food-label">
                        <strong>{{ entryName(entry) }}</strong><small
                          v-if="entry.id.startsWith('pending:')"
                          role="status"
                          >Saving…</small
                        >
                        <small
                          ><template v-if="mealTime(entry.consumedAt)"
                            >{{ mealTime(entry.consumedAt) }} · </template
                          >{{ entryAmount(entry)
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
                          v-if="
                            entry.quantityStatus &&
                            entry.quantityStatus !== 'Genau' &&
                            !entry.id.startsWith('pending:')
                          "
                          type="button"
                          :disabled="saving"
                          @click="confirmAmount(entry)"
                        >
                          Confirm amount
                        </button>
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
                    <EntryEditor
                      v-if="editing === entry.id"
                      :entry="entry"
                      :day="day"
                      :foods="foods"
                      @saved="entrySaved"
                      @cancel="editing = undefined"
                    />
                  </li>
                </template>
              </ul>
            </div>
          </section>
        </div>
      </template>

      <SaveMealSheet
        v-if="tab === 'Today' && summary"
        v-model:open="savingMeal"
        :entries="summary.entries"
        :foods="foods"
        :foods-by-id="foodsById"
      />
      <PlanSheet
        v-if="tab === 'Today'"
        v-model:plan="openPlan"
        :day="day"
        :options="mealOptions"
        :remaining="remaining"
        :meals="meals"
        :foods="foods"
        :foods-by-id="foodsById"
        @exclude="exclude"
        @saved="mealSaved"
      />
      <MealsView v-if="tab === 'Meals'" :foods="foods" />

      <NutritionHistory
        v-if="tab === 'History'"
        :history="history"
        :loading="loading"
        :history-days="historyDays"
        :calorie-goal="goalsLoaded ? goals.kcal : undefined"
        @select-day="chooseDate"
        @day-options="optionsDate = $event"
      />

      <NutrientsView v-if="tab === 'Nutrients'" />

      <FoodCatalog
        v-if="tab === 'Foods'"
        v-model:search="foodSearch"
        v-model:category="category"
        v-model:favorites="favoritesOnly"
        :foods="filteredFoods"
        :categories="categories"
        :total="foods.length"
        :loading="loading"
        :loaded="catalogLoaded"
        @select="foodDraft = $event"
        @create="createCustomFood"
        @discovered="handleDiscovered"
      />
      <AppSheet
        ref="foodSheet"
        class="food-sheet"
        close-text="Close"
        :open="!!foodDraft"
        :title="foodDraft && foodDraft !== 'new' ? foodDraft.name : 'New food'"
        @close="foodDraft = undefined"
      >
        <FoodEditor
          v-if="foodDraft"
          :key="foodDraft === 'new' ? 'new:' + customFoodName : foodDraft.id"
          :food="foodDraft === 'new' ? undefined : foodDraft"
          :initial-name="customFoodName"
          :categories="categories"
          @cancel="foodSheet?.dismiss()"
          @saved="
            // An edited food is right there in the list. A message above it
            // would only move the list.
            if (foodDraft === 'new') feedback = 'Food saved.';
            foodSheet?.dismiss();
            load(false, true);
          "
        />
      </AppSheet>

      <template v-if="tab === 'Settings'">
        <section class="page-section-flush">
          <h2>Daily targets</h2>
          <LoadingSkeleton
            v-if="loading && !goalsLoaded"
            layout="form"
            label="Loading daily targets…"
          />
          <form v-else-if="goalsLoaded" @submit.prevent="saveGoals">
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
