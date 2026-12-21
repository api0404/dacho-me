import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { activityCalendar, shiftDay } from "../activity/model.js";
import { readActivityVisits } from "../places/analytics.js";
import { settingsFor, zonesFor } from "../places/store.js";
import type { Visit } from "../places/visits.js";
import { modulesFor } from "../identity/modules.js";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { recordsChanged } from "../../shared/record-events.js";
import { normalizeSport } from "./model.js";
const minute = 60_000;
const lookbackDays = 14;
export const ruleInput = z
  .strictObject({
    zoneId: z.uuid(),
    sport: z.string().trim().min(1).max(80).transform(normalizeSport),
    minimumMinutes: z.number().int().min(5).max(720).default(30),
    maximumMinutes: z.number().int().min(5).max(1440).default(480),
    enabled: z.boolean().default(true),
  })
  .refine(
    (value) => value.maximumMinutes >= value.minimumMinutes,
    "Maximum must be at least minimum.",
  );
export const decisionInput = z.strictObject({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  decision: z.enum(["confirmed", "dismissed"]),
});
type RuleInput = z.infer<typeof ruleInput>;
type Rule = RuleInput & { activeFrom: Date };
type Decision = { zoneId: string; startedAt: Date; completedAt: Date };
type Existing = {
  sport: string;
  day: string;
  startedAt: Date | null;
  completedAt: Date | null;
};
type Zone = { id: string; name: string; enabled: boolean };
const intersects = (a: number, b: number, c: number, d: number) =>
  a < d && c < b;
