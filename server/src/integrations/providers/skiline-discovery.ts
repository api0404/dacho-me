import { z } from "zod";

const seasonNumber = z.number().int().min(2009).max(2100);
const progressSchema = z.object({
  since: z.iso.datetime(),
  completed: z.array(seasonNumber),
  attempted: z.record(z.string(), z.number().finite()),
  lastCompletedAt: z.iso.datetime().optional(),
});
export type Progress = z.infer<typeof progressSchema>;
export const newProgress = (now = new Date()): Progress => ({
  since: now.toISOString(),
  completed: [],
  attempted: {},
});
export function skilineSeasons(now = new Date()) {
  // The widget exposes data by starting year. The researched season
  // range begins in 2009, and the next winter season starts in October.
  const current = now.getUTCFullYear() - (now.getUTCMonth() < 9 ? 1 : 0);
  return Array.from(
    { length: Math.max(0, current - 2009 + 1) },
    (_, i) => current - i,
  );
}
export function progress(value: unknown): Progress {
  const result = progressSchema.safeParse(value);
  return result.success ? result.data : newProgress();
}
export function nextSeason(value: unknown, now = new Date()) {
  const state = progress(value),
    seasons = skilineSeasons(now);
  const remaining = seasons.filter((s) => !state.completed.includes(s));
  // Give undiscovered seasons priority over retries. Within each class
  // prefer the most recent season; a broken profile cannot block history.
  remaining.sort(
    (a, b) => (state.attempted[a] ?? 0) - (state.attempted[b] ?? 0) || b - a,
  );
  return {
    state,
    season: remaining[0] ?? seasons[0],
    history: remaining.length > 0,
  };
}
