import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { HttpError } from "../../shared/errors.js";
import { sendSupportRequest } from "./email.js";

const topics = new Map([
  ["general", "General support"],
  ["account", "Account access"],
  ["invite", "Replacement invite"],
  ["report", "Report a public link"],
]);
export async function registerSupportRoutes(app: FastifyInstance) {
  await app.register(rateLimit, {
    global: false,
    keyGenerator: (request) =>
      String(request.headers["x-real-ip"] || request.ip),
  });
  app.post<{ Body: { email: string; topic: string; message: string } }>(
    "/support/request",
    {
      bodyLimit: 8192,
      config: { rateLimit: { max: 3, timeWindow: "15 minutes" } },
      schema: {
        body: {
          type: "object",
          required: ["email", "topic", "message"],
          additionalProperties: false,
          properties: {
            email: { type: "string", maxLength: 254, minLength: 3 },
            topic: { type: "string", enum: [...topics.keys()] },
            message: { type: "string", maxLength: 3000, minLength: 5 },
          },
        },
      },
    },
    async (request) => {
      const { email, topic, message } = request.body;
      const replyTo = email.trim();
      const details = message.trim();
      if (
        !["https://dacho.me", "https://app.dacho.me"].includes(
          request.headers.origin || "",
        )
      )
        throw new HttpError(403, "Invalid request origin.");
      if (
        !/^[^\s<>,;:@]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(replyTo) ||
        details.length < 5
      )
        throw new HttpError(
          400,
          "Enter a valid email address and a short message.",
        );
      try {
        await sendSupportRequest(replyTo, topics.get(topic)!, details);
      } catch {
        throw new HttpError(
          503,
          "Support messages could not be sent right now. Please try again later.",
        );
      }
      return { sent: true };
    },
  );
}
