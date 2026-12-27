import {
  accountOrAddress,
  clientAddress,
} from "../../shared/client-address.js";
import { appHostname } from "../../shared/origins.js";
import { windowsReleaseUrl } from "./releases.js";
import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { requireAnyModule } from "../identity/authorization.js";
import {
  batchSchema,
  deviceInput,
  settingsInput,
  rulesSchema,
  parse,
  range,
} from "./model.js";
import {
  createDevice,
  devices,
  settings,
  ingest,
  rotate,
  revoke,
  saveSettings,
  erase,
  exportDigital,
  deviceStatus,
  setBrowserPolicy,
  rules,
  saveRules,
  startPairing,
  pairingDetails,
  approvePairing,
} from "./store.js";
import { overview } from "./analytics.js";
export const digitalIntakePath = "/digital-activity/ingest";
export const digitalPairingStartPath = "/digital-activity/pairing/start";
const pairingCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const digitalStatusPath = "/digital-activity/device-status";
export async function registerDigitalIntake(app: FastifyInstance) {
  await app.register(rateLimit, {
    global: false,
    keyGenerator: clientAddress,
  });
  const options = {
    bodyLimit: 1024 * 1024,
    config: { rateLimit: { max: 90, timeWindow: "1 minute" } },
    onRequest: async (
      r: import("fastify").FastifyRequest,
      reply: import("fastify").FastifyReply,
    ) => {
      if (r.hostname !== appHostname) return reply.code(404).send();
      const forwarded = r.headers["x-forwarded-proto"];
      const local =
        ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
          r.raw.socket.remoteAddress ?? "",
        ) && typeof r.headers["x-real-ip"] === "string";
      if (forwarded !== "https" && !(forwarded === undefined && local))
        return reply.code(403).send({
          error: "Digital Activity requires HTTPS.",
          code: "https_required",
        });
    },
    errorHandler(
      error: import("fastify").FastifyError,
      r: import("fastify").FastifyRequest,
      reply: import("fastify").FastifyReply,
    ) {
      const status =
        error instanceof HttpError ? error.status : (error.statusCode ?? 500);
      if (status >= 500) {
        const code =
          typeof error.code === "string" && /^[A-Z0-9_]{1,48}$/.test(error.code)
            ? error.code
            : "UNKNOWN";
        console.error("Digital Activity intake failed", {
          route: r.routeOptions.url,
          status,
          code,
        });
      }
      return reply.code(status).send({
        error:
          status === 429 ? "Retry later." : "Digital Activity report rejected.",
      });
    },
  };
  app.post(digitalIntakePath, options, (r) => {
    const batch = parse(batchSchema, r.body);
    return ingest(r.headers.authorization, batch.partitions, batch);
  });
  app.post(
    digitalPairingStartPath,
    {
      ...options,
      bodyLimit: 1024,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (r, reply) => {
      const { credentialHash, browserEnabled } = parse(
        z.strictObject({
          credentialHash: z.string().regex(/^[a-f0-9]{64}$/),
          browserEnabled: z.boolean(),
        }),
        r.body,
      );
      return reply
        .code(201)
        .send(await startPairing(credentialHash, browserEnabled));
    },
  );
  app.post(digitalStatusPath, { ...options, bodyLimit: 1024 }, (r) =>
    deviceStatus(r.headers.authorization),
  );
}
export async function registerDigitalActivity(app: FastifyInstance) {
  app.addHook("onRequest", async (r, reply) => {
    if (r.hostname !== appHostname) return reply.code(404).send();
    await requireAnyModule("digital_activity")(r);
    reply.header("Referrer-Policy", "no-referrer");
  });
  await app.register(rateLimit, {
    global: false,
    keyGenerator: accountOrAddress,
  });
  const limited = {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
  };
  const user = (r: { principal?: { id: string } | null }) => r.principal!.id;
  const id = (value: unknown) => parse(z.object({ id: z.uuid() }), value).id;
  app.get("/digital-activity/download", async (_r, reply) => {
    reply.header("Cache-Control", "no-store");
    return reply.redirect(await windowsReleaseUrl(), 302);
  });
  app.post("/digital-activity/pairing/details", limited, (r) =>
    pairingDetails(parse(z.strictObject({ code: pairingCode }), r.body).code),
  );
  app.post("/digital-activity/pairing/approve", limited, async (r, reply) => {
    const p = parse(
      z.strictObject({
        code: pairingCode,
        label: deviceInput.shape.label,
        consent: z.literal(true),
      }),
      r.body,
    );
    return reply.code(201).send(await approvePairing(user(r), p.code, p.label));
  });
  app.get("/digital-activity/config", async (r) => ({
    settings: await settings(user(r)),
    devices: await devices(user(r)),
    rules: await rules(user(r)),
  }));
  // The whole ordered list is replaced, so allow for the maximum rule count.
  app.put(
    "/digital-activity/rules",
    { ...limited, bodyLimit: 512 * 1024 },
    (r) => saveRules(user(r), parse(rulesSchema, r.body)),
  );
  app.post("/digital-activity/devices", limited, async (r, reply) => {
    const p = parse(deviceInput, r.body);
    return reply
      .code(201)
      .send(await createDevice(user(r), p.label, p.browserEnabled));
  });
  app.post("/digital-activity/devices/:id/rotate", limited, (r) =>
    rotate(user(r), id(r.params)),
  );
  app.delete("/digital-activity/devices/:id", limited, (r) =>
    revoke(user(r), id(r.params)),
  );
  app.put("/digital-activity/devices/:id/privacy", limited, (r) =>
    setBrowserPolicy(
      user(r),
      id(r.params),
      parse(z.strictObject({ browserEnabled: z.boolean() }), r.body)
        .browserEnabled,
    ),
  );
  app.put("/digital-activity/settings", limited, (r) => {
    const p = parse(settingsInput, r.body);
    return saveSettings(user(r), p.retentionDays);
  });
  app.get("/digital-activity/overview", limited, async (r) =>
    overview(user(r), r.query, (await settings(user(r))).timezone),
  );
  app.get("/digital-activity/export", limited, async (r, reply) => {
    const a = range(r.query, (await settings(user(r))).timezone);
    if (a.device)
      throw new HttpError(400, "Export all devices for the selected range.");
    reply.header(
      "Content-Disposition",
      'attachment; filename="digital-activity-' + a.from + '.json"',
    );
    return exportDigital(user(r), a.first, a.last);
  });
  app.delete("/digital-activity/history", limited, async (r) => {
    const p = parse(
      z.strictObject({
        from: z.iso.date(),
        to: z.iso.date(),
        confirm: z.literal(true),
      }),
      r.body,
    );
    const a = range(
      { from: p.from, to: p.to },
      (await settings(user(r))).timezone,
      365,
    );
    return erase(user(r), a.first, Math.min(a.last, Date.now()));
  });
}
