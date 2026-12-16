<script setup lang="ts">
import WidgetPlot from "./WidgetPlot.vue";
import PlaceActivitySuggestions from "../physical-activity/PlaceActivitySuggestions.vue";
import WidgetCard from "./WidgetCard.vue";
import WidgetMetric from "./WidgetMetric.vue";
import WidgetMetricPair from "./WidgetMetricPair.vue";
import WidgetAction from "./WidgetAction.vue";
import WidgetCoverage from "./WidgetCoverage.vue";
import DatePicker from "../../shared/DatePicker.vue";
import TimePicker from "../../shared/TimePicker.vue";
import WidgetSparkline from "./WidgetSparkline.vue";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import PageToolbar from "../../shared/PageToolbar.vue";
import {
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from "vue";
import { activityShortcutUrl } from "../activity/shortcut";
import GoalsSummary from "../goals/GoalsSummary.vue";
import GymOccupancy from "../training/GymOccupancy.vue";
import GymHeadcount from "../training/GymHeadcount.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import WeeklySummary from "./WeeklySummary.vue";
import HomeCardGallery from "./HomeCardGallery.vue";
import { useHomeLayoutGestures } from "./useHomeLayoutGestures";
import NutritionHomeWidget from "./NutritionHomeWidget.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import JournalPrompts from "../journal/JournalPrompts.vue";
import CompactHomeWidget from "./CompactHomeWidget.vue";
import WidgetState from "./WidgetState.vue";
import QuickFoodWidget from "./QuickFoodWidget.vue";
import TimelineHomeWidget from "../timeline/TimelineHomeWidget.vue";
import QuickJournalWidget from "./QuickJournalWidget.vue";
import { widgetDefinition, standardWidgets } from "./widgetRegistry";
import { widgetView, widgetOptions, type HomeExtraData, type WidgetSources, type DigitalReport } from "./widgetModels";
import { readSaved, payload, type QueryResult, type DiscoveryResult } from "../analytics/model";
import type { Analysis as PlacesAnalysis, Config as PlacesConfig } from "../places/model";
import type { Entry as JournalEntry } from "../journal/model";
import type { Overview as GoalOverview } from "../goals/model";
import type { BodyRow } from "../weight/bodyModel";
import type { Food } from "../nutrition/types";
import PageHeader from "../../shared/PageHeader.vue";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { apiJson } from "../../shared/api";
import { appGrants, appUser, loadAccess } from "../../shared/mobile/access";
import { useDeviceHomeLayout } from "./deviceLayout";
import { signInUrl } from "../../shared/session";
import {
  today,
  formatDay,
  type Day,
  type Goals,
  type Summary,
} from "../nutrition/types";
import {
  kgText,
  weightTargetGap,
  weightGoalLabel,
  type Measurement,
  type WeightSettings,
} from "../weight/model";
import { average, completeDay, type ActivityHistory } from "../activity/model";
import { durationLabel, sessionLabel, type Analytics } from "../training/model";
import {
  dateAt,
  homeDiscoveryRange,
  recordedDuration,
  trainingOverview,
  weightOverview,
  movementForDay,
} from "./model";
import {
  defaultHomeLayout,
  homeReadNeeds,
  homeReadSourceKeys,
  homeCardMatches,
  widgetAllowed,
  createHomeCard,
  MAX_HOME_CARDS,
  conditionLabels,
  conditionThreshold,
  dataConditionMatches,
  type DataCondition,
  type HomeContext,
  type HomeCard,
} from "./layout";
import "./home.css";

let currentDay = today();
const day = ref(currentDay);
function chooseDay(value: string) {
  if (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    value <= today()
  )
    day.value = value;
}
const nutrition = ref<Day>();
const nutritionHistory = ref<Summary[]>([]);
const goals = ref<Goals>();
const measurements = ref<Measurement[]>();
const weightSettings = ref<WeightSettings>();
const activity = ref<ActivityHistory>();
const training = ref<Analytics>();
const extras = ref<HomeExtraData>({});
const savedQueries = ref<ReturnType<typeof readSaved>>([]);
const loading = reactive<Record<string, boolean>>({});
// Keep a valid snapshot during refresh; a failed refresh invalidates the rule source.
const sourceReady = reactive<Record<string, boolean>>({});
let insightCacheKey = "", insightLoadedAt = 0;
const errors = reactive<Record<string, string>>({});
let revision = 0,
  reading = false;
const refresh = useRecordRefresh({
  domains: ["nutrition", "weight", "training", "activity", "goals", "journal"],
  isActive: () => location.pathname.replace(/\/$/, "") === "/home",
  canRefresh: () => !reading,
  load,
  beforeRefresh: rollover,
});
const permitted = (module: keyof NonNullable<typeof appGrants.value>) =>
  appUser.value?.role === "admin" || appGrants.value?.[module] === true;
const available = computed(() => ({
  nutrition: permitted("nutrition"),
  weight: permitted("weight"),
  training: permitted("boostcamp"),
  places: permitted("places"),
  digital: permitted("digital_activity"),
  journal: permitted("journal"),
  analytics: !!appUser.value,
}));
const { layout, device: workspaceDevice, message: workspaceSyncMessage, reload: reloadWorkspace } = useDeviceHomeLayout();
const editingLayout = ref(false);
const galleryOpen = ref(false);
const cardGrid = ref<HTMLElement>();
const customizeButton = ref<HTMLButtonElement>();
const doneButton = ref<HTMLButtonElement>();
const editStatus = ref("");
const hasTrackers = computed(() =>
  Object.values(available.value).some(Boolean),
);
const eligibleCards = computed(() => layout.value.filter(card => widgetAllowed(card.type, available.value)));
const galleryCards = computed(() => {
  const hidden = eligibleCards.value.filter(card => !card.visible);
  const repeatable = defaultHomeLayout.filter(card => widgetDefinition(card.type)?.repeatable &&
    widgetAllowed(card.type, available.value) && !hidden.some(item => item.type === card.type) &&
    layout.value.length < MAX_HOME_CARDS);
  return [...hidden, ...repeatable.map(card => createHomeCard(card.type, "new:"+card.type))];
});
function addCard(card: HomeCard) {
  if (card.id.startsWith("new:")) {
    if (layout.value.length >= MAX_HOME_CARDS) return;
    layout.value = [...layout.value, { ...createHomeCard(card.type, card.type+":"+crypto.randomUUID()), visible: true }];
  } else changeCard({ ...card, visible: true });
  editStatus.value = card.label + " added.";
}
const context = ref<HomeContext | null>(null);
const contextClock = ref(Date.now());
const contextStudios = ref<{ id: number; name: string }[]>([]);
const contextCard = ref<HomeCard | null>(null);
const contextZone = ref("");
const contextTimeEnabled = ref(false);
const contextStart = ref("08:00");
const contextEnd = ref("22:00");
const contextPin = ref(false);
const contextStudio = ref("");
const contextSelection = ref("");
const contextWeekdays = ref<number[]>([]);
const contextCondition = ref<DataCondition | "">("");
const contextThreshold = ref<number|string>(2);
const weekdays = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const supportedConditions = computed(() => (Object.keys(conditionLabels) as DataCondition[]).filter(condition => condition === "weight-missing" ? available.value.weight : condition === "intake-gap" ? available.value.nutrition : condition === "workout-recent" ? available.value.training : condition === "desktop-sync-overdue" ? available.value.digital : available.value.analytics));
const contextError = ref("");
const contextNeeded = computed(() =>
  !!appUser.value && permitted("places") &&
  (!!contextCard.value || eligibleCards.value.some(card => card.visible && card.context?.zoneId)),
);
const contextLocalTime = computed(() => {
  const d = new Date(contextClock.value);
  return [d.getHours(), d.getMinutes()].map(value => String(value).padStart(2, "0")).join(":");
});
const matchesContext = (card: HomeCard) =>
  homeCardMatches(card, context.value?.currentZoneId ?? null, contextLocalTime.value, new Date(contextClock.value).getDay());
const headcountNeedsSetup = (card:HomeCard) => card.type==="headcount" && (!card.studioId || !card.context?.zoneId);
const candidateCards = computed(() => eligibleCards.value.filter(card => card.visible && (editingLayout.value || headcountNeedsSetup(card) || matchesContext(card))));
function matchesData(card: HomeCard) {
  if (!card.context?.condition) return true;
  // These conditions are live; historical dates must not pretend to be current context.
  if(day.value !== today()) return false;
  const stamp = contextClock.value;
  const lastWorkout = training.value?.sessions.filter(s=>s.completedAt && Date.parse(s.completedAt)<=stamp)
    .map(s=>Date.parse(s.completedAt!)).sort((a,b)=>b-a)[0];
  const syncAges = extras.value.sync?.devices.filter(device=>!device.revokedAt && device.lastSuccessAt)
    .map(device=>(stamp-Date.parse(device.lastSuccessAt!))/3600000).filter(age=>Number.isFinite(age)&&age>=0)??[];
  const calories = nutrition.value?.totals.kcal;
  return dataConditionMatches(card.context,{
    weightMissing: available.value.weight && measurements.value && sourceReady.weight ? !measurements.value.some(m=>m.day===today()) : undefined,
    remainingKcal: available.value.nutrition && calories!=null && goals.value && sourceReady.nutrition ? goals.value.kcal-calories : undefined,
    workoutAgeHours: available.value.training && lastWorkout!=null && sourceReady.training ? (stamp-lastWorkout)/3600000 : undefined,
    insightAvailable: extras.value.insight && sourceReady.insight ? extras.value.insight.insights.length>0 : undefined,
    desktopSyncAgeHours: available.value.digital && syncAges.length && sourceReady.sync ? Math.max(...syncAges) : undefined,
  });
}
const shownCards = computed(() => {
  const cards = candidateCards.value.filter(card=>editingLayout.value||headcountNeedsSetup(card)||matchesData(card));
  return editingLayout.value ? cards : [...cards].sort((a,b)=>Number(!!b.pinWhenActive&&!headcountNeedsSetup(b))-Number(!!a.pinWhenActive&&!headcountNeedsSetup(a)));
});
// First resolve context/condition prerequisites, then load the content of cards that actually render.
// The editor intentionally previews selected cards without applying their rules.
const readNeeds = computed(() => homeReadNeeds(
  shownCards.value, available.value,
  day.value===today() && !editingLayout.value ? candidateCards.value : [],
));

let contextGeneration = 0;
let contextTimer: ReturnType<typeof setInterval> | undefined;
const onHome = () => location.pathname.replace(/\/$/, "") === "/home";
async function refreshContext() {
  contextClock.value = Date.now();
  if (!onHome() || document.hidden) return;
  if (!contextNeeded.value) {
    ++contextGeneration;
    context.value = null;
    contextStudios.value = [];
    return;
  }
  const generation = ++contextGeneration;
  const owner = appUser.value?.id;
  try {
    const current = await apiJson<HomeContext>("/places/home-context", { cache: "no-store" });
    if (generation === contextGeneration && owner === appUser.value?.id) {
      context.value = current;
      contextError.value = "";
    }
  } catch {
    if (generation === contextGeneration) {
      context.value = null;
      contextError.value = "Could not refresh Places context.";
    }
  }
  if (contextCard.value?.type === "headcount" && permitted("boostcamp")) {
    try {
      const result = await apiJson<{ studios: { id: number; name: string }[] }>("/training/occupancy/headcount-studios", { cache: "no-store" });
      if (generation === contextGeneration && owner === appUser.value?.id) contextStudios.value = result.studios;
    } catch {
      if (generation === contextGeneration) contextStudios.value = [];
    }
  }
}
function stopContext() {
  ++contextGeneration;
  if (contextTimer !== undefined) clearInterval(contextTimer);
  contextTimer = undefined;
  context.value = null;
}
function startContext() {
  if (contextTimer !== undefined) return;
  void refreshContext();
  contextTimer = setInterval(() => void refreshContext(), 30_000);
}
function resumeContext() {
  if (!document.hidden && onHome()) void refreshContext();
}
watch([contextNeeded, () => contextCard.value?.id], () => void refreshContext());
watch(() => appUser.value?.id, () => {
  ++contextGeneration;
  context.value = null;
  contextStudios.value = [];
  contextCard.value = null;
  contextError.value = "";
  void refreshContext();
});
onMounted(() => {
  startContext();
  window.addEventListener("focus", resumeContext);
  document.addEventListener("visibilitychange", resumeContext);
});
onActivated(startContext);
onDeactivated(stopContext);
onUnmounted(() => {
  stopContext();
  window.removeEventListener("focus", resumeContext);
  document.removeEventListener("visibilitychange", resumeContext);
});
function editContext(card: HomeCard) {
  contextCard.value = card;
  contextZone.value = card.context?.zoneId ?? "";
  contextTimeEnabled.value = !!(card.context?.start && card.context?.end);
  contextStart.value = card.context?.start ?? "08:00";
  contextEnd.value = card.context?.end ?? "22:00";
  contextPin.value = card.pinWhenActive ?? false;
  contextStudio.value = card.studioId ? String(card.studioId) : "";
  contextSelection.value = card.selection ?? "";
  contextWeekdays.value = [...(card.context?.weekdays ?? [])];
  contextCondition.value = card.context?.condition ?? "";
  contextThreshold.value = conditionThreshold(card.context);
}
function saveContext() {
  const card = contextCard.value;
  contextCard.value = null;
  if (!card || !appUser.value) return;
  const rule = {
    ...(contextZone.value ? { zoneId: contextZone.value } : {}),
    ...(contextTimeEnabled.value ? { start: contextStart.value || "08:00", end: contextEnd.value || "22:00" } : {}),
    ...(contextWeekdays.value.length ? { weekdays: [...contextWeekdays.value] } : {}),
    ...(contextCondition.value ? { condition: contextCondition.value, ...(typeof contextThreshold.value==="number" && Number.isFinite(contextThreshold.value) && contextThreshold.value>0 && contextThreshold.value<=(contextCondition.value==="intake-gap"?20000:168)? {threshold:contextThreshold.value}: {}) } : {}),
  };
  changeCard({
    ...card,
    context: Object.keys(rule).length ? rule : undefined,
    pinWhenActive: contextPin.value,
    ...(card.type === "headcount" ? { studioId: Number(contextStudio.value) || undefined } : {}),
    ...(widgetDefinition(card.type)?.selection ? { selection: contextSelection.value || undefined } : {}),
  });
}
let readSignature = "";
watch(
  () => JSON.stringify(readNeeds.value),
  (signature) => {
    if (
      !readSignature ||
      signature === readSignature ||
      location.pathname.replace(/\/$/, "") !== "/home"
    )
      return;
    if (!reading) void load();
  },
  { flush: "post" },
);
function changeCard(card: HomeCard) {
  layout.value = layout.value.map((item) =>
    item.id === card.id ? card : item,
  );
}
function moveCard(from: HomeCard["id"], to: HomeCard["id"]) {
  if (from === to) return;
  const source = layout.value.findIndex((card) => card.id === from);
  const target = layout.value.findIndex((card) => card.id === to);
  if (source < 0 || target < 0) return;
  const next = [...layout.value];
  const [moved] = next.splice(source, 1);
  next.splice(target, 0, moved);
  layout.value = next;
  editStatus.value = moved.label + " moved.";
}
function resizeCard(id: HomeCard["id"], width: HomeCard["width"]) {
  const card = layout.value.find((item) => item.id === id);
  if (!card || card.width === width) return;
  changeCard({ ...card, width });
  editStatus.value =
    card.label + (width === "full" ? " is full width." : " is half width.");
}
const {
  gesture,
  start: startGesture,
  track: trackGesture,
  finish: finishGesture,
  cancel: cancelGesture,
} = useHomeLayoutGestures(() => cardGrid.value, moveCard, resizeCard);
function moveWithKeys(event: KeyboardEvent, card: HomeCard) {
  const shift = { ArrowUp: -1, ArrowLeft: -1, ArrowRight: 1, ArrowDown: 1 }[
    event.key
  ];
  if (!shift) return;
  event.preventDefault();
  const ids = [
    ...(cardGrid.value?.querySelectorAll<HTMLElement>("[data-home-card]") ??
      []),
  ]
    .filter((element) => element.getClientRects().length)
    .map((element) => element.dataset.homeCard as HomeCard["id"]);
  const target = ids[ids.indexOf(card.id) + shift];
  if (target) {
    moveCard(card.id, target);
    const handle = event.currentTarget as HTMLButtonElement;
    void nextTick(() => handle.focus());
  }
}
function setEditing(open: boolean, focus = true) {
  editingLayout.value = open;
  editStatus.value = "";
  if (!open) {
    galleryOpen.value = false;
    contextCard.value = null;
    cancelGesture();
  }
  if (focus)
    void nextTick(() =>
      (open ? doneButton.value : customizeButton.value)?.focus({
        preventScroll: true,
      }),
    );
}
function onEditorEscape(event: KeyboardEvent) {
  if (!editingLayout.value || galleryOpen.value) return;
  event.preventDefault();
  if (gesture.value) cancelGesture();
  else setEditing(false);
}
onDeactivated(() => setEditing(false, false));
watch(
  () => appUser.value?.id,
  () => setEditing(false, false),
);
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const count = (value: number | null | undefined) =>
  value == null ? "—" : number.format(value);
const shortDate = (value: string) =>
  new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(value + "T12:00:00Z"));

