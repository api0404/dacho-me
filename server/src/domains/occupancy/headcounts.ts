import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { requireAnyModule } from "../identity/authorization.js";
import { readCurrentPlace } from "../places/analytics.js";
import { occupancyDisplay, studios } from "./storage.js";

const input = z.object({
  requestId: z.uuid(),
  studioId: z.number().int().positive(),
  zoneId: z.string().min(1).max(100),
  people: z.number().int().min(1).max(10000),
});
const columns = `request_id AS "requestId", studio_id::float8 AS "studioId",
  zone_id AS "zoneId", people, observed_at AS "observedAt",
  visit_started_at AS "visitStartedAt", reported_percentage AS "reportedPercentage",
  reported_sampled_at AS "reportedSampledAt", display_capacity AS "displayCapacity"`;
type Headcount = {
  requestId: string;
  studioId: number;
  zoneId: string;
  people: number;
  observedAt: Date;
  visitStartedAt: Date;
  reportedPercentage: number | null;
  reportedSampledAt: Date | null;
  displayCapacity: number;
};

export function registerHeadcountRoutes(app: FastifyInstance) {
  const training = { onRequest: requireAnyModule("boostcamp") };
  app.get(
    "/training/occupancy/headcount-studios",
    training,
    async (request, reply) => {
      await requireAnyModule("places")(request);
      const admin = request.current?.user.role === "admin";
      return reply.header("Cache-Control", "private, no-store").send({
        studios: (await studios())
          .filter((studio) => studio.enabled && (admin || studio.shared))
          .map(({ id, name }) => ({ id, name })),
      });
    },
  );

  app.get(
    "/training/occupancy/headcounts",
    training,
    async (request, reply) => {
      const parsed = z
        .object({
          studioId: z.coerce.number().int().positive().optional(),
          limit: z.coerce.number().int().min(1).max(1000).default(100),
          offset: z.coerce.number().int().min(0).max(1000000).default(0),
        })
        .safeParse(request.query);
      if (!parsed.success)
        throw new HttpError(400, "Invalid observation query.");
      const { studioId, limit, offset } = parsed.data;
      const { rows } = await postgresConnection().query<Headcount>(
        `SELECT ${columns} FROM occupancy.headcounts
       WHERE user_id=$1 AND ($2::bigint IS NULL OR studio_id=$2)
       ORDER BY observed_at DESC, request_id LIMIT $3 OFFSET $4`,
        [request.principal!.id, studioId ?? null, limit + 1, offset],
      );
      return reply.header("Cache-Control", "private, no-store").send({
        items: rows.slice(0, limit),
        nextOffset: rows.length > limit ? offset + limit : null,
      });
    },
  );

  app.post(
    "/training/occupancy/headcounts",
    training,
    async (request, reply) => {
      await requireAnyModule("places")(request);
      const parsed = input.safeParse(request.body);
      if (!parsed.success)
        throw new HttpError(
          400,
          "Enter a valid studio, zone and number of people.",
        );
      const { studioId, zoneId, people, requestId } = parsed.data;
      const owner = request.principal!.id;
      const now = new Date();
      const db = postgresConnection();
      const previous = async () =>
        (
          await db.query<Headcount>(
            `SELECT ${columns} FROM occupancy.headcounts WHERE user_id=$1 AND request_id=$2`,
            [owner, requestId],
          )
        ).rows[0];
      const verifyReplay = (row: Headcount) => {
        if (
          row.studioId !== studioId ||
          row.zoneId !== zoneId ||
          row.people !== people
        )
          throw new HttpError(409, "Observation request ID already used.");
        return row;
      };
      const existing = await previous();
      if (existing)
        return reply
          .header("Cache-Control", "private, no-store")
          .send(verifyReplay(existing));

      const admin = request.current?.user.role === "admin";
      const [available, places, display] = await Promise.all([
        studios(),
        readCurrentPlace(owner, now.getTime()),
        occupancyDisplay(owner),
      ]);
      if (
        !available.some(
          (studio) =>
            studio.id === studioId &&
            studio.enabled &&
            (admin || studio.shared),
        )
      )
        throw new HttpError(404, "Gym is unavailable.");
      if (
        !places.current?.open ||
        places.current.zoneId !== zoneId ||
        !places.zones.some((zone) => zone.id === zoneId)
      )
        throw new HttpError(
          409,
          "Places does not currently detect you in this zone.",
        );

      const {
        rows: [reported],
      } = await db.query<{ percentage: number; sampled_at: Date }>(
        `SELECT percentage, sampled_at FROM occupancy.observations
       WHERE studio_id=$1 AND sampled_at <= $2 ORDER BY sampled_at DESC LIMIT 1`,
        [studioId, now],
      );
      const {
        rows: [saved],
      } = await db.query<Headcount>(
        `INSERT INTO occupancy.headcounts
       (user_id, request_id, studio_id, zone_id, visit_started_at, observed_at, people,
        reported_percentage, reported_sampled_at, display_capacity)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (user_id, request_id) DO NOTHING RETURNING ${columns}`,
        [
          owner,
          requestId,
          studioId,
          zoneId,
          new Date(places.current.start),
          now,
          people,
          reported?.percentage ?? null,
          reported?.sampled_at ?? null,
          display.capacity,
        ],
      );
      const row = saved ?? (await previous());
      if (!row) throw new HttpError(409, "Could not confirm the observation.");
      return reply
        .code(saved ? 201 : 200)
        .header("Cache-Control", "private, no-store")
        .send(verifyReplay(row));
    },
  );
}
