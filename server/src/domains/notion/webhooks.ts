import { createHmac, timingSafeEqual } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { notionId } from "./remote.js";
import { notionCommandTiming } from "./timing.js";

const verificationFile = "/var/lib/dacho-me/notion-webhook-verification";
function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function id(value: unknown): string | undefined {
  try {
    return notionId(value);
  } catch {
    return undefined;
  }
}
export function webhookSource() {
  const token = process.env.DACHO_NOTION_WEBHOOK_TOKEN;
  return token && token.length >= 20
    ? id(process.env.DACHO_NOTION_WEBHOOK_SOURCE_ID)
    : undefined;
}
export function validWebhookSignature(
  body: Buffer,
  signature: unknown,
  token: string,
) {
  if (typeof signature !== "string" || !/^sha256=[a-f0-9]{64}$/.test(signature))
    return false;
  const expected = createHmac("sha256", token).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}
// The signed payload is only a wake-up hint, never a command or an authority
// for account identity. Resolve the configured source against PostgreSQL.
export function webhookInboxHint(
  value: unknown,
): { source?: string; database?: string; page?: string } | undefined {
  const event = asObject(value),
    entity = asObject(event.entity),
    parent = asObject(asObject(event.data).parent);
  const entityId = id(entity.id);
  if (!entityId) return;
  if (
    event.type === "data_source.content_updated" &&
    entity.type === "data_source"
  )
    return { source: id(entity.id) };
  if (
    (event.type === "page.created" ||
      event.type === "page.properties_updated") &&
    entity.type === "page"
  ) {
    const parentId = id(parent.id);
    if (!parentId) return;
    if (parent.type === "data_source" || parent.type === "data_source_id")
      return { source: parentId, page: entityId };
    if (parent.type === "database" || parent.type === "database_id")
      return { database: parentId, page: entityId };
  }
}

export async function registerNotionWebhooks(
  app: FastifyInstance,
  wake: (users: string[], page?: string) => void,
) {
  // Encapsulated parser: verify the exact bytes; leave every browser JSON route unchanged.
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (_request, body, done) => done(null, body),
  );
  app.post(
    "/webhooks/notion",
    {
      constraints: { host: /^app\.dacho\.me(?::\d+)?$/i },
      bodyLimit: 64 * 1024,
    },
    async (request, reply) => {
      const start = performance.now();
      reply.header("Cache-Control", "no-store");
      if (
        process.env.DACHO_NOTION_ADAPTER_ENABLED !== "true" ||
        process.env.DACHO_NOTION_COMMANDS_ENABLED !== "true"
      )
        throw new HttpError(404, "Not found.");
      const body = request.body;
      if (!Buffer.isBuffer(body))
        throw new HttpError(400, "Invalid webhook body.");
      const source = webhookSource(),
        token = process.env.DACHO_NOTION_WEBHOOK_TOKEN;
      // Explicit, temporary bootstrap. Never adopt an unsolicited token as a secret.
      // The operator reads the private file and verifies it in Notion before enabling.
      if (
        !token &&
        process.env.DACHO_NOTION_WEBHOOK_SETUP === "true" &&
        id(process.env.DACHO_NOTION_WEBHOOK_SOURCE_ID)
      ) {
        let value: unknown;
        try {
          value = JSON.parse(body.toString("utf8"));
        } catch {
          throw new HttpError(400, "Invalid webhook body.");
        }
        const verification = asObject(value).verification_token;
        if (
          typeof verification !== "string" ||
          !/^[A-Za-z0-9_-]{20,256}$/.test(verification)
        )
          throw new HttpError(400, "Invalid verification token.");
        try {
          await writeFile(verificationFile, verification + "\n", {
            flag: "wx",
            mode: 0o600,
          });
        } catch {
          throw new HttpError(
            409,
            "Verification file already exists or could not be written.",
          );
        }
        return reply.code(204).send();
      }
      if (!source || !token) throw new HttpError(404, "Not found.");
      if (
        !validWebhookSignature(
          body,
          request.headers["x-notion-signature"],
          token,
        )
      )
        throw new HttpError(401, "Invalid webhook signature.");
      let event: unknown;
      try {
        event = JSON.parse(body.toString("utf8"));
      } catch {
        throw new HttpError(400, "Invalid webhook body.");
      }
      const hint = webhookInboxHint(event);
      if (
        !hint ||
        (!hint.source && !hint.database) ||
        (hint.source && hint.source !== source)
      )
        return reply.code(204).send();
      const result = await postgresConnection().query<{ user_id: string }>(
        `
      UPDATE core.notion_connections SET command_webhook_pending=true
      WHERE command_enabled AND command_source_id=$1
        AND ($2::text IS NULL OR command_database_id=$2)
      RETURNING user_id
    `,
        [source, hint.database ?? null],
      );
      // ACK only after the durable signal. The scheduler retains its existing locks,
      // permission checks, retry cooldown and idempotent command receipts.
      if (result.rowCount) {
        const provided = Date.parse(String(asObject(event).timestamp ?? ""));
        notionCommandTiming(
          "webhook",
          start,
          hint.page,
          Number.isFinite(provided)
            ? { eventAgeMs: Math.max(0, Date.now() - provided) }
            : undefined,
        );
        wake(
          result.rows.map((row) => row.user_id),
          hint.page,
        );
      }
      return reply.code(204).send();
    },
  );
}
