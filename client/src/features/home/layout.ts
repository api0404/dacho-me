const cards = [
  { id: "nutrition", label: "Nutrition", width: "full" },
  { id: "weight", label: "Weight", width: "half" },
  { id: "activity", label: "Movement", width: "half" },
  { id: "training", label: "Training", width: "full" },
  { id: "gym", label: "Gym Occupancy", width: "full" },
  { id: "goals", label: "Goals", width: "full" },
  { id: "weeks", label: "Weekly history", width: "full" },
  { id: "actions", label: "Quick actions", width: "full" },
] as const;

export type HomeCard = {
  id: typeof cards[number]["id"];
  label: string;
  width: "full" | "half";
  visible: boolean;
};

const byId = new Map<string, typeof cards[number]>(cards.map(card => [card.id, card]));
export const defaultHomeLayout: HomeCard[] = cards.map(card => ({ ...card, visible: true }));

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
      width: item.width === "half" || item.width === "full" ? item.width : card.width,
      visible: item.visible !== false,
    });
  }
  return [...layout, ...defaultHomeLayout.filter(card => !seen.has(card.id))];
}

export function homeReadNeeds(cards: readonly Pick<HomeCard, "id" | "visible">[], available: { nutrition: boolean; weight: boolean; training: boolean }) {
  const shown = (id: HomeCard["id"]) => cards.some(card => card.id === id && card.visible);
  const weeks = shown("weeks"), actions = shown("actions");
  return {
    nutritionSettings: available.nutrition && (shown("nutrition") || weeks || actions),
    nutritionDay: available.nutrition && shown("nutrition"),
    nutritionHistory: available.nutrition && weeks,
    weightSettings: available.weight && (shown("weight") || weeks || actions),
    weightHistory: available.weight && (shown("weight") || weeks),
    training: available.training && (shown("training") || weeks || actions),
    activityHistory: available.training && (shown("activity") || weeks),
    activitySource: available.training && actions,
  };
}
