import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { requireBrowser } from "../identity/authorization.js";
import {
  authorizePairedWidget,
  approveDeviceGrant,
  createPairing,
  deviceInput,
  deviceWidgets,
  grantInput,
  listDevices,
  pairingPath,
  redeemPairing,
  removeDeviceGrant,
  revokeDevice,
} from "./devices.js";
import {
  bundledWidget,
  developmentScript,
  validateWidgetSource,
  widgetName,
} from "./studio.js";

const input = <T>(schema: z.ZodType<T>, raw: unknown): T => {
  const result = schema.safeParse(raw);
  if (!result.success) throw new HttpError(400, "Invalid widget device input.");
  return result.data;
};
export async function registerWidgetDeviceRoutes(app: FastifyInstance) {
  const browser = { onRequest: requireBrowser, bodyLimit: 160_000 };
  const rate = { rateLimit: { max: 30, timeWindow: "1 minute" } };
  const pairRate = { rateLimit: { max: 10, timeWindow: "1 minute" } };
  app.get("/widgets/devices", browser, async (request) => ({
    devices: await listDevices(request.principal!.id),
  }));
  app.post(
    "/widgets/devices/pair",
    { ...browser, config: pairRate },
    (request) =>
      createPairing(request.principal!.id, input(deviceInput, request.body)),
  );
  app.put<{ Params: { id: string } }>(
    "/widgets/devices/:id/grants",
    browser,
    (request) => {
      const { grant } = input(
        z.strictObject({ grant: grantInput, confirm: z.literal(true) }),
        request.body,
      );
      return approveDeviceGrant(
        request.principal!.id,
        input(z.uuid(), request.params.id),
        grant,
      );
    },
  );
  app.delete<{ Params: { id: string; widget: string } }>(
    "/widgets/devices/:id/grants/:widget",
    browser,
    async (request, reply) => {
      await removeDeviceGrant(
        request.principal!.id,
        input(z.uuid(), request.params.id),
        input(widgetName, request.params.widget),
      );
      return reply.code(204).send();
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/widgets/devices/:id",
    browser,
    async (request, reply) => {
      await revokeDevice(
        request.principal!.id,
        input(z.uuid(), request.params.id),
      );
      return reply.code(204).send();
    },
  );
  app.post(pairingPath, { config: pairRate, bodyLimit: 1024 }, (request) => {
    if (request.headers.cookie || request.headers.origin)
      throw new HttpError(403, "Pair directly from Scriptable.");
    const { code } = input(
      z.strictObject({ code: z.string().regex(/^[a-f0-9]{20}$/) }),
      request.body,
    );
    return redeemPairing(code);
  });
  app.get("/widgets/v2/device", { config: rate }, (request) =>
    deviceWidgets(request.headers.authorization),
  );
  app.get<{ Params: { widget: string } }>(
    "/widgets/v2/script/:widget",
    { config: rate },
    async (request) => {
      const widget = input(widgetName, request.params.widget);
      const grant = await authorizePairedWidget(
        request.headers.authorization,
        widget,
      );
      if (grant.development) return developmentScript(grant.user, widget);
      // Stable always uses bundled code and the bundled stylesheet, never mutable account code.
      const source = await bundledWidget(widget);
      return {
        channel: "stable",
        source,
        digest: validateWidgetSource(source).digest,
        versionId: null,
      };
    },
  );
  app.get("/widgets/download/loader.js", browser, async (_request, reply) => {
    const source = await readFile(
      new URL("../../../templates/widgets/Loader.js", import.meta.url),
      "utf8",
    );
    return reply
      .type("text/javascript; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="dacho Widgets.js"')
      .send(source);
  });
}
