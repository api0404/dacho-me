import {
  accountOrAddress,
  clientAddress,
} from "../../shared/client-address.js";
import { appHostname } from "../../shared/origins.js";
import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { shiftDay } from "../activity/model.js";
import { requireAnyModule } from "../identity/authorization.js";
import { modulesFor } from "../identity/modules.js";
import { trainingAnalytics } from "../training/service.js";
import {
  geometry,
  measurements,
  readPlaces,
  readCurrentPlace,
  suggestions,
  zoneLifetimeDurations,
} from "./analytics.js";
import {
  categoryInput,
  dateRange,
  day,
  deviceInput,
  intakePath,
  latitude,
  longitude,
  parse,
  payload,
  settingsInput,
  sourceInput,
  zoneInput,
} from "./model.js";
import {
  addCategory,
  removeCategory,
  renameCategory,
  authenticateDevice,
  categoriesFor,
  ownCategoriesFor,
  changeSync,
  createDevice,
  deleteHistory,
  deleteZone,
  devicesFor,
  exportHistory,
  ingest,
  revokeDevice,
  rotateDevice,
  saveSettings,
  saveZone,
  settingsFor,
  updateDeviceSource,
  waypointsFor,
  zonesFor,
} from "./store.js";

import { placeSearchInput, searchPlaces } from "./geocoding.js";
import { readTile, TileBusy, tileInput } from "./tiles.js";

const filters = z.object({
  from: day.optional(),
  to: day.optional(),
  device: z.uuid().optional(),
  zone: z.uuid().optional(),
  category: z.string().max(40).optional(),
});
const rawQuery = filters.extend({
  cursor: z
    .string()
    .regex(/^\d{1,15}:\d{1,15}$/)
    .optional(),
});
const params = z.object({ id: z.uuid() });
const mode = z.object({ detailed: z.enum(["true", "false"]).optional() });
const sync = z.strictObject({
  enabled: z.boolean(),
  queue: z.boolean().default(false),
  remove: z.boolean().default(false),
});
const erase = z.discriminatedUnion("all", [
  z.strictObject({ all: z.literal(true) }),
  z.strictObject({ all: z.literal(false), from: day, to: day }),
]);
const map = filters.extend({
  bounds: z
    .object({
      north: latitude,
      south: latitude,
      west: longitude,
      east: longitude,
    })
    .refine((bounds) => bounds.north >= bounds.south)
    .optional(),
});

const extractId = (request: FastifyRequest) => parse(params, request.params).id;
const userFor = (request: FastifyRequest) => request.principal!.id;
function loopbackProxy(request: FastifyRequest) {
  return (
    ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
      request.raw.socket.remoteAddress ?? "",
    ) && typeof request.headers["x-real-ip"] === "string"
  );
}

export async function registerOwnTracks(app: FastifyInstance) {
  await app.register(rateLimit, {
    global: false,
    keyGenerator: clientAddress,
  });
  const units = new Map<string, { until: number; count: number }>();
  app.post(
    intakePath,
    {
      bodyLimit: 64 * 1024,
      config: { rateLimit: { max: 1800, timeWindow: "1 minute" } },
      // Parse errors may include fragments of location payloads. Keep errors generic on this endpoint.
      errorHandler(error, _request, reply) {
        const status =
          error instanceof HttpError ? error.status : (error.statusCode ?? 500);
        void reply.code(status).send({
          error:
            status === 400
              ? "Invalid OwnTracks payload."
              : status === 429
                ? "Too many reports. Try again shortly."
                : "Could not accept report.",
        });
      },
      onRequest: async (request, reply) => {
        if (request.hostname !== appHostname) return reply.code(404).send();
        // The existing application TLS vhost may omit X-Forwarded-Proto on generic API requests.
        // Its cleartext vhost redirects without proxying, and Fastify listens on loopback only.
        const forwarded = request.headers["x-forwarded-proto"];
        if (
          forwarded !== "https" &&
          !(forwarded === undefined && loopbackProxy(request))
        )
          return reply.code(403).send();
      },
    },
    async (request, reply) => {
      const device = await authenticateDevice(request.headers.authorization);
      if (!device)
        return reply
          .header("WWW-Authenticate", 'Basic realm="dacho.me OwnTracks"')
          .code(401)
          .send([]);
      const body = parse(payload, request.body);
      const now = Date.now();
      const previous = units.get(device.id);
      const bucket =
        previous && previous.until > now
          ? previous
          : { until: now + 60_000, count: 0 };
      for (const [id, limit] of units) if (limit.until <= now) units.delete(id);
      if (!previous && units.size >= 4096)
        return reply.header("Retry-After", "60").code(429).send([]);
      bucket.count += (Array.isArray(body) ? body : [body]).reduce(
        (sum, item) =>
          sum +
          (item._type === "waypoints" ? Math.max(1, item.waypoints.length) : 1),
        0,
      );
      units.set(device.id, bucket);
      if (bucket.count > 4096)
        return reply
          .header("Retry-After", String(Math.ceil((bucket.until - now) / 1000)))
          .code(429)
          .send([]);
      return ingest(device, body, now);
    },
  );
}

