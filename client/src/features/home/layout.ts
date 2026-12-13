const cards = [
  { id: "nutrition", label: "Nutrition", width: "full" },
  { id: "weight", label: "Weight", width: "half" },
  { id: "activity", label: "Movement", width: "half" },
  { id: "training", label: "Training", width: "full" },
  { id: "gym", label: "Gym Occupancy", width: "full" },
  { id: "headcount", label: "Gym Observation", width: "full" },
  { id: "goals", label: "Goals", width: "full" },
  { id: "weeks", label: "Weekly history", width: "full" },
] as const;

export type HomeCard = {
  id: (typeof cards)[number]["id"];
  label: string;
  width: "full" | "half";
  visible: boolean;
  context?: HomeVisibility;
  pinWhenActive?: boolean;
  studioId?: number;
};

export type HomeVisibility = { zoneId?: string; start?: string; end?: string };
export type HomeContext = { currentZoneId: string | null; zones: { id: string; name: string }[] };

const validTime = (value: unknown): value is string =>
  typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

export function homeContextMatches(rule: HomeVisibility | undefined, currentZoneId: string | null, localTime: string): boolean {
  if (!rule) return true;
  if (rule.zoneId && rule.zoneId !== currentZoneId) return false;
  if (rule.start || rule.end) {
    if (!validTime(rule.start) || !validTime(rule.end) || !validTime(localTime)) return false;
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
  const zoneId = typeof rule.zoneId === "string" && rule.zoneId.length <= 100 && rule.zoneId ? rule.zoneId : undefined;
  const time = validTime(rule.start) && validTime(rule.end) ? { start: rule.start, end: rule.end } : {};
  return zoneId || "start" in time ? { ...(zoneId ? { zoneId } : {}), ...time } : undefined;
}

export function homeCardMatches(card: HomeCard, currentZoneId: string | null, localTime: string): boolean {
  if (card.id === "headcount" && (!card.studioId || !card.context?.zoneId)) return false;
  return homeContextMatches(card.context, currentZoneId, localTime);
}

const byId = new Map<string, (typeof cards)[number]>(
  cards.map((card) => [card.id, card]),
);
export const defaultHomeLayout: HomeCard[] = cards.map((card) => ({
  ...card,
  visible: card.id !== "headcount",
  ...(card.id === "headcount" ? { pinWhenActive: true } : {}),
}));

export function restoreHomeLayout(value: unknown): HomeCard[] {
  if (!Array.isArray(value)) return defaultHomeLayout;
  const layout: HomeCard[] = [];
  const seen = new Set<HomeCard["id"]>();
  for (const item of value) {
    if (!item || typeof item.id !== "string") continue;
    const card = byId.get(item.id);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    layout.push({
      ...card,
      width:
        item.width === "half" || item.width === "full"
          ? item.width
          : card.width,
      visible: item.visible !== false,
      ...(restoreContext(item.context) ? { context: restoreContext(item.context) } : {}),
      ...(item.pinWhenActive === true || (card.id === "headcount" && item.pinWhenActive !== false) ? { pinWhenActive: true } : item.pinWhenActive === false ? { pinWhenActive: false } : {}),
      ...(card.id === "headcount" && Number.isSafeInteger(item.studioId) && item.studioId > 0 ? { studioId: item.studioId } : {}),
    });
  }
  return [...layout, ...defaultHomeLayout.filter((card) => !seen.has(card.id))];
}

export function homeReadNeeds(
  cards: readonly Pick<HomeCard, "id" | "visible">[],
  available: { nutrition: boolean; weight: boolean; training: boolean },
) {
  const shown = (id: HomeCard["id"]) =>
    cards.some((card) => card.id === id && card.visible);
  const weeks = shown("weeks");
  return {
    nutritionSettings: available.nutrition && (shown("nutrition") || weeks),
    nutritionDay: available.nutrition && shown("nutrition"),
    nutritionHistory: available.nutrition && weeks,
    weightSettings: available.weight && (shown("weight") || weeks),
    weightHistory: available.weight && (shown("weight") || weeks),
    training: available.training && (shown("training") || weeks),
    activityHistory: available.training && (shown("activity") || weeks),
  };
}