async function authorized(user: string) {
  const grants = await modulesFor(user);
  if (!grants.places || !grants.boostcamp)
    throw new HttpError(403, "Places and Activity access are required.");
}
async function rulesFor(user: string): Promise<Rule[]> {
  return (
    await postgresConnection().query<Rule>(
      `SELECT zone_id AS "zoneId",sport,minimum_minutes AS "minimumMinutes",maximum_minutes AS "maximumMinutes",enabled,active_from AS "activeFrom" FROM physical_activity.place_rules WHERE user_id=$1 ORDER BY zone_id`,
      [user],
    )
  ).rows;
}
export async function placeRuleConfig(user: string) {
  await authorized(user);
  return {
    rules: await rulesFor(user),
    zones: (await zonesFor(user)).map(({ id, name, enabled }) => ({
      id,
      name,
      enabled,
    })),
  };
}
export async function savePlaceRule(user: string, input: RuleInput) {
  await authorized(user);
  if (!(await zonesFor(user)).some((zone) => zone.id === input.zoneId))
    throw new HttpError(404, "Zone not found.");
  await postgresConnection().query(
    `INSERT INTO physical_activity.place_rules(user_id,zone_id,sport,minimum_minutes,maximum_minutes,enabled)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_id,zone_id) DO UPDATE SET sport=excluded.sport,minimum_minutes=excluded.minimum_minutes,maximum_minutes=excluded.maximum_minutes,enabled=excluded.enabled,
    active_from=CASE WHEN physical_activity.place_rules.sport<>excluded.sport OR NOT physical_activity.place_rules.enabled THEN now() ELSE physical_activity.place_rules.active_from END`,
    [
      user,
      input.zoneId,
      input.sport,
      input.minimumMinutes,
      input.maximumMinutes,
      input.enabled,
    ],
  );
  recordsChanged(user);
  return { saved: true };
}
export async function deletePlaceRule(user: string, zoneId: string) {
  await authorized(user);
  await postgresConnection().query(
    "DELETE FROM physical_activity.place_rules WHERE user_id=$1 AND zone_id=$2",
    [user, zoneId],
  );
  recordsChanged(user);
  return { deleted: true };
}
export function activityCandidates(
  rules: Rule[],
  zones: Zone[],
  visits: Visit[],
  current: Visit | null,
  existing: Existing[],
  decisions: Decision[],
  timezone: string,
  now: number,
) {
  const calendar = activityCalendar(timezone);
  const ruleMap = new Map(
    rules.filter((rule) => rule.enabled).map((rule) => [rule.zoneId, rule]),
  );
  const zoneMap = new Map(
    zones.filter((zone) => zone.enabled).map((zone) => [zone.id, zone]),
  );
  return visits
    .flatMap((visit) => {
      const rule = ruleMap.get(visit.zoneId),
        zone = zoneMap.get(visit.zoneId);
      if (
        !rule ||
        !zone ||
        visit.open ||
        (current?.zoneId === visit.zoneId &&
          current.start <= visit.end &&
          current.end >= visit.start)
      )
        return [];
      // Wait for a closed visit, and never manufacture a duration from an open geofence.
      const durationSeconds = Math.round((visit.end - visit.start) / 1000);
      if (
        visit.start < rule.activeFrom.getTime() ||
        visit.end > now - 5 * minute ||
        durationSeconds < rule.minimumMinutes * 60 ||
        durationSeconds > rule.maximumMinutes * 60
      )
        return [];
      const day = calendar.dayAt(visit.start);
      if (
        decisions.some(
          (d) =>
            d.zoneId === visit.zoneId &&
            intersects(
              visit.start,
              visit.end,
              d.startedAt.getTime(),
              d.completedAt.getTime(),
            ),
        )
      )
        return [];
      if (
        existing.some(
          (s) =>
            s.sport.toLowerCase() === rule.sport.toLowerCase() &&
            (s.startedAt && s.completedAt
              ? intersects(
                  visit.start,
                  visit.end,
                  s.startedAt.getTime(),
                  s.completedAt.getTime(),
                )
              : s.day === day),
        )
      )
        return [];
      const key = createHash("sha256")
        .update(
          JSON.stringify([visit.zoneId, visit.start, visit.end, rule.sport]),
        )
        .digest("hex");
      return [
        {
          key,
          zoneId: visit.zoneId,
          sport: rule.sport,
          location: zone.name,
          day,
          timezone,
          startedAt: new Date(visit.start).toISOString(),
          completedAt: new Date(visit.end).toISOString(),
          durationSeconds,
          method: visit.method,
          reconstructedSeconds: Math.round(
            visit.reconstructed.reduce(
              (total, gap) => total + gap.end - gap.start,
              0,
            ) / 1000,
          ),
        },
      ];
    })
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
export async function placeSuggestions(user: string, now = Date.now()) {
  await authorized(user);
  const rules = (await rulesFor(user)).filter((rule) => rule.enabled);
  if (!rules.length) return { items: [] };
  const { timezone } = await settingsFor(user);
  const today = activityCalendar(timezone).dayAt(now),
    from = shiftDay(today, -lookbackDays);
  const db = postgresConnection();
  const [zones, evidence, sessions, decisions] = await Promise.all([
    zonesFor(user),
    readActivityVisits(user, from, today, now),
    db.query<Existing>(
      `SELECT sport,day::text,started_at AS "startedAt",completed_at AS "completedAt" FROM physical_activity.sessions WHERE user_id=$1 AND day >= $2::date
      UNION ALL SELECT 'Strength training',day::text,started_at,completed_at FROM training.sessions WHERE user_id=$1 AND day >= $2::date`,
      [user, from],
    ),
    db.query<Decision>(
      `SELECT zone_id AS "zoneId",started_at AS "startedAt",completed_at AS "completedAt" FROM physical_activity.place_decisions WHERE user_id=$1 AND completed_at >= $2`,
      [user, new Date(now - (lookbackDays + 2) * 86400000)],
    ),
  ]);
  return {
    items: activityCandidates(
      rules,
      zones,
      evidence.visits,
      evidence.current,
      sessions.rows,
      decisions.rows,
      evidence.timezone,
      now,
    ).slice(0, 30),
  };
}
export async function decidePlaceSuggestion(
  user: string,
  input: z.infer<typeof decisionInput>,
) {
  await authorized(user);
  const result = await inTransaction(postgresPool(), async (db) => {
    // Serialize confirmations per account. Re-evaluate the current evidence and rule on the server.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      "physical-activity-places:" + user,
    ]);
    const candidate = (await placeSuggestions(user)).items.find(
      (item) => item.key === input.key,
    );
    if (!candidate)
      throw new HttpError(
        409,
        "This suggestion changed or was already handled. Refresh suggestions.",
      );
    const id = input.decision === "confirmed" ? randomUUID() : null;
    if (id)
      await db.query(
        `INSERT INTO physical_activity.sessions(user_id,id,sport,day,timezone,started_at,completed_at,duration_seconds,duration_kind,location,origin)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'elapsed',$9,'manual')`,
        [
          user,
          id,
          candidate.sport,
          candidate.day,
          candidate.timezone,
          candidate.startedAt,
          candidate.completedAt,
          candidate.durationSeconds,
          candidate.location,
        ],
      );
    await db.query(
      `INSERT INTO physical_activity.place_decisions(user_id,zone_id,started_at,completed_at,sport,decision,session_id) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [
        user,
        candidate.zoneId,
        candidate.startedAt,
        candidate.completedAt,
        candidate.sport,
        input.decision,
        id,
      ],
    );
    return { id, decision: input.decision };
  });
  recordsChanged(user);
  return result;
}
