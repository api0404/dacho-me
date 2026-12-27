import { pairingPath as widgetPairingPath } from "../domains/widgets/devices.js";
import { registerSchoolRoutes } from "../integrations/school/routes.js";
import { registerWidgetRoutes } from "../domains/widgets/routes.js";
import { registerTimelineRoutes } from "../domains/timeline/routes.js";
import { registerAnalyticsRoutes } from "../domains/analytics/routes.js";
import { registerJournalRoutes } from "../domains/journal/routes.js";
import {
  registerDigitalActivity,
  registerDigitalIntake,
  digitalIntakePath,
  digitalStatusPath,
  digitalPairingStartPath,
} from "../domains/digital-activity/routes.js";
import { registerNotionRoutes } from "../domains/notion/routes.js";
import {
  registerPlacesRoutes,
  registerOwnTracks,
} from "../domains/places/routes.js";
import { intakePath } from "../domains/places/model.js";
import { registerFitnessMediaRoutes } from "../domains/fitness-media/routes.js";
import { recordsChanged } from "../shared/record-events.js";
import type { FastifyInstance } from "fastify";
import {
  handleAuthRequest,
  requestHeaders,
  sessionFor,
} from "../domains/identity/auth.js";
import {
  selfDeletePath,
  withAccountWrite,
} from "../domains/identity/account-deletion.js";
import { sessionPrincipal } from "../domains/identity/authorization.js";
import { registerShortcutDownload } from "../domains/activity/shortcut-download.js";
import {
  activitySyncPath,
  sleepSignalPath,
  registerActivityRoutes,
} from "../domains/activity/routes.js";
import { registerBoostcampRoutes } from "../domains/boostcamp/routes.js";
import { registerIdentityRoutes } from "../domains/identity/routes.js";
import { registerLibraryRoutes } from "../domains/library/routes.js";
import { registerMediaRoutes } from "../domains/media/routes.js";
import { registerNutritionRoutes } from "../domains/nutrition/routes.js";
import { registerWeightRoutes } from "../domains/weight/routes.js";
import { registerGoalRoutes } from "../domains/goals/routes.js";
import { registerOccupancyRoutes } from "../domains/occupancy/routes.js";
import { registerPhysicalActivityRoutes } from "../domains/physical-activity/routes.js";
import { registerTrainingRoutes } from "../domains/training/routes.js";
import { HttpError } from "../shared/errors.js";
import {
  appHostname,
  appOrigin,
  browserOrigins,
  hostConstraint,
  publicOrigin,
} from "../shared/origins.js";
const retiredPaths = ["/landmark-api", "/landmark-api/*"];

export async function registerMainHost(app: FastifyInstance) {
  app.addHook("onRoute", (route) => {
    route.constraints = {
      ...route.constraints,
      host: hostConstraint(...browserOrigins),
    };
    if (route.url === selfDeletePath) return;
    const handler = route.handler;
    route.handler = function (request, reply) {
      if (
        !request.principal ||
        request.method === "GET" ||
        request.method === "HEAD"
      )
        return handler.call(this, request, reply);
      return withAccountWrite(request.principal.id, () =>
        handler.call(this, request, reply),
      );
    };
  });
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (retiredPaths.includes(request.routeOptions.url ?? "")) {
      return reply.code(410).send({ error: "Atlas has been retired." });
    }
    if (request.url.startsWith("/auth/")) return;
    if (
      request.method === "POST" &&
      [
        activitySyncPath,
        sleepSignalPath,
        intakePath,
        digitalIntakePath,
        digitalStatusPath,
        digitalPairingStartPath,
        widgetPairingPath,
      ].includes(request.routeOptions.url ?? "")
    )
      return;
    if (
      !["GET", "HEAD"].includes(request.method) &&
      !(
        request.headers["x-api-key"] &&
        !request.headers.origin &&
        !request.headers.cookie
      ) &&
      !browserOrigins.includes(request.headers.origin || "")
    )
      throw new HttpError(403, "Invalid request origin.");
    request.current = await sessionFor(request);
    request.principal = sessionPrincipal(request.current);
  });
  app.addHook("onResponse", async (request, reply) => {
    if (
      reply.statusCode < 400 &&
      request.principal &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      /^\/(?:api\/)?(?:goals|weight|training|nutrition|activity|journal)(?:\/|$)/.test(
        request.url,
      )
    )
      recordsChanged(request.principal.id);
  });
  app.route({
    method: ["GET", "POST"],
    url: "/auth/*",
    bodyLimit: 64 * 1024,
    handler: async (request, reply) => {
      const headers = requestHeaders(request);
      headers.delete("content-length");
      const result = await handleAuthRequest(
        new Request(
          new URL(
            request.url,
            request.hostname === appHostname ? appOrigin : publicOrigin,
          ),
          {
            method: request.method,
            headers,
            ...(request.method !== "GET" && request.body !== undefined
              ? { body: JSON.stringify(request.body) }
              : {}),
          },
        ),
      );
      result.headers.forEach((value, key) => {
        if (key !== "set-cookie") reply.header(key, value);
      });
      const cookies = result.headers.getSetCookie();
      if (cookies.length) reply.header("set-cookie", cookies);
      return reply.code(result.status).send(result.body);
    },
  });
  for (const url of retiredPaths)
    app.all(url, async (_request, reply) => reply.code(410).send());
  await app.register(registerIdentityRoutes);
  await app.register(registerBoostcampRoutes);
  await app.register(registerLibraryRoutes);
  await app.register(registerFitnessMediaRoutes);
  await app.register(registerOwnTracks);
  await app.register(registerPlacesRoutes);
  await app.register(registerNutritionRoutes);
  await app.register(registerWidgetRoutes);
  await app.register(registerNotionRoutes);
  await app.register(registerWeightRoutes);
  await app.register(registerTrainingRoutes);
  await app.register(registerPhysicalActivityRoutes);
  await app.register(registerOccupancyRoutes);
  await app.register(registerGoalRoutes);
  await app.register(registerActivityRoutes);
  await app.register(registerDigitalIntake);
  await app.register(registerDigitalActivity);
  await app.register(registerJournalRoutes);
  await app.register(registerAnalyticsRoutes);
  await app.register(registerTimelineRoutes);
  await app.register(registerShortcutDownload);
  await app.register(registerMediaRoutes);
  await app.register(registerSchoolRoutes);
}
