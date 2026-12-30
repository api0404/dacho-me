import {
  legacyOrder,
  widgetDefinition,
  widgetRegistry,
  type WidgetType,
} from "./widgetRegistry.ts";
export type HomeCard = {
  id: string;
  type: WidgetType;
  label: string;
  width: "full" | "half";
  visible: boolean;
  context?: HomeVisibility;
  pinWhenActive?: boolean;
  studioId?: number;
  selection?: string;
  quickFood?: QuickFoodChoice;
};
/** Both settings are kept, so switching the source does not lose a list. */
export type QuickFoodChoice = {
  source: "most-logged" | "fixed";
  count?: number;
  foodIds?: string[];
};
export const MAX_QUICK_FOODS = 12;
export const DEFAULT_QUICK_FOODS = 5;
export const dataConditions = [
  "weight-missing",
  "intake-gap",
  "workout-recent",
  "insight-available",
  "desktop-sync-overdue",
  "sleep-check",
] as const;
export type DataCondition = (typeof dataConditions)[number];
export type HomeVisibility = {
  zoneId?: string;
  start?: string;
  end?: string;
  weekdays?: number[];
  condition?: DataCondition;
  threshold?: number;
};
export const conditionLabels: Record<DataCondition, string> = {
  "weight-missing": "Weight not logged today",
  "intake-gap": "Remaining calories exceed threshold",
  "workout-recent": "Workout completed recently",
  "insight-available": "Ranked insight available",
  "desktop-sync-overdue": "Desktop synchronization overdue",
  "sleep-check": "Last night's sleep not confirmed",
};
export function conditionThreshold(rule: HomeVisibility | undefined) {
  return rule?.threshold ?? (rule?.condition === "intake-gap" ? 1000 : 2);
}
export function dataConditionMatches(
  rule: HomeVisibility | undefined,
  values: {
    weightMissing?: boolean;
    remainingKcal?: number;
    workoutAgeHours?: number;
    insightAvailable?: boolean;
    desktopSyncAgeHours?: number;
    sleepCheck?: boolean;
  },
): boolean {
  const threshold = conditionThreshold(rule);
  switch (rule?.condition) {
    case "weight-missing":
      return values.weightMissing === true;
    case "intake-gap":
      return values.remainingKcal != null && values.remainingKcal > threshold;
    case "workout-recent":
      return (
        values.workoutAgeHours != null &&
        values.workoutAgeHours >= 0 &&
        values.workoutAgeHours <= threshold
      );
    case "insight-available":
      return values.insightAvailable === true;
    case "desktop-sync-overdue":
      return (
        values.desktopSyncAgeHours != null &&
        values.desktopSyncAgeHours > threshold
      );
    case "sleep-check":
      return values.sleepCheck === true;
    default:
      return true;
  }
}
export type HomeContext = {
  currentZoneId: string | null;
  zones: { id: string; name: string }[];
};

const validTime = (value: unknown): value is string =>
  typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

export function homeContextMatches(
  rule: HomeVisibility | undefined,
  currentZoneId: string | null,
  localTime: string,
  weekday?: number,
): boolean {
  if (!rule) return true;
  if (
    rule.weekdays?.length &&
    (weekday == null || !rule.weekdays.includes(weekday))
  )
    return false;
  if (rule.zoneId && rule.zoneId !== currentZoneId) return false;
  if (rule.start || rule.end) {
    if (!validTime(rule.start) || !validTime(rule.end) || !validTime(localTime))
      return false;
    if (rule.start === rule.end) return true;
    return rule.start < rule.end
      ? localTime >= rule.start && localTime < rule.end
      : localTime >= rule.start || localTime < rule.end;
  }
  return true;
}

function restoreContext(value: unknown): HomeVisibility | undefined {
  if (!value || typeof value !== "object") return undefined;
  const rule = value as Record<string, unknown>;
  const zoneId =
    typeof rule.zoneId === "string" && rule.zoneId.length <= 100 && rule.zoneId
      ? rule.zoneId
      : undefined;
  const time =
    validTime(rule.start) && validTime(rule.end)
      ? { start: rule.start, end: rule.end }
      : {};
  const weekdays = Array.isArray(rule.weekdays)
    ? [
        ...new Set(
          rule.weekdays.filter(
            (n): n is number => Number.isInteger(n) && n >= 0 && n <= 6,
          ),
        ),
      ]
    : [];
  const condition =
    typeof rule.condition === "string" &&
    dataConditions.includes(rule.condition as DataCondition)
      ? (rule.condition as DataCondition)
      : undefined;
  const threshold =
    typeof rule.threshold === "number" &&
    Number.isFinite(rule.threshold) &&
    rule.threshold > 0 &&
    rule.threshold <= (condition === "intake-gap" ? 20000 : 168)
      ? rule.threshold
      : undefined;
  return zoneId || "start" in time || weekdays.length || condition
    ? {
        ...(zoneId ? { zoneId } : {}),
        ...time,
        ...(weekdays.length ? { weekdays } : {}),
        ...(condition
          ? { condition, ...(threshold != null ? { threshold } : {}) }
          : {}),
      }
    : undefined;
}