export async function registerPlacesRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (request, reply) => {
    if (request.hostname !== appHostname) return reply.code(404).send();
    await requireAnyModule("places")(request);
    reply.header("Referrer-Policy", "no-referrer");
  });
  await app.register(rateLimit, {
    global: false,
    keyGenerator: accountOrAddress,
  });
  app.post(
    "/places/map-tiles",
    {
      bodyLimit: 1024,
      config: { rateLimit: { max: 1200, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const user = userFor(request);
      if (!(await settingsFor(user)).streetMap)
        throw new HttpError(
          403,
          "Enable the OpenStreetMap layer in Places settings.",
        );
      const referrer = request.headers.referer;
      if (!referrer || !/^https:\/\/app\.dacho\.me\/places\/?$/.test(referrer))
        throw new HttpError(403, "Open the map from Places.");
      try {
        const tile = await readTile(
          user,
          parse(tileInput, request.body),
          referrer,
        );
        // The authenticated response stays no-store; the account-scoped in-memory
        // client cache honors only this explicit remaining provider freshness.
        return reply
          .header(
            "X-Places-Tile-TTL",
            String(Math.max(0, Math.floor((tile.expires - Date.now()) / 1000))),
          )
          .type("image/png")
          .send(tile.image);
      } catch (error) {
        if (error instanceof TileBusy)
          reply.header("Retry-After", String(error.retryAfter));
        throw error;
      }
    },
  );
  app.post(
    "/places/geocode",
    {
      bodyLimit: 1024,
      config: { rateLimit: { max: 22, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const { query } = parse(placeSearchInput, request.body);
      const controller = new AbortController();
      const disconnect = () => controller.abort();
      reply.raw.once("close", disconnect);
      try {
        return {
          items: await searchPlaces(userFor(request), query, controller.signal),
        };
      } finally {
        reply.raw.removeListener("close", disconnect);
      }
    },
  );
  app.get("/places/config", async (request) => {
    const user = userFor(request);
    const settings = await settingsFor(user);
    return {
      settings,
      today: dateRange(settings.timezone).today,
      zones: await zonesFor(user),
      categories: await categoriesFor(user),
      ownCategories: await ownCategoriesFor(user),
      devices: await devicesFor(user),
      trainingAvailable: (await modulesFor(user)).boostcamp,
    };
  });
  app.get("/places/home-context", async (request, reply) => {
    const user = userFor(request);
    const { current, zones } = await readCurrentPlace(user);
    return reply.header("Cache-Control", "private, no-store").send({
      currentZoneId: current?.zoneId ?? null,
      zones,
    });
  });
  app.get("/places/overview", async (request) => {
    const user = userFor(request);
    const input = parse(filters.pick({ device: true }), request.query);
    const today = await readPlaces(user, input);
    const week = await readPlaces(user, {
      ...input,
      from: shiftDay(today.today, -6),
      to: today.today,
    });
    return {
      today,
      weekly: {
        sampleCount: week.sampleCount,
        totals: week.totals,
        reconstructedDuration: week.reconstructedDuration,
        byCategory: week.byCategory,
        mobility: week.mobility,
      },
      recentVisits: week.visits.slice(-12).reverse(),
      map: await geometry(user, {
        ...input,
        from: shiftDay(today.today, -2),
        to: today.today,
      }),
    };
  });
  app.get("/places/history", async (request) => {
    const user = userFor(request),
      input = parse(filters, request.query);
    const data = await readPlaces(user, input);
    return { ...data, visits: undefined, trips: undefined };
  });
  app.get("/places/timeline", async (request) => {
    const user = userFor(request),
      input = parse(
        filters.extend({
          offset: z.coerce.number().int().min(0).max(150000).default(0),
        }),
        request.query,
      );
    const history = await readPlaces(user, input);
    const items = [
      ...history.visits.map((item) => ({ ...item, type: "visit" as const })),
      ...history.trips.map((item) => ({ ...item, type: "trip" as const })),
      ...history.spans.filter(
        (item) =>
          item.type === "unknown" ||
          item.type === "unclassified" ||
          item.type === "uncertain" ||
          item.standalone,
      ),
    ].sort((a, b) => b.start - a.start);
    const page = items.slice(input.offset, input.offset + 60);
    return {
      items: page,
      next:
        input.offset + page.length < items.length
          ? input.offset + page.length
          : null,
    };
  });
  app.post("/places/map", (request) => {
    const { bounds, ...input } = parse(map, request.body);
    return geometry(userFor(request), input, bounds);
  });
  app.get("/places/measurements", async (request) => {
    const { cursor, ...input } = parse(rawQuery, request.query);
    const [stamp, id] = cursor?.split(":").map(Number) ?? [];
    const result = await measurements(
      userFor(request),
      input,
      cursor ? { stamp, id } : undefined,
    );
    return {
      items: result.items,
      next: result.next ? `${result.next.stamp}:${result.next.id}` : null,
    };
  });
  app.get("/places/training", async (request) => {
    const user = userFor(request);
    if (!(await modulesFor(user)).boostcamp)
      throw new HttpError(403, "Activity access is required.");
    const input = parse(filters, request.query),
      data = await readPlaces(user, input);
    const training = await trainingAnalytics(user);
    if (!training.sessions.length) return { available: false, matches: [] };
    const zones = new Map(
      (await zonesFor(user))
        .filter((zone) => zone.category === "Training")
        .map((zone) => [zone.id, zone.name]),
    );
    const gym = data.visits.filter((visit) => zones.has(visit.zoneId));
    const matches = training.sessions.flatMap((session) => {
      const start = Date.parse(session.startedAt ?? ""),
        end = Date.parse(session.completedAt ?? "");
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        end < start ||
        start < data.start ||
        start >= data.end
      )
        return [];
      const candidates = gym.filter(
        (visit) => start >= visit.start && end <= visit.end,
      );
      if (candidates.length !== 1) return [];
      const visit = candidates[0];
      return [
        {
          id: session.id,
          name: session.split || session.title || "Workout",
          zone: zones.get(visit.zoneId),
          start,
          workout:
            session.durationSeconds === null
              ? end - start
              : session.durationSeconds * 1000,
          visit: visit.end - visit.start,
          method: visit.method,
        },
      ];
    });
    return { available: true, matches: matches.slice(0, 60) };
  });
  app.get("/places/zones/durations", async (request, reply) =>
    reply
      .header("Cache-Control", "private, no-store")
      .send({ durations: await zoneLifetimeDurations(userFor(request)) }),
  );
  app.get("/places/zones/suggestions", async (request) => ({
    items: await suggestions(userFor(request)),
  }));
  app.post("/places/zones", async (request, reply) =>
    reply
      .code(201)
      .send(await saveZone(userFor(request), parse(zoneInput, request.body))),
  );
  app.put("/places/zones/:id", (request) =>
    saveZone(
      userFor(request),
      parse(zoneInput, request.body),
      extractId(request),
    ),
  );
  app.delete("/places/zones/:id", async (request, reply) => {
    await deleteZone(userFor(request), extractId(request));
    return reply.code(204).send();
  });
  app.post("/places/categories", async (request) => ({
    categories: await addCategory(
      userFor(request),
      parse(categoryInput, request.body).name,
    ),
  }));
  app.put<{ Params: { name: string } }>(
    "/places/categories/:name",
    async (request) => ({
      categories: await renameCategory(
        userFor(request),
        request.params.name,
        parse(categoryInput, request.body).name,
      ),
    }),
  );
  app.delete<{ Params: { name: string } }>(
    "/places/categories/:name",
    async (request) => ({
      categories: await removeCategory(userFor(request), request.params.name),
    }),
  );
  app.get("/places/devices", async (request) => ({
    devices: await devicesFor(userFor(request)),
  }));
  app.post("/places/devices", async (request, reply) =>
    reply
      .code(201)
      .send(
        await createDevice(
          userFor(request),
          parse(deviceInput, request.body),
          parse(mode, request.query).detailed === "true",
        ),
      ),
  );
  app.post("/places/devices/:id/rotate", (request) =>
    rotateDevice(
      userFor(request),
      extractId(request),
      parse(mode, request.query).detailed === "true",
    ),
  );
  app.delete("/places/devices/:id", async (request, reply) => {
    await revokeDevice(userFor(request), extractId(request));
    return reply.code(204).send();
  });
  app.put("/places/devices/:id/source", (request) =>
    updateDeviceSource(
      userFor(request),
      extractId(request),
      parse(sourceInput, request.body),
    ),
  );
  app.put("/places/devices/:id/sync", (request) => {
    const input = parse(sync, request.body);
    return changeSync(
      userFor(request),
      extractId(request),
      input.enabled,
      input.queue,
      input.remove,
    );
  });
  app.get("/places/zones/owntracks", async (request, reply) =>
    reply
      .header("Content-Disposition", 'attachment; filename="dacho-places.otrw"')
      .send(await waypointsFor(userFor(request))),
  );
  app.put("/places/settings", (request) =>
    saveSettings(userFor(request), parse(settingsInput, request.body)),
  );
  app.get("/places/export", (request, reply) => {
    const { format } = parse(
      z.object({ format: z.enum(["json", "csv"]).default("json") }),
      request.query,
    );
    return reply
      .type(
        format === "csv"
          ? "text/csv; charset=utf-8"
          : "application/json; charset=utf-8",
      )
      .header(
        "Content-Disposition",
        `attachment; filename="dacho-places.${format}"`,
      )
      .send(Readable.from(exportHistory(userFor(request), format === "csv")));
  });
  app.delete("/places/history", async (request) => {
    const user = userFor(request),
      input = parse(erase, request.body);
    if (input.all) return { deleted: await deleteHistory(user, 0) };
    const { start, end } = dateRange(
      (await settingsFor(user)).timezone,
      input.from,
      input.to,
      36600,
    );
    return { deleted: await deleteHistory(user, start, end) };
  });
}
