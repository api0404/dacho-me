export const liftStatLabels = {
  estimated: "Estimated 1RM",
  improvement: "vs prior rep PR",
  bodyweight: "Load / bodyweight",
} as const;

export type LiftStat = keyof typeof liftStatLabels;
export type LiftStats = Partial<Record<LiftStat, string>>;
export type LiftCardDetails = {
  title: string;
  lift: string | null;
  pr: string | null;
  day: string | null;
  stats?: LiftStats;
};

export function liftStatEntries(stats?: LiftStats) {
  return (Object.keys(liftStatLabels) as LiftStat[]).flatMap((key) => {
    const value = stats?.[key];
    return value ? [{ key, label: liftStatLabels[key], value }] : [];
  });
}

export function liftCardTitle(title: string) {
  const match = /^(.*?)\s*\((Barbell|Dumbbell)\)$/i.exec(title.trim());
  if (!match) return title;
  const [, name, equipment] = match;
  const repeated = new RegExp(`\\b${equipment}\\b`, "i").test(name);
  const knownBarbell =
    equipment.toLowerCase() === "barbell" &&
    /^(?:(?:high|low)[ -]bar )?back squat$/i.test(name);
  return repeated || knownBarbell ? name.trimEnd() : title;
}

export function liftPerformance(lift: string) {
  return lift.split("×").map((group) =>
    group.split(/([+-]?\d[\d,]*(?:\.\d+)?)/).flatMap((part) => {
      const text = part.trim();
      if (!text) return [];
      return [{ text, role: /^[+-]?\d/.test(text) ? "number" : "unit" }];
    }),
  );
}
