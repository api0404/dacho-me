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
