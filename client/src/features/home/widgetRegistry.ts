// Home composes module contributions; persisted IDs are stable and never reused.
const contribution = <T extends string>(
  type: T,
  label: string,
  module: Module,
  width: "half" | "full",
  icon: string,
  href: string,
  options: { enabled?: boolean; repeatable?: boolean; selection?: string } = {},
) => ({ type, label, module, width, icon, href, ...options });
export type Module =
  | "nutrition"
  | "weight"
  | "training"
  | "places"
  | "digital"
  | "journal"
  | "analytics"
  | "goals"
  | "workspace";
export const moduleLabels: Record<Module, string> = {
  nutrition: "Nutrition",
  weight: "Body",
  training: "Activity",
  places: "Places",
  digital: "Digital Activity",
  journal: "Journal",
  analytics: "Analytics",
  goals: "Goals",
  workspace: "Workspace",
};
const nutrition = [
  contribution(
    "nutrition",
    "Nutrition",
    "nutrition",
    "full",
    "nutrition",
    "/nutrition",
    { enabled: true },
  ),
  contribution(
    "remaining",
    "Remaining intake",
    "nutrition",
    "half",
    "goals",
    "/nutrition",
  ),
  contribution(
    "meals",
    "Meal history",
    "nutrition",
    "half",
    "mealHistory",
    "/nutrition",
  ),
  contribution(
    "consistency",
    "Nutrition consistency",
    "nutrition",
    "half",
    "consistency",
    "/nutrition",
  ),
  contribution(
    "quick-food",
    "Quick add food",
    "nutrition",
    "half",
    "foodCapture",
    "/nutrition",
  ),
] as const;
const body = [
  contribution("weight", "Weight", "weight", "half", "weight", "/weight", {
    enabled: true,
  }),
  contribution(
    "weight-velocity",
    "Weight velocity",
    "weight",
    "half",
    "trend",
    "/weight",
  ),
  contribution(
    "measurements",
    "Measurements",
    "weight",
    "half",
    "measurement",
    "/weight#body",
    { repeatable: true, selection: "Measurement" },
  ),
] as const;
const training = [
  contribution(
    "activity",
    "Movement",
    "training",
    "half",
    "activity",
    "/training#movement",
    { enabled: true },
  ),
  contribution(
    "sleep",
    "Sleep",
    "training",
    "full",
    "sleep",
    "/more?settings=sleep",
    { enabled: true },
  ),
  contribution(
    "training",
    "Training",
    "training",
    "full",
    "training",
    "/training",
    { enabled: true },
  ),
  contribution(
    "gym",
    "Gym Occupancy",
    "training",
    "full",
    "gymOccupancy",
    "/training",
    { enabled: true },
  ),
  contribution(
    "headcount",
    "Gym Observation",
    "training",
    "full",
    "gymObservation",
    "/training",
  ),
  contribution(
    "next-workout",
    "Next workout",
    "training",
    "half",
    "timeline",
    "/training",
  ),
  contribution(
    "strength",
    "Strength progress",
    "training",
    "half",
    "trend",
    "/training",
    { repeatable: true, selection: "Exercise" },
  ),
  contribution(
    "adherence",
    "Plan adherence",
    "training",
    "half",
    "adherence",
    "/training#sessions",
  ),
] as const;
const places = [
  contribution(
    "current-place",
    "Current place",
    "places",
    "half",
    "places",
    "/places",
  ),
  contribution(
    "mobility",
    "Daily mobility",
    "places",
    "half",
    "travel",
    "/places#history",
  ),
  contribution(
    "place-time",
    "Time distribution",
    "places",
    "half",
    "distribution",
    "/places#history",
  ),
] as const;
const digital = [
  contribution(
    "screen-time",
    "Screen time",
    "digital",
    "half",
    "digitalActivity",
    "/more?view=digital-activity",
  ),
  contribution(
    "activity-breakdown",
    "Activity breakdown",
    "digital",
    "half",
    "distribution",
    "/more?view=digital-activity",
  ),
  contribution(
    "current-session",
    "Last digital session",
    "digital",
    "half",
    "session",
    "/more?view=digital-activity",
  ),
  contribution(
    "top-apps",
    "Top applications",
    "digital",
    "half",
    "ranking",
    "/more?view=digital-activity",
  ),
] as const;
const journal = [
  contribution(
    "journal-quick",
    "Quick journal",
    "journal",
    "half",
    "edit",
    "/more?view=journal",
  ),
  contribution(
    "journal-prompts",
    "Daily check-in",
    "journal",
    "half",
    "adherence",
    "/more?view=journal",
    { enabled: true },
  ),
  contribution(
    "journal-history",
    "Journal history",
    "journal",
    "half",
    "journalHistory",
    "/more?view=journal",
  ),
] as const;
const analytics = [
  contribution(
    "insight",
    "Insight",
    "analytics",
    "half",
    "analytics",
    "/more?view=analytics#discover",
  ),
  contribution(
    "saved-metric",
    "Saved metric",
    "analytics",
    "half",
    "trend",
    "/more?view=analytics#saved",
    { repeatable: true, selection: "Saved query" },
  ),
  contribution(
    "coverage",
    "Data coverage",
    "analytics",
    "half",
    "coverage",
    "/more?view=analytics",
  ),
] as const;
const goals = [
  contribution("goals", "Goals", "goals", "full", "goals", "/goals", {
    enabled: true,
  }),
  contribution(
    "milestones",
    "Upcoming milestones",
    "goals",
    "half",
    "calendar",
    "/goals",
  ),
] as const;
const workspace = [
  contribution(
    "timeline",
    "Timeline",
    "workspace",
    "half",
    "timeline",
    "/more?view=timeline",
  ),
  contribution(
    "weeks",
    "Weekly history",
    "workspace",
    "full",
    "calendar",
    "/home",
    { enabled: true },
  ),
] as const;
export const widgetRegistry = [
  ...nutrition,
  ...body,
  ...training,
  ...places,
  ...digital,
  ...journal,
  ...analytics,
  ...goals,
  ...workspace,
] as const;
export type WidgetType = (typeof widgetRegistry)[number]["type"];
export type WidgetDefinition = (typeof widgetRegistry)[number];
const definitions = new Map<string, WidgetDefinition>(
  widgetRegistry.map((item) => [item.type, item]),
);
export const widgetDefinition = (type: string) => definitions.get(type);
export const legacyOrder: WidgetType[] = [
  "nutrition",
  "weight",
  "activity",
  "training",
  "gym",
  "headcount",
  "goals",
  "weeks",
];
export const standardWidgets = new Set<WidgetType>(legacyOrder);
