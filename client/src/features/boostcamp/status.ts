export interface ReviewItem {
  code: string;
  workout?: string;
  date?: string;
  exercise?: string;
  number?: number;
  page?: string;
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