const weight = computed(() =>
  measurements.value
    ? weightOverview(
        measurements.value,
        day.value,
        weightSettings.value?.target,
      )
    : null,
);
const weightChartPoints = computed(() =>
  (weight.value?.sparklinePoints ?? []).map((point) => ({
    x: point.x / 220,
    y: point.y / 60,
    label: point.day,
    values: [kgText(point.kg) + " kg", "Daily median"],
  })),
);
const movement = computed(() =>
  movementForDay(activity.value?.days ?? [], day.value),
);
const activityDay = computed(() => movement.value.day);
const weightGap = computed(() =>
  weightSettings.value
    ? weightTargetGap(
        weight.value?.average,
        weightSettings.value.target,
        weightSettings.value.activeGoal?.targetMax,
        weightSettings.value.direction ?? weightSettings.value.activeGoal?.direction,
      )
    : null,
);
const completeActivity = computed(
  () =>
    activity.value?.days.filter(
      (item) =>
        item.day >= dateAt(day.value, -6) &&
        item.day <= day.value &&
        completeDay(item),
    ) ?? [],
);
const activityAverage = computed(() => average(completeActivity.value));
const movementTrendDates = computed(()=>Array.from({length:7},(_,i)=>dateAt(day.value,i-6)));
const movementTrend = computed(()=>movementTrendDates.value.map(date=>completeActivity.value.find(item=>item.day===date)?.steps??null));
const workout = computed(() =>
  training.value ? trainingOverview(training.value, day.value) : null,
);
const workoutDuration = computed(() =>
  workout.value ? recordedDuration(workout.value.logged) : null,
);
const trainingTitle = computed(() =>
  workout.value?.logged.length
    ? workout.value.logged.map(sessionLabel).join(" · ")
    : workout.value?.planned.length
      ? workout.value.planned.map((item) => item.name).join(" · ")
      : workout.value?.rest
        ? "Rest day"
        : "No session logged",
);