function restoreQuickFood(value: unknown): QuickFoodChoice | undefined {
  if (!value || typeof value !== "object") return undefined;
  const saved = value as Record<string, unknown>;
  if (saved.source !== "most-logged" && saved.source !== "fixed")
    return undefined;
  const count =
    Number.isInteger(saved.count) &&
    (saved.count as number) >= 1 &&
    (saved.count as number) <= MAX_QUICK_FOODS
      ? (saved.count as number)
      : undefined;
  const foodIds = Array.isArray(saved.foodIds)
    ? [
        ...new Set(
          saved.foodIds.filter(
            (id): id is string =>
              typeof id === "string" && !!id && id.length <= 100,
          ),
        ),
      ].slice(0, MAX_QUICK_FOODS)
    : [];
  return {
    source: saved.source,
    ...(count ? { count } : {}),
    ...(foodIds.length ? { foodIds } : {}),
  };
}

export function homeCardMatches(
  card: HomeCard,
  currentZoneId: string | null,
  localTime: string,
  weekday?: number,
): boolean {
  if (card.type === "headcount" && (!card.studioId || !card.context?.zoneId))
    return false;
  return homeContextMatches(card.context, currentZoneId, localTime, weekday);
}

const ordered = [
  ...legacyOrder,
  ...widgetRegistry
    .map((w) => w.type)
    .filter((type) => !legacyOrder.includes(type)),
];
export function createHomeCard(type: WidgetType, id: string = type): HomeCard {
  const definition = widgetDefinition(type)!;
  return {
    id,
    type,
    label: definition.label,
    width: definition.width,
    visible: definition.enabled === true,
    ...(type === "headcount" ? { pinWhenActive: true } : {}),
    // Asks in the morning and disappears once the night is confirmed.
    ...(type === "sleep"
      ? { pinWhenActive: true, context: { condition: "sleep-check" } }
      : {}),
  };
}
export const defaultHomeLayout: HomeCard[] = ordered.map((type) =>
  createHomeCard(type),
);
export const MAX_HOME_CARDS = 80;
/** Weight velocity is part of the Weight card. Saved layouts keep its place and room. */
function mergeWeightVelocity(items: unknown[]): unknown[] {
  type Saved = { id?: unknown; visible?: unknown; width?: unknown } | null;
  const cards = items as Saved[];
  const velocity = cards.find((item) => item?.id === "weight-velocity");
  if (!velocity) return items;
  const weight = cards.find((item) => item?.id === "weight");
  const rest = cards.filter((item) => item !== velocity);
  if (velocity.visible === false) return rest;
  if (!weight || weight.visible === false)
    return cards
      .filter((item) => item !== weight)
      .map((item) =>
        item === velocity ? { ...item, id: "weight", type: "weight" } : item,
      );
  return rest.map((item) =>
    item === weight ? { ...item, width: "full" } : item,
  );
}
export function restoreHomeLayout(value: unknown): HomeCard[] {
  if (!Array.isArray(value))
    return defaultHomeLayout.map((card) => ({ ...card }));
  const layout: HomeCard[] = [];
  const seen = new Set<string>();
  const types = new Set<WidgetType>();
  for (const item of mergeWeightVelocity(value).slice(
    0,
    MAX_HOME_CARDS,
  ) as any[]) {
    if (
      !item ||
      typeof item.id !== "string" ||
      item.id.length > 100 ||
      seen.has(item.id)
    )
      continue;
    const definition = widgetDefinition(
      typeof item.type === "string" ? item.type : item.id,
    );
    if (!definition || (!definition.repeatable && types.has(definition.type)))
      continue;
    // The canonical legacy ID is reserved for its own type.
    if (widgetDefinition(item.id) && item.id !== definition.type) continue;
    if (item.id !== definition.type && !definition.repeatable) continue;
    const card = createHomeCard(definition.type, item.id);
    seen.add(card.id);
    types.add(card.type);
    const context = restoreContext(item.context);
    const quickFood =
      card.type === "quick-food" ? restoreQuickFood(item.quickFood) : undefined;
    // A saved card without rules stays without rules.
    delete card.context;
    layout.push({
      ...card,
      width:
        item.width === "half" || item.width === "full"
          ? item.width
          : card.width,
      visible: item.visible !== false,
      ...(context ? { context } : {}),
      ...(typeof item.pinWhenActive === "boolean"
        ? { pinWhenActive: item.pinWhenActive }
        : {}),
      ...(card.type === "headcount" &&
      Number.isSafeInteger(item.studioId) &&
      item.studioId > 0
        ? { studioId: item.studioId }
        : {}),
      ...(definition.selection &&
      typeof item.selection === "string" &&
      item.selection.length <= 512
        ? { selection: item.selection }
        : {}),
      ...(quickFood ? { quickFood } : {}),
    });
  }
  return [
    ...layout,
    ...defaultHomeLayout
      .filter((card) => !types.has(card.type))
      .map((card) => ({ ...card })),
  ].slice(0, MAX_HOME_CARDS);
}
export type HomeAvailability = {
  nutrition: boolean;
  weight: boolean;
  training: boolean;
  places?: boolean;
  digital?: boolean;
  journal?: boolean;
  analytics?: boolean;
};
export function widgetAllowed(
  type: WidgetType,
  available: HomeAvailability,
): boolean {
  const module = widgetDefinition(type)?.module;
  if (type === "timeline")
    return !!(
      available.nutrition ||
      available.training ||
      available.places ||
      available.digital ||
      available.journal
    );
  if (type === "headcount") return !!(available.training && available.places);
  if (module === "goals") return available.weight || available.training;
  if (module === "workspace")
    return available.nutrition || available.weight || available.training;
  return module ? available[module] === true : false;
}
type ReadCard = Pick<
  HomeCard,
  "id" | "type" | "visible" | "selection" | "context"
