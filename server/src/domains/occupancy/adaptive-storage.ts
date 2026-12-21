import { postgresConnection } from "../../shared/postgres.js";
import {
  adaptiveOccupancy,
  type Label,
  type Sample,
} from "./adaptive-model.js";

type HeadcountRow = {
  at: number;
  visitStartedAt: number;
  people: number;
  capacity: number;
  reportedPercentage: number;
  reportedSampledAt: number;
  samples: Sample[];
};

export async function readAdaptiveOccupancy(
  userId: string,
  studioId: number,
  capacity: number,
  now: number,
) {
  const db = postgresConnection();
  // Bound the replay to the most recent 200 observations on the same display
  // scale; no global or cross-user training data. The stored provider snapshot
  // fixes the cutoff even when a subsequent poll arrives during the request.
  const [history, live] = await Promise.all([
    db.query<HeadcountRow>(
      `
      SELECT (EXTRACT(EPOCH FROM h.observed_at)*1000)::float8 AS "at",
        (EXTRACT(EPOCH FROM h.visit_started_at)*1000)::float8 AS "visitStartedAt",
        h.people, h.display_capacity AS capacity,
        h.reported_percentage AS "reportedPercentage",
        (EXTRACT(EPOCH FROM h.reported_sampled_at)*1000)::float8 AS "reportedSampledAt",
        COALESCE(s.samples, '[]'::jsonb) AS samples
      FROM (
        SELECT * FROM occupancy.headcounts
        WHERE user_id=$1 AND studio_id=$2 AND display_capacity=$3
          AND observed_at < $4 AND reported_percentage IS NOT NULL
          AND reported_sampled_at IS NOT NULL
          AND reported_sampled_at <= observed_at
          AND reported_sampled_at >= observed_at - interval '10 minutes'
        ORDER BY observed_at DESC, request_id DESC LIMIT 200
      ) h
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
          'sampledAt', (EXTRACT(EPOCH FROM o.sampled_at)*1000)::float8,
          'percentage', o.percentage) ORDER BY o.sampled_at) AS samples
        FROM occupancy.observations o
        WHERE o.studio_id=h.studio_id
          AND o.poll_slot BETWEEN h.observed_at - interval '5 hours 5 minutes' AND h.reported_sampled_at
          AND o.sampled_at BETWEEN h.observed_at - interval '5 hours' AND h.reported_sampled_at
      ) s ON true
    `,
      [userId, studioId, capacity, new Date(now)],
    ),
    db.query<Sample>(
      `
      SELECT (EXTRACT(EPOCH FROM sampled_at)*1000)::float8 AS "sampledAt", percentage
      FROM occupancy.observations
      WHERE studio_id=$1 AND poll_slot BETWEEN $2 AND $3
        AND sampled_at BETWEEN $4 AND $3 ORDER BY sampled_at
    `,
      [
        studioId,
        new Date(now - 305 * 60_000),
        new Date(now),
        new Date(now - 300 * 60_000),
      ],
    ),
  ]);
  const labels: Label[] = history.rows.map((row) => ({
    at: row.at,
    capacity: row.capacity,
    people: row.people,
    visitStartedAt: row.visitStartedAt,
    samples: [
      ...row.samples.filter((s) => s.sampledAt < row.reportedSampledAt),
      { sampledAt: row.reportedSampledAt, percentage: row.reportedPercentage },
    ],
  }));
  return adaptiveOccupancy({ at: now, capacity, samples: live.rows }, labels);
}
