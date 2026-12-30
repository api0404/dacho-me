export type ForecastScore = {
  hours: number;
  mae: number;
  rmse: number;
  bias: number;
};
export type ForecastAccuracy = {
  leadMinutes: number;
  model: ForecastScore | null;
  pairedModel: ForecastScore | null;
  provider: ForecastScore | null;
};

export type OccupancyHistory = {
  firstDate: string | null;
  today: string;
  score: ForecastScore | null;
  archivedForecasts?: {
    issuedAt: number;
    targetStart: number;
    modelVersion: string;
    percentage: number;
    error: number | null;
  }[];
  archivedScores?: { modelVersion: string; score: ForecastScore | null }[];
  slots: {
    start: number;
    recorded: number | null;
    samples: number;
    model: number | null;
    provider: number | null;
    error: number | null;
  }[];
};

export type OccupancyDisplay = { unit: "people" | "percent"; capacity: number };

export const legacyOccupancyDisplay: OccupancyDisplay = {
  unit: "percent",
  capacity: 25,
};

export function occupancyLabel(
  value: number | null,
  display: OccupancyDisplay,
  kind: "live" | "aggregate" | "axis" = "aggregate",
) {
  if (value === null) return "—";
  if (display.unit === "percent") {
    return (
      (kind === "live" ? Math.round(value) : Number(value.toFixed(1))) + "%"
    );
  }
  const estimate = (value * display.capacity) / 100;
  if (kind === "axis") return Number(estimate.toFixed(1)).toString();
  if (value === 5) {
    const max = Math.floor(display.capacity * 0.05);
    return max ? `0–${max} people` : "0 people";
  }
  if (kind === "live" && value >= 100) return `${display.capacity}+ people`;
  const count =
    kind === "live" ? Math.round(estimate) : Number(estimate.toFixed(1));
  return `${count} ${count === 1 ? "person" : "people"}`;
}

export type PeopleEstimate = {
  estimatedPeople: number | null;
  observations: number;
  peopleScale?: number;
};
/** 5% also stands for an almost empty room, as in the server's model. */
const reportedPeople = (percentage: number, capacity: number) =>
  percentage === 5 ? capacity * 0.02 : (percentage * capacity) / 100;
/**
 * The person's own headcounts teach how many people a provider percentage
 * stands for. Undefined until there is at least one headcount.
 */
export function countedOccupancy(
  estimate: PeopleEstimate | null | undefined,
  capacity: number,
) {
  const scale = estimate?.peopleScale;
  if (!estimate?.observations || !scale || capacity <= 0) return undefined;
  const people = (percentage: number) =>
    reportedPeople(percentage, capacity) * scale;
  return {
    people,
    now: (percentage: number) => estimate.estimatedPeople ?? people(percentage),
    /** Percentage of the most people this gym usually holds. */
    fill: (count: number) =>
      Math.max(0, Math.min(100, (count / (capacity * scale)) * 100)),
  };
}
export function peopleCount(value: number) {
  const count = Math.round(value);
  return count ? "~" + count : "0–1";
}
export const peopleLabel = (value: number) =>
  peopleCount(value) + (Math.round(value) === 1 ? " person" : " people");
