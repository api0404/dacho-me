import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { accountTimezone } from "../../shared/account-calendar.js";
import { postgresConnection } from "../../shared/postgres.js";
import type { Scope } from "./oauth.js";
import { readHints, security, type RunTool } from "./tool-contract.js";

type Source = {
  source: string;
  scope: Scope;
  unit: string;
  // Produces one row per stored record with a nullable local `day`.
  // $1 is the account ID and $2 is the account timezone.
  records: string;
  details?: Record<string, string>;
};

// Only fixed SQL belongs here. Expose local days and counts, never timestamps,
// coordinates, names, notes or device identity.
const sources: Source[] = [
  {
    source: "nutrition_entries",
    scope: "nutrition:read",
    unit: "logged foods",
    records:
      "SELECT day,food_id FROM nutrition.entries WHERE user_id=$1 AND $2::text IS NOT NULL",
    details: { distinctFoods: "count(DISTINCT food_id)" },
  },
  {
    source: "weight_entries",
    scope: "body:read",
    unit: "weight readings",
    records:
      "SELECT day FROM body.weight_entries WHERE user_id=$1 AND $2::text IS NOT NULL",
  },
  {
    source: "body_measurements",
    scope: "body:read",
    unit: "measurement sessions",
    records:
      "SELECT day FROM body.measurement_sessions WHERE user_id=$1 AND $2::text IS NOT NULL",
  },
  {
    source: "training_sessions",
    scope: "training:read",
    unit: "workouts",
    records: `SELECT coalesce(w.day,(coalesce(w.started_at,w.completed_at) AT TIME ZONE $2)::date) AS day,
        (SELECT count(*) FROM training.sets s WHERE s.user_id=w.user_id AND s.session_id=w.id) AS sets
      FROM training.sessions w WHERE w.user_id=$1`,
    details: { sets: "coalesce(sum(sets),0)" },
  },
  {
    source: "sport_sessions",
    scope: "physical-activity:read",
    unit: "manual or imported sport sessions, excluding strength workouts",
    records:
      "SELECT day FROM physical_activity.sessions WHERE user_id=$1 AND $2::text IS NOT NULL",
  },
  {
    source: "movement",
    scope: "activity:read",
    unit: "hourly step observations",
    records:
      "SELECT day FROM activity.hourly_observations WHERE user_id=$1 AND $2::text IS NOT NULL",
  },
  {
    source: "sleep",
    scope: "activity:read",
    unit: "confirmed nights by wake-up day",
    records:
      "SELECT day,quality FROM activity.sleep_nights WHERE user_id=$1 AND $2::text IS NOT NULL",
    details: { rated: "count(quality)" },
  },
  {
    source: "places",
    scope: "places:summary",
    unit: "location samples",
    records:
      "SELECT (stamp AT TIME ZONE $2)::date AS day FROM places.events WHERE user_id=$1 AND kind='location'",
  },
  {
    source: "digital_activity",
    scope: "digital:summary",
    unit: "raw device intervals",
    records:
      "SELECT (start_at AT TIME ZONE $2)::date AS day FROM digital_activity.intervals WHERE user_id=$1",
  },
  {
    source: "gym_occupancy",
    scope: "occupancy:read",
    unit: "readings across accessible studios",
    records: `SELECT (o.sampled_at AT TIME ZONE $2)::date AS day,o.studio_id
      FROM occupancy.observations o JOIN occupancy.studios s ON s.id=o.studio_id
      WHERE s.enabled AND (s.shared OR EXISTS (
        SELECT 1 FROM identity."user" u WHERE u.id=$1 AND u.role='admin'))`,
    details: { studios: "count(DISTINCT studio_id)" },
  },
  {
    source: "goals",
    scope: "goals:read",
    unit: "goals by creation day",
    records:
      "SELECT created_day AS day FROM goals.goals WHERE user_id=$1 AND $2::text IS NOT NULL",
  },
  {
    source: "journal",
    scope: "journal:read",
    unit: "journal entries",
    records:
      "SELECT effective_day AS day FROM journal.entries WHERE user_id=$1 AND $2::text IS NOT NULL",
  },
  {
    source: "files",
    scope: "files:read",
    unit: "available files by upload day",
    records: `SELECT (created_at AT TIME ZONE $2)::date AS day,size FROM library.files
      WHERE user_id=$1 AND status='ready' AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP)`,
    details: { bytes: "coalesce(sum(size),0)" },
  },
];

export async function dataInventory(
  user: string,
  has: (scope: Scope) => boolean,
) {
  const timezone = await accountTimezone(user);
  const db = postgresConnection();
  const items = [];
  // Reads share the caller's transaction-bound client, so run them in order.
  for (const { source, unit, scope, records, details = {} } of sources) {
    if (!has(scope)) continue;
    const extra = Object.entries(details)
      .map(([name, sql]) => `,(${sql})::float8 AS "${name}"`)
      .join("");
    const {
      rows: [{ count, days, firstDay, lastDay, ...values }],
    } = await db.query<{
      count: number;
      days: number;
      firstDay: string | null;
      lastDay: string | null;
      [detail: string]: number | string | null;
    }>(
      `SELECT count(*)::float8 AS count,count(DISTINCT day)::float8 AS days,
        min(day)::text AS "firstDay",max(day)::text AS "lastDay"${extra}
        FROM (${records}) records`,
      [user, timezone],
    );
    items.push({
      source,
      unit,
      count,
      days,
      firstDay,
      lastDay,
      ...(Object.keys(details).length && {
        details: values as Record<string, number>,
      }),
    });
  }
  return { timezone, items };
}

export function registerInventoryTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const scopes = [...new Set(sources.map(({ scope }) => scope))].filter(has);
  // A files-only connection keeps its narrow file catalog.
  if (!scopes.some((scope) => scope !== "files:read")) return;
  server.registerTool(
    "get_data_inventory",
    {
      description:
        "Count all stored records per granted source over the full history, with distinct recorded days and the first and last local day. Use this first to learn how much data exists before choosing date ranges. Units differ by source. Sources without a grant are omitted; a zero count means no stored records.",
      inputSchema: {},
      outputSchema: {
        timezone: z.string(),
        items: z.array(
          z.object({
            source: z.string(),
            unit: z.string(),
            count: z.number().int(),
            days: z.number().int(),
            firstDay: z.iso.date().nullable(),
            lastDay: z.iso.date().nullable(),
            details: z.record(z.string(), z.number()).optional(),
          }),
        ),
      },
      annotations: readHints,
      _meta: security(...scopes),
    },
    () => run(scopes, () => dataInventory(user, has)),
  );
}
