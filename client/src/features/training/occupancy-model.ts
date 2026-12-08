export type ForecastScore = { hours: number; mae: number; rmse: number; bias: number };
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
  slots: {
    start: number;
    recorded: number | null;
    samples: number;
    model: number | null;
    provider: number | null;
    error: number | null;
  }[];
};