>;
export function homeReadNeeds(
  cards: readonly ReadCard[],
  available: HomeAvailability,
  conditionCards: readonly ReadCard[] = cards,
) {
  const shown = (...types: WidgetType[]) =>
    cards.some((card) => types.includes(card.type) && card.visible);
  const weeks = shown("weeks"),
    coverage = shown("coverage");
  const condition = (name: DataCondition) =>
    conditionCards.some(
      (card) => card.visible && card.context?.condition === name,
    );
  const nutritionDay =
    shown("nutrition", "remaining", "meals", "quick-food") ||
    condition("intake-gap");
  const nutritionHistory = weeks || coverage || shown("consistency");
  const weight =
    weeks || coverage || shown("weight") || condition("weight-missing");
  return {
    nutritionSettings:
      available.nutrition && (nutritionDay || shown("consistency")),
    nutritionDay: available.nutrition && nutritionDay,
    nutritionHistory: available.nutrition && nutritionHistory,
    weightSettings: available.weight && weight,
    weightHistory: available.weight && weight,
    training:
      available.training &&
      (shown("training", "next-workout", "strength", "adherence") ||
        weeks ||
        coverage ||
        condition("workout-recent")),
    activityHistory:
      available.training && (shown("activity") || weeks || coverage),
    sleep: available.training && (shown("sleep") || condition("sleep-check")),
    body: available.weight && shown("measurements"),
    foods: available.nutrition && shown("quick-food"),
    places:
      !!available.places && shown("current-place", "mobility", "place-time"),
    digital:
      !!available.digital &&
      shown("screen-time", "activity-breakdown", "current-session", "top-apps"),
    journal: !!available.journal && shown("journal-history"),
    milestones: (available.weight || available.training) && shown("milestones"),
    insight:
      !!available.analytics &&
      (shown("insight") || condition("insight-available")),
    sync: !!available.digital && condition("desktop-sync-overdue"),
    placesCoverage: !!available.places && coverage,
    digitalCoverage: !!available.digital && coverage,
    journalCoverage: !!available.journal && coverage,
    savedMetricIds: available.analytics
      ? [
          ...new Set(
            cards
              .filter(
                (card) =>
                  card.visible &&
                  card.type === "saved-metric" &&
                  card.selection,
              )
              .map((card) => card.selection!),
          ),
        ].sort()
      : [],
  };
}

/** Map data dependencies to actual read operations. Conditional probes are never widget errors by themselves. */
export function homeReadSourceKeys(
  needs: ReturnType<typeof homeReadNeeds>,
): string[] {
  return [
    ...(needs.nutritionDay
      ? ["nutrition"]
      : needs.nutritionSettings
        ? ["nutritionSettings"]
        : []),
    ...(needs.nutritionHistory ? ["weeks"] : []),
    ...(needs.weightSettings || needs.weightHistory ? ["weight"] : []),
    ...(needs.training ? ["training"] : []),
    ...(needs.activityHistory ? ["activity"] : []),
    ...(
      [
        "sleep",
        "body",
        "foods",
        "places",
        "digital",
        "journal",
        "milestones",
        "insight",
        "sync",
        "placesCoverage",
        "digitalCoverage",
        "journalCoverage",
      ] as const
    ).filter((key) => needs[key]),
    ...(needs.savedMetricIds.length ? ["savedMetrics"] : []),
  ];
}
