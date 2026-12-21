import { createHash } from "node:crypto";
import { z } from "zod";
const externalId = z
  .union([z.string().min(1).max(200), z.number().int().safe()])
  .transform(String);
const date = z
  .string()
  .max(80)
  .refine(
    (v) =>
      /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(v) && Number.isFinite(Date.parse(v)),
  );
const nonnegative = z.number().finite().nonnegative();
const name = z.string().max(240);
export const summarySchema = z.object({
  id: externalId,
  date,
  duration: z.number().int().min(1).max(86400).nullish(),
  ticketId: externalId.nullish(),
  resortId: externalId.nullish(),
  resort: z
    .object({ name: name.optional(), timeZoneId: name.optional() })
    .default({}),
  liftCount: nonnegative.int().optional(),
  verticalMeters: nonnegative.optional(),
  slopeDistance: nonnegative.optional(),
});
const point = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  time: z.string().max(32).optional(),
  lift: name.optional(),
  sectionId: externalId.optional(),
  liftId: externalId.optional(),
  liftRideId: externalId.optional(),
});
export const graphSchema = z.object({
  skiingDayId: externalId,
  minX: z.number().finite().optional(),
  maxX: z.number().finite().optional(),
  stepX: z.number().finite().optional(),
  minY: z.number().finite().optional(),
  maxY: z.number().finite().optional(),
  stepY: z.number().finite().optional(),
  skiingDay: z
    .object({
      id: externalId.optional(),
      itemId: externalId.optional(),
      userItemId: externalId.optional(),
      date: date.optional(),
      resortId: externalId.optional(),
      resortName: name.optional(),
      resortTimeZoneId: name.optional(),
      ticketId: externalId.optional(),
      verticalMeters: nonnegative.optional(),
      liftRides: nonnegative.int().optional(),
      liftDistance: nonnegative.optional(),
      slopeDistance: nonnegative.optional(),
      disqualified: z.boolean().optional(),
    })
    .default({}),
  graphData: z.array(point).max(10000),
});
const ticket = z.object({
  id: externalId,
  resortId: externalId.nullish(),
  validFrom: date.optional(),
  validUntil: date.optional(),
  createdDate: date.optional(),
});
export const snapshotSchema = z
  .object({
    accountId: externalId,
    tickets: z.array(ticket).max(2000).default([]),
    seasons: z
      .array(
        z.object({
          season: z.number().int().min(2009).max(2100),
          days: z.array(summarySchema).max(1000),
          graphs: z
            .array(z.object({ detail: graphSchema }))
            .max(1000)
            .default([]),
        }),
      )
      .max(100),
  })
  .superRefine((v, ctx) => {
    const allIds = new Set<string>(),
      seasons = new Set<number>();
    for (const s of v.seasons) {
      if (seasons.has(s.season))
        ctx.addIssue({ code: "custom", message: "Duplicate season." });
      seasons.add(s.season);
      const ids = new Set<string>(),
        graphs = new Set<string>();
      for (const d of s.days) {
        if (allIds.has(d.id))
          ctx.addIssue({ code: "custom", message: "Duplicate day ID." });
        ids.add(d.id);
        allIds.add(d.id);
      }
      for (const { detail: g } of s.graphs) {
        if (
          !ids.has(g.skiingDayId) ||
          graphs.has(g.skiingDayId) ||
          (g.skiingDay.id !== undefined && g.skiingDay.id !== g.skiingDayId)
        )
          ctx.addIssue({
            code: "custom",
            message: "Graph does not match a unique day.",
          });
        graphs.add(g.skiingDayId);
      }
    }
  });
export type SkiSnapshot = z.infer<typeof snapshotSchema>;
export type SkiSummary = z.infer<typeof summarySchema>;
export type SkiGraph = z.infer<typeof graphSchema>;

// The provider uses day-at-midnight timestamps; do not treat them as activity starts.
export function skiLocalDate(summary: SkiSummary, graph?: SkiGraph) {
  return (graph?.skiingDay.date ?? summary.date).slice(0, 10);
}
export function graphProfile(graph: SkiGraph) {
  const { minY, maxY } = graph;
  if (minY === undefined || maxY === undefined || maxY <= minY) return null;
  let previous = -Infinity;
  let timed = 0;
  const points = [];
  for (const p of graph.graphData) {
    if (p.x < previous || p.x < 0 || p.x > 8640 || p.y < 0 || p.y > 1000)
      return null;
    previous = p.x;
    const seconds = p.x * 10;
    if (p.time && /^\d{2}:\d{2}$/.test(p.time)) {
      const [h, m] = p.time.split(":").map(Number);
      if (Math.abs(h * 3600 + m * 60 - seconds) > 60) return null;
      timed++;
    }
    points.push({
      seconds,
      altitude: maxY - (p.y / 1000) * (maxY - minY),
      lift: p.lift,
    });
  }
  return timed > 0 ? points : null;
}

export function graphKey(g: SkiGraph | undefined) {
  if (!g || !g.graphData.length) return null;
  // No provider pass/record ID in the fingerprint. Identical profile evidence only.
  return createHash("sha256")
    .update(
      JSON.stringify([
        g.minY,
        g.maxY,
        g.graphData.map((p) => [p.x, p.y, p.time ?? null, p.lift ?? null]),
      ]),
    )
    .digest("base64url");
}
export function snapshotStats(snapshot: SkiSnapshot) {
  const groups = new Map<string, number>(),
    exact = new Set<string>();
  let records = 0,
    graphs = 0,
    duplicateProfiles = 0;
  for (const s of snapshot.seasons) {
    const byId = new Map(s.graphs.map((x) => [x.detail.skiingDayId, x.detail]));
    for (const d of s.days) {
      records++;
      const g = byId.get(d.id),
        key = JSON.stringify([skiLocalDate(d, g), d.resortId ?? null]);
      groups.set(key, (groups.get(key) ?? 0) + 1);
      const hash = graphKey(g);
      if (g) graphs++;
      if (hash && d.resortId) {
        const full = key + ":" + hash;
        if (exact.has(full)) duplicateProfiles++;
        exact.add(full);
      }
    }
  }
  return {
    records,
    graphs,
    duplicateProfiles,
    possibleDuplicateGroups: [...groups.values()].filter((n) => n > 1).length,
  };
}
