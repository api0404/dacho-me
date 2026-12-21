export interface ReviewItem {
  code: string;
  workout?: string;
  date?: string;
  exercise?: string;
  number?: number;
  page?: string;
}

export interface ProgramAudit {
  checkedAt: string;
  state: "discovery_only";
  sources: {
    source: string;
    status: string;
    fields: {
      path: string;
      types: string[];
      counts?: number[];
      states?: string[];
    }[];
  }[];
}

interface ReviewDetails {
  review?: ReviewItem[];
  reviewCount?: number;
}

export interface BoostcampStatus {
  boostcampConnected: boolean;
  running: boolean;
  lastAttempt: string | null;
  lastSuccess: string | null;
  latestWorkoutFinishedAt: string | null;
  intervalMinutes: number;
  nextRun: string | null;
  error: string | null;
  result:
    | (ReviewDetails & {
        workouts: number;
        create: number;
        update: number;
        unchanged: number;
        attention: boolean;
        programAudit?: ProgramAudit;
        programSync?: {
          state: "imported" | "unavailable";
          version?: string;
          title?: string;
          changed?: boolean;
          reason?: string;
        };
      })
    | null;
  recentWorkouts: {
    id: string;
    title: string;
    startedAt: string;
    sets: number;
  }[];
  syncHistory: (ReviewDetails & {
    finishedAt: string;
    trigger: "manual" | "scheduled" | null;
    outcome: "success" | "review" | "failed";
  })[];
}