const widgetSources = computed<WidgetSources>(() => ({
  ...extras.value, day: day.value, today: today(), saved: savedQueries.value,
  placesCoverage: readNeeds.value.placesCoverage && sourceReady.placesCoverage ? extras.value.placesCoverage : undefined,
  digitalCoverage: readNeeds.value.digitalCoverage && sourceReady.digitalCoverage ? extras.value.digitalCoverage : undefined,
  journalCoverage: readNeeds.value.journalCoverage && sourceReady.journalCoverage ? extras.value.journalCoverage : undefined,
  nutrition: nutrition.value, targets: goals.value,
  nutritionHistory: readNeeds.value.nutritionHistory && sourceReady.weeks ? nutritionHistory.value : undefined,
  measurements: readNeeds.value.weightHistory ? measurements.value : undefined,
  activity: readNeeds.value.activityHistory ? activity.value?.days : undefined,
  training: readNeeds.value.training ? training.value : undefined,
}));
const selectionOptions = computed(() => contextCard.value ? widgetOptions(contextCard.value, widgetSources.value) : []);
const sourceLabels: Record<string,string> = {
  nutrition:"intake", nutritionSettings:"calorie target", weeks:"nutrition history", weight:"weight",
  activity:"movement", training:"training", body:"measurements", foods:"favorites", places:"Places",
  digital:"digital activity", journal:"journal", milestones:"milestones", insight:"insights",
  savedMetrics:"saved metrics", placesCoverage:"Places coverage", digitalCoverage:"digital coverage",
  journalCoverage:"journal coverage",
};
function widgetSourceKeys(card: HomeCard) {
  return homeReadSourceKeys(homeReadNeeds([card],available.value,[]))
    .map(key=>key==="nutritionSettings"&&readNeeds.value.nutritionDay?"nutrition":key);
}
function widgetLoading(card: HomeCard) {
  return widgetSourceKeys(card).some(key=>loading[key]);
}
function widgetError(card: HomeCard) {
  const failed=widgetSourceKeys(card).filter(key=>errors[key]);
  return failed.length?"Could not refresh "+failed.map(key=>sourceLabels[key]??key).join(", ")+".":"";
}
function retryWidget(card: HomeCard) {
  const keys=widgetSourceKeys(card);
  const failed=keys.filter(key=>errors[key]);
  return reading ? load() : loadSources(failed.length?failed:keys);
}
watch(() => appUser.value?.id, () => {
  extras.value = {};
  for(const key of Object.keys(errors))errors[key]="";
  for(const key of Object.keys(sourceReady))sourceReady[key]=false;
  insightCacheKey=""; insightLoadedAt=0;
  savedQueries.value = [];
  nutrition.value = undefined;
  nutritionHistory.value = [];
  goals.value = undefined;
  measurements.value = undefined;
  weightSettings.value = undefined;
  training.value = undefined;
  activity.value = undefined;
});
async function load() { return loadSources(); }
async function loadSources(only?: readonly string[]) {
  reading = true;
  const version = ++revision,
    selectedDay = day.value,
    freshnessVersion = refresh.freshness.capture();
  try {
    await loadAccess();
  } catch {
    if(version===revision) {
      errors.connection = "Could not check your session. Reconnect and retry.";
      reading = false;
    }
    return;
  }
  if (version !== revision) return;
  errors.connection = "";
  if (!appUser.value) {
    location.replace(signInUrl(true));
    return;
  }
  savedQueries.value = readSaved(localStorage, appUser.value.id);
  const needs = readNeeds.value;
  const signature = JSON.stringify(needs);
  // A changed layout needs a full read even when the user requested a scoped retry.
  if (only && signature!==readSignature) only=undefined;
  readSignature = signature;
  const planned = new Set(homeReadSourceKeys(needs));
  for (const key of Object.keys(loading)) loading[key]=false;
  for (const key of Object.keys(errors)) if(key!=="connection"&&!planned.has(key)) errors[key]="";
  if(!planned.has("insight")) { insightCacheKey=""; insightLoadedAt=0; }
  async function card(key: string, read: () => Promise<() => void>) {
    if(only&&!only.includes(key)) return;
    loading[key] = true;
    errors[key] = "";
    try {
      const apply = await read();
      if (version === revision) { apply(); sourceReady[key]=true; }
    } catch (cause) {
      if (version === revision) {
        sourceReady[key]=false;
        errors[key] = cause instanceof Error ? cause.message : "Could not refresh this summary.";
      }
    } finally {
      if (version === revision) {
        loading[key] = false;
        if(key==="insight"){insightCacheKey=selectedDay;insightLoadedAt=Date.now();}
      }
    }
  }
  await Promise.all([
    needs.nutritionDay
      ? card("nutrition", async () => {
          const [log, targets] = await Promise.all([
            apiJson<Day>("/nutrition/day?date=" + selectedDay),
            apiJson<Goals>("/nutrition/goals"),
          ]);
          return () => {
            nutrition.value = log;
            goals.value = targets;
          };
        })
      : Promise.resolve(),
    needs.nutritionSettings && !needs.nutritionDay ? card("nutritionSettings", async () => {
      const targets = await apiJson<Goals>("/nutrition/goals");
      return () => { goals.value = targets; };
    }) : Promise.resolve(),
    needs.sync ? card("sync", async () => {
      const data = await apiJson<NonNullable<HomeExtraData["sync"]>>("/digital-activity/config", {cache:"no-store"});
      return () => { extras.value.sync = data; };
    }) : Promise.resolve(),
    needs.placesCoverage ? card("placesCoverage", async () => {
      const report = await apiJson<PlacesAnalysis>("/places/history?from="+dateAt(selectedDay,-6)+"&to="+selectedDay,{cache:"no-store"});
      const days=report.periods.daily.filter(d=>d.known+d.movement+(d.unclassified??0)>0).map(d=>d.day);
      return () => { extras.value.placesCoverage = days; };
    }) : Promise.resolve(),
    needs.digitalCoverage ? card("digitalCoverage", async () => {
      const report=await apiJson<DigitalReport>("/digital-activity/overview?from="+dateAt(selectedDay,-6)+"&to="+selectedDay,{cache:"no-store"});
      const days=(report.daily??[]).filter(d=>(d.estimatedUnique??d.unique)>0||d.afk>0).map(d=>d.day);
      return () => { extras.value.digitalCoverage = days; };
    }) : Promise.resolve(),
    needs.journalCoverage ? card("journalCoverage", async () => {
      const data=await apiJson<{items:JournalEntry[]}>("/journal/entries?start="+dateAt(selectedDay,-6)+"&end="+selectedDay+"&limit=30",{cache:"no-store"});
      return () => { extras.value.journalCoverage = data.items.map(e=>e.effectiveDay); };
    }) : Promise.resolve(),
    needs.body ? card("body", async () => {
      const data = await apiJson<{fields:string[]; rows:BodyRow[]}>("/weight/body/readings");
      return () => { extras.value.body = data; };
    }) : Promise.resolve(),
    needs.foods ? card("foods", async () => {
      const data = await apiJson<{foods:Food[]}>("/nutrition/foods");
      return () => { extras.value.foods = data.foods; };
    }) : Promise.resolve(),
    needs.places ? card("places", async () => {
      const [report, config] = await Promise.all([
        apiJson<PlacesAnalysis>("/places/history?from="+selectedDay+"&to="+selectedDay, {cache:"no-store"}),
        apiJson<PlacesConfig>("/places/config", {cache:"no-store"}),
      ]);
      return () => { extras.value.places = {report,zones:config.zones}; };
    }) : Promise.resolve(),
    needs.digital ? card("digital", async () => {
      const [data, previous] = await Promise.all([
        apiJson<DigitalReport>("/digital-activity/overview?from="+selectedDay+"&to="+selectedDay, {cache:"no-store"}),
        shownCards.value.some(card=>card.type==="screen-time")
          ? apiJson<DigitalReport>("/digital-activity/overview?from="+dateAt(selectedDay,-7)+"&to="+dateAt(selectedDay,-1), {cache:"no-store"}).catch(()=>undefined)
          : Promise.resolve(undefined),
      ]);
      return () => { extras.value.digital = {...data,previousDaily:previous?.daily}; };
    }) : Promise.resolve(),
    needs.journal ? card("journal", async () => {
      const data = await apiJson<{items:JournalEntry[]}>("/journal/entries?end="+selectedDay+"&limit=10", {cache:"no-store"});
      return () => { extras.value.journal = data.items; };
    }) : Promise.resolve(),
    needs.milestones ? card("milestones", async () => {
      const data = await apiJson<GoalOverview>("/goals/overview", {cache:"no-store"});
      return () => { extras.value.milestones = data; };
    }) : Promise.resolve(),
    needs.insight && (only?.includes("insight") || insightCacheKey !== selectedDay || Date.now()-insightLoadedAt >= 300000) ? card("insight", async () => {
      const data = await apiJson<DiscoveryResult>("/analytics/discover", {
        method:"POST",body:JSON.stringify({range:homeDiscoveryRange(selectedDay,today()),limit:3}),cache:"no-store"
      });
      return () => { extras.value.insight = data; };
    }) : Promise.resolve(),
    needs.savedMetricIds.length ? card("savedMetrics", async () => {
      const definitions = savedQueries.value.filter(q=>needs.savedMetricIds.includes(q.id)&&q.draft.mode==="query"&&!q.draft.second&&!q.draft.groupBy);
      const results = await Promise.all(definitions.map(async q => {
        try {
          const first = await apiJson<QueryResult>("/analytics/query", {method:"POST",body:JSON.stringify(payload(q.draft)),cache:"no-store"});
          // Fetch the final page for the latest observed point of the saved range.
          const offset = Math.max(0, first.total - 50);
          const data = offset > 0 ? await apiJson<QueryResult>("/analytics/query", {method:"POST",body:JSON.stringify(payload(q.draft,offset)),cache:"no-store"}) : first;
          return [q.id,data] as const;
        } catch { return [q.id,null] as const; }
      }));
      return () => { extras.value.savedMetrics = Object.fromEntries(results); };
    }) : Promise.resolve(),
    needs.nutritionHistory
      ? card("weeks", async () => {
          const data = await apiJson<{ days: Summary[] }>(
            "/nutrition/history?days=98",
          );
          return () => {
            nutritionHistory.value = data.days ?? [];
          };
        })
      : Promise.resolve(),
    needs.weightSettings
      ? card("weight", async () => {
          const config = await apiJson<WeightSettings>("/weight/settings");
          if (!needs.weightHistory)
            return () => {
              weightSettings.value = config;
              measurements.value = undefined;
            };
          const log = await apiJson<{ measurements: Measurement[] }>(
            "/weight/measurements",
          );
          return () => {
            weightSettings.value = config;
            measurements.value = log.measurements;
          };
        })
      : Promise.resolve(),
    needs.training
      ? card("training", async () => {
          const data = await apiJson<Analytics>("/training/analytics");
          return () => {
            training.value = data;
          };
        })
      : Promise.resolve(),
    needs.activityHistory
      ? card("activity", async () => {
          const days = Math.min(
            365,
            Math.max(
              98,
              Math.ceil(
                (Date.parse(today()) - Date.parse(selectedDay)) / 86400000,
              ) + 7,
            ),
          );
          const data = await apiJson<ActivityHistory>(
            "/activity/history?days=" + days,
          );
          return () => {
            activity.value = data;
          };
        })
      : Promise.resolve(),
  ]);
  if (version === revision) {
    reading = false;
    if(onHome()&&JSON.stringify(readNeeds.value)!==readSignature) {
      void load();
      return;
    }
    if(!only)refresh.freshness.markFresh(freshnessVersion);
  }
}
const awaitingActivityShortcut = ref(false);
function activityShortcutReturned() {
  if (
    !awaitingActivityShortcut.value ||
    document.hidden ||
    location.pathname.replace(/\/$/, "") !== "/home"
  )
    return;
  awaitingActivityShortcut.value = false;
  window.dispatchEvent(new Event("dacho:clear-records"));
  void load();
}
function rollover() {
  if (location.pathname.replace(/\/$/, "") !== "/home" || document.hidden)
    return;
  const now = today();
  if (now !== currentDay) {
    currentDay = now;
    if (day.value !== now) {
      day.value = now;
      return;
    }
  }
}
watch(day, (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today()) return;
  nutrition.value = undefined;
  insightCacheKey=""; insightLoadedAt=0; errors.insight="";
  for(const key of ["nutrition","places","digital","journal","insight","placesCoverage","digitalCoverage","journalCoverage"])sourceReady[key]=false;
  extras.value = { ...extras.value, places: undefined, digital: undefined, journal: undefined, insight: undefined, placesCoverage: undefined, digitalCoverage: undefined, journalCoverage: undefined };
  void load();
});
onMounted(() => {
  window.addEventListener("focus", activityShortcutReturned);
  document.addEventListener("visibilitychange", activityShortcutReturned);
  void load();
});
onUnmounted(() => {
  window.removeEventListener("focus", activityShortcutReturned);
  document.removeEventListener("visibilitychange", activityShortcutReturned);
});
</script>
<template>
  <main
    class="home-page page-grid site-frame dashboard-page"
    :class="{ 'home-is-editing': editingLayout }"
    :data-disable-pull-refresh="editingLayout ? '' : undefined"
    @keydown.esc="onEditorEscape"
  >
    <PageHeader title="Home" />
    <div class="page-body dashboard-stack">
      <PageToolbar
        :title="
          editingLayout
            ? 'Edit Home'
            : day === today()
              ? 'Today'
              : 'Daily overview'
        "
      >
        <template v-if="editingLayout">
          <button
            type="button"
            class="home-add-card"
            aria-haspopup="dialog"
            @click="galleryOpen = true"
          >
            <AppIcon name="add" :size="17" />Add card
          </button>
          <button
            ref="doneButton"
            type="button"
            class="home-edit-done"
            @click="setEditing(false)"
          >
            Done
          </button>
        </template>
        <template v-else>
          <button
            v-if="appUser"
            ref="customizeButton"
            type="button"
            class="toolbar-icon-button home-customize"
            aria-label="Customize Home"
            title="Customize Home"
            @click="setEditing(true)"
          >
            <AppIcon name="edit" :size="18" />
          </button>
          <DatePicker
            :model-value="day"
            label="Overview date"
            :max="today()"
            @update:model-value="chooseDay"
            toolbar
          />
        </template>
      </PageToolbar>
      <div v-if="editingLayout && (workspaceDevice || workspaceSyncMessage)" class="dashboard-panel dashboard-inset">
        <p v-if="workspaceDevice" class="muted">Editing {{ workspaceDevice.label }} · {{ workspaceDevice.kind }} dashboard</p>
        <p v-if="workspaceSyncMessage" role="status">{{ workspaceSyncMessage }}</p>
        <button v-if="workspaceSyncMessage" type="button" @click="reloadWorkspace">Reload server layout</button>
      </div>
      <PlaceActivitySuggestions v-if="appUser && permitted('places') && permitted('boostcamp') && !editingLayout && day === today()" />
      <div
        ref="cardGrid"
        class="home-cards"
        @pointermove="trackGesture"
        @pointerup="finishGesture"
        @pointercancel="cancelGesture"
        @lostpointercapture="cancelGesture"
      >
        <div
          v-for="card in shownCards"
          :key="card.id"
          class="home-card-slot"
          :data-home-card="card.id"
          :data-width="
            gesture?.mode === 'resize' && gesture.id === card.id
              ? gesture.width
              : card.width
          "
          :class="{
            'home-drag-source':
              gesture?.active &&
              gesture.mode === 'move' &&
              gesture.id === card.id,
            'home-drop-target':
              gesture?.target === card.id && gesture.id !== card.id,
          }"
        >
          <div class="home-card-content" :inert="editingLayout">
            <NutritionHomeWidget v-if="(card.type==='nutrition'||card.type==='remaining') && card.visible"
              :card="card" :day="day" :summary="nutrition" :targets="goals"
              :data-width="card.width" :loading="loading.nutrition" :error="widgetError(card)" @retry="retryWidget(card)"/>
            <WidgetCard
              v-else-if="card.type === 'weight' && card.visible"
              title="Weight" icon="weight" href="/weight" class="home-weight"
              :data-width="card.width"
              :aria-busy="loading.weight" :refresh-error="weight?.latest&&errors.weight?'Could not refresh weight. Showing saved data.':undefined" :refresh-busy="loading.weight" @retry="retryWidget(card)"
            >
              <LoadingSkeleton
                v-if="loading.weight && !weight"
                :count="2"
                label="Loading weight…"
              />
              <div v-else-if="weight?.latest" class="home-weight-details">
                <div class="home-card-summary">
                  <WidgetMetric :value="weight.average==null?'—':kgText(weight.average)" unit="kg" label="7-day avg."/>
                  <p v-if="weightGap != null" class="home-note home-goal">
                    {{
                      weightGap === 0
                        ? "At target"
                        : kgText(Math.abs(weightGap)) + " kg to target"
                    }}<template v-if="weightGoalLabel(weightSettings?.direction ?? weightSettings?.activeGoal?.direction)"> · {{ weightGoalLabel(weightSettings?.direction ?? weightSettings?.activeGoal?.direction) }}</template>
                  </p>
                </div>
                <WidgetPlot v-if="weightChartPoints.length>=2" :points="weightChartPoints" label="Daily median weight"/>
              </div>
              <WidgetState v-else-if="errors.weight" title="Unable to refresh weight" :description="widgetError(card)" icon="warning" action="Retry" @action="retryWidget(card)"/>
              <p v-else class="home-note">No weight recorded yet.</p>
              <template #footer><WidgetAction href="/weight?action=log#weight" icon="add">Log weight</WidgetAction></template>
            </WidgetCard>
            <WidgetCard
              v-else-if="card.type === 'activity' && card.visible"
              title="Movement" icon="activity" href="/training#movement" class="home-activity"
              :data-width="card.width"
              :aria-busy="loading.activity" :refresh-error="activity&&errors.activity?widgetError(card)+' Showing loaded data.':undefined" :refresh-busy="loading.activity" @retry="retryWidget(card)"
            >
              <LoadingSkeleton
                v-if="loading.activity && !activity"
                :count="2"
                label="Loading activity…"
              />
              <template v-else-if="activity">
                <WidgetMetricPair>
                  <WidgetMetric :value="count(activityDay?.steps)" label="Steps" :context="movement.historical?'Latest · '+formatDay(activityDay!.day):undefined"/>
                  <template #secondary><WidgetMetric :value="count(activityAverage)" label="7-day avg." secondary/></template>
                </WidgetMetricPair>
                <div v-if="completeActivity.length" class="home-movement-trend">
                  <p class="widget-metric-label">{{completeActivity.length}}/7 complete days</p>
                  <WidgetSparkline :values="movementTrend" :labels="movementTrendDates" label="Completed daily steps" unit="steps"/>
                </div>
              </template>
              <WidgetState v-else-if="errors.activity" title="Unable to refresh movement" :description="widgetError(card)" icon="warning" action="Retry" @action="retryWidget(card)"/>
              <p v-else class="home-note">No activity recorded yet.</p>
              <template #footer>
                <WidgetAction v-if="activityShortcutUrl" :href="activityShortcutUrl" trailing-icon="external" rel="external" @click="awaitingActivityShortcut=true">Sync activity</WidgetAction>
                <WidgetAction v-else href="/training#activity-settings">Set up shortcut</WidgetAction>
              </template>
            </WidgetCard>
            <WidgetCard
              v-else-if="card.type === 'training' && card.visible"
              title="Training" icon="training" :href="workout?.logged.length===1?'/training?session='+encodeURIComponent(workout.logged[0].id)+'#sessions':'/training#sessions'" class="home-training"
              :data-width="card.width"
              :aria-busy="loading.training" :refresh-error="training&&errors.training?widgetError(card)+' Showing loaded data.':undefined" :refresh-busy="loading.training" @retry="retryWidget(card)"
            >
              <LoadingSkeleton
                v-if="loading.training && !training"
                :count="2"
                label="Loading training…"
              />
              <div
                v-else-if="training && workout"
                class="home-training-details"
              >
                <div class="home-card-summary">
                  <WidgetMetric :value="trainingTitle" text-value label="Workout"/>
                  <p v-if="workoutDuration" class="home-note">
                    {{ durationLabel(workoutDuration) }} recorded
                  </p>
                  <p v-if="workout.next" class="home-note">
                    Next workout · {{ workout.next.name }} ·
                    {{ formatDay(workout.next.day) }}
                  </p>
                  <p
                    v-else-if="
                      !workout.logged.length && !workout.planned.length
                    "
                    class="home-note"
                  >
                    No dated schedule available.
                  </p>
                </div>
                <WidgetCoverage single :rows="[{label:'Workouts this week',days:workout.week.map(item=>item.logged)}]" :dates="workout.week.map(item=>item.day)" :future="workout.week.map(item=>item.future)" present-label="Workout logged" missing-label="No workout logged"/>
              </div>
              <WidgetState v-else-if="errors.training" title="Unable to refresh training" :description="widgetError(card)" icon="warning" action="Retry" @action="retryWidget(card)"/>
              <p v-else class="home-note">No training history recorded.</p>
              <template #footer><WidgetAction href="/training?action=log#all-sessions" icon="add">Add activity</WidgetAction></template>
            </WidgetCard>
            <GymOccupancy
              v-else-if="card.type === 'gym' && card.visible"
              :data-width="card.width"
            />
            <GymHeadcount
              v-else-if="card.type === 'headcount' && !editingLayout && card.studioId && card.context?.zoneId"
              :studio-id="card.studioId"
              :zone-id="card.context.zoneId"
              :data-width="card.width"
            />
            <WidgetCard v-else-if="card.type === 'headcount'" title="Gym Observation" icon="gymObservation" :data-width="card.width">
              <WidgetState title="Set up gym observation" description="Choose a studio and Places zone." icon="settings" action="Configure widget" @action="editContext(card)"/>
            </WidgetCard>
            <GoalsSummary
              v-else-if="card.type === 'goals' && card.visible"
              :data-width="card.width"
            />
            <WeeklySummary
              v-else-if="card.type === 'weeks' && card.visible"
              :data-width="card.width"
              :day="today()"
              :nutrition="nutritionHistory"
              :activity="activity?.days ?? []"
              :measurements="measurements ?? []"
              :sessions="
                training && !training.omitted ? training.sessions : undefined
              "
              :loading="widgetLoading(card)"
              :error="!!widgetError(card)" :error-detail="widgetError(card)" @retry="retryWidget(card)"
            />
            <JournalPrompts v-else-if="card.type === 'journal-prompts'" :data-width="card.width" home />
            <QuickFoodWidget v-else-if="card.type === 'quick-food'" :data-width="card.width" :day="day" :foods="extras.foods" :loading="loading.foods" :error="widgetError(card)" @saved="load" @retry="retryWidget(card)" />
            <TimelineHomeWidget v-else-if="card.type === 'timeline'" :data-width="card.width" :day="day" />
            <QuickJournalWidget v-else-if="card.type === 'journal-quick'" :data-width="card.width" :day="day" @saved="load" />
            <CompactHomeWidget
              v-else-if="!standardWidgets.has(card.type)"
              :card="card"
              :view="widgetView(card, widgetSources)"
              :loading="widgetLoading(card)"
              :error="widgetError(card)"
              @configure="editContext(card)"
              @retry="retryWidget(card)"
            />
          </div>
          <template v-if="editingLayout && card.visible">
            <button type="button" class="home-card-edit home-card-context" :aria-label="'Visibility settings for ' + card.label" title="Widget visibility" @click="editContext(card)">
              <AppIcon name="settings" :size="18" />
            </button>
            <button
              type="button"
              class="home-card-edit home-card-remove"
              :aria-label="'Remove ' + card.label"
              @click="
                changeCard({ ...card, visible: false });
                editStatus = card.label + ' removed.';
              "
            >
              <AppIcon name="minus" :size="18" />
            </button>
            <button
              type="button"
              class="home-card-edit home-card-drag"
              :aria-label="'Move ' + card.label"
              title="Drag to move or use the arrow keys"
              aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
              @pointerdown="startGesture($event, card, 'move')"
              @keydown="moveWithKeys($event, card)"
            >
              <AppIcon name="grip" :size="18" />
            </button>
            <button
              type="button"
              class="home-card-edit home-card-resize"
              :aria-label="
                card.label +
                (card.width === 'half'
                  ? ' · Make full width'
                  : ' · Make half width')
              "
              title="Drag or tap to change width"
              @pointerdown="startGesture($event, card, 'resize')"
              @click="
                (event) => {
                  if (!event.detail)
                    resizeCard(
                      card.id,
                      card.width === 'full' ? 'half' : 'full',
                    );
                }
              "
            >
              <AppIcon name="resize" :size="18" />
            </button>
          </template>
        </div>
      </div>
      <p
        v-if="appUser && !eligibleCards.some((card) => card.visible)"
        class="home-note"
      >
        No cards selected.
      </p>
      <p v-else-if="!hasTrackers" class="muted">
        Open the account menu to access your enabled tools and settings.
      </p>
      <div v-if="errors.connection" class="home-connection-error" role="alert">
        <p class="home-note">{{errors.connection}}</p>
        <WidgetAction @click="load">Retry connection</WidgetAction>
      </div>
    </div>
    <AppSheet :open="!!contextCard" :title="contextCard ? contextCard.label + (widgetDefinition(contextCard.type)?.selection ? ' · Settings' : ' · Visibility') : 'Widget visibility'" @close="saveContext">
      <div v-if="contextCard" class="home-context-settings">
        <label v-if="widgetDefinition(contextCard.type)?.selection">
          {{ widgetDefinition(contextCard.type)?.selection }}
          <select v-model="contextSelection" :aria-label="widgetDefinition(contextCard.type)?.selection">
            <option value="">Choose an item</option>
            <option v-if="contextSelection && !selectionOptions.some(item => item.value === contextSelection)" :value="contextSelection">Saved selection (unavailable)</option>
            <option v-for="item in selectionOptions" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>
        </label>
        <p class="home-note">Choose when this widget is shown. Location and time restrictions must both match.</p>
        <label v-if="permitted('places')">
          Places zone
          <select v-model="contextZone" aria-label="Places zone">
            <option value="">Any location</option>
            <option v-if="contextZone && !context?.zones.some(zone => zone.id === contextZone)" :value="contextZone">Saved zone (unavailable)</option>
            <option v-for="zone in context?.zones ?? []" :key="zone.id" :value="zone.id">{{ zone.name }}</option>
          </select>
        </label>
        <p v-if="contextError" class="home-note">{{ contextError }}</p>
        <label class="home-context-check"><input v-model="contextTimeEnabled" type="checkbox" /> Limit to a time window</label>
        <div v-if="contextTimeEnabled" class="home-context-times">
          <label>From <TimePicker v-model="contextStart" label="From" required /></label>
          <label>Until <TimePicker v-model="contextEnd" label="Until" required /></label>
          <p class="home-note">Local device time. Overnight windows are supported.</p>
        </div>
        <label v-if="contextCard.type === 'headcount'">
          Studio
          <select v-model="contextStudio" aria-label="Studio">
            <option value="">Choose a gym</option>
            <option v-if="contextStudio && !contextStudios.some(studio => String(studio.id) === contextStudio)" :value="contextStudio">Saved studio (unavailable)</option>
            <option v-for="studio in contextStudios" :key="studio.id" :value="String(studio.id)">{{ studio.name }}</option>
          </select>
        </label>
        <p v-if="contextCard.type === 'headcount'" class="home-note">Gym Observation requires both a studio and a Places zone.</p>
        <fieldset class="home-context-weekdays">
          <legend>Days of the week</legend>
          <p class="home-note">Leave all unchecked for every day.</p>
          <div class="home-weekday-options">
            <label v-for="(label,index) in weekdays" :key="index"><input v-model="contextWeekdays" type="checkbox" :value="index"/>{{label}}</label>
          </div>
        </fieldset>
        <label>Data condition
          <select v-model="contextCondition" aria-label="Data condition" @change="contextThreshold = contextCondition === 'intake-gap' ? 1000 : 2">
            <option value="">Always when context matches</option>
            <option v-if="contextCondition && !supportedConditions.includes(contextCondition)" :value="contextCondition">Saved condition (unavailable)</option>
            <option v-for="condition in supportedConditions" :key="condition" :value="condition">{{conditionLabels[condition]}}</option>
          </select>
        </label>
        <label v-if="['intake-gap','workout-recent','desktop-sync-overdue'].includes(contextCondition)">Threshold ({{contextCondition === 'intake-gap' ? 'kcal' : 'hours'}})
          <input v-model.number="contextThreshold" type="number" min="0.1" :max="contextCondition === 'intake-gap' ? 20000 : 168" step="any"/>
        </label>
        <p v-if="contextCondition" class="home-note">Data conditions only apply to Today and require successful source data.</p>
        <label class="home-context-check"><input v-model="contextPin" type="checkbox" /> Show at top when visible</label>
      </div>
    </AppSheet>
    <HomeCardGallery
      :open="galleryOpen"
      :cards="galleryCards"
      @close="galleryOpen = false"
      @add="addCard"
      @reset="layout = defaultHomeLayout"
    />
    <p v-if="editingLayout" class="visually-hidden" role="status">
      {{ editStatus }}
    </p>
    <Teleport to="body">
      <div
        v-if="gesture?.active && gesture.mode === 'move'"
        aria-hidden="true"
        class="home-drag-preview"
        :style="{ left: gesture.x + 'px', top: gesture.y + 'px' }"
      >
        {{ gesture.label }}
      </div>
    </Teleport>
  </main>
</template>
