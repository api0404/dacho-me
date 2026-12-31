import type { z } from "zod";
import { HttpError } from "./errors.js";

// Fastify validates management JSON before typed domain handlers run.
// Domain-specific limits, ownership, and conflict rules remain in their domains.
export const mutationBodySchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    type: { type: "string" },
    size: { type: "integer", minimum: 1 },
    visibility: { type: "string" },
    expiry: { type: "string" },
    password: { type: "string" },
    fitnessCategory: {
      type: "string",
      enum: ["photo", "recording", "analysis"],
    },
    transcode: { type: "boolean" },
    keepLocation: { type: "boolean" },
    muteAudio: { type: "boolean" },
    ids: { type: "array", items: { type: "string" } },
    fileIds: { type: "array", items: { type: "string" } },
    fileId: { type: "string" },
    confirmExposure: { type: "boolean" },
    target: { type: "string" },
    slug: { type: "string" },
    maxUses: { type: "integer", minimum: 1, maximum: 100 },
    expiresIn: { type: "integer", minimum: 300, maximum: 2592000 },
    modules: {
      type: "object",
      minProperties: 1,
      additionalProperties: false,
      properties: {
        files: { type: "boolean" },
        atlas: { type: "boolean" },
        boostcamp: { type: "boolean" },
        nutrition: { type: "boolean" },
        weight: { type: "boolean" },
      },
    },
    revision: { type: "integer" },
    project: { type: "object" },
  },
};

type Issues = z.core.$ZodIssue[];
/** Validates request input against a schema and answers 400 when it does not fit. */
export const inputParser =
  (message: string | ((issues: Issues) => string)) =>
  <T>(schema: z.ZodType<T>, value: unknown): T => {
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    throw new HttpError(
      400,
      typeof message === "string" ? message : message(result.error.issues),
    );
  };

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "Invalid request.");
  return value as Record<string, unknown>;
}
export function str(value: unknown, maximum: number, required = false) {
  if (
    typeof value !== "string" ||
    value.trim().length > maximum ||
    (required && !value.trim())
  )
    throw new HttpError(400, "Check the required fields and text lengths.");
  return value.trim();
}
export function amount(value: unknown, max: number, min = 0) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    throw new HttpError(
      400,
      "Enter a number between " + min + " and " + max + ".",
    );
  return value;
}
