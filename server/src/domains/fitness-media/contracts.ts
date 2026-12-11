import { z } from "zod";
import { HttpError } from "../../shared/errors.js";

export const category = z.enum(["photo", "recording", "analysis"]);
export type Category = z.infer<typeof category>;
export const area = z.enum(["body", "training"]);
export type Area = z.infer<typeof area>;
export const areaFor = (value: Category): Area =>
  value === "photo" ? "body" : "training";
export const resourceId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const reference = z.string().trim().min(1).max(500);
const day = z.iso.date();
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const metadata = z.strictObject({
  day,
  time: time.nullable().optional(),
  perspective: z.enum(["front", "side", "back", "other"]).nullable().optional(),
  allowSharing: z.boolean().optional(),
  notes: z.string().trim().max(1800).optional(),
  exerciseId: reference.nullable().optional(),
  sessionId: reference.nullable().optional(),
  setPageId: resourceId.nullable().optional(),
  bodyId: resourceId.nullable().optional(),
});
export const createInput = metadata.extend({
  category,
  fileId: resourceId,
  parentId: resourceId.optional(),
  requestId: z.uuid().optional(),
});
export const updateInput = metadata.partial();
export const filters = z.strictObject({
  id: resourceId.optional(),
  category: category.optional(),
  parentId: resourceId.optional(),
  exerciseId: reference.optional(),
  sessionId: reference.optional(),
  setPageId: resourceId.optional(),
  from: day.optional(),
  to: day.optional(),
  limit: z.coerce.number().int().min(1).max(48).default(24),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
export function validated<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(
      400,
      issue.path.length
        ? `Invalid ${issue.path.join(".")}.`
        : "Invalid fitness media request.",
    );
  }
  return parsed.data;
}
