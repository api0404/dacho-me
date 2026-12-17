import { runJsonWorkerDetailed } from "../runtime/subprocess.js";
import { workoutSchema } from "../../domains/training/import-contract.js";
export type { Workout } from "../../domains/training/import-contract.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { programResultSchema } from "../../domains/training/boostcamp-program.js";

const workerRoot = fileURLToPath(new URL("../../../worker/", import.meta.url));

export const programAuditSchema = z.object({
  checkedAt: z.iso.datetime({ offset: true }),
  state: z.literal("discovery_only"),
  sources: z.array(z.object({
    source: z.enum(["sync_pull_program_tables", "enrolled_programs", "home_programs", "program_details_1", "program_details_2"]),
    status: z.enum(["ok", "invalid", "unavailable", "not_available"]),
    fields: z.array(z.object({
      path: z.string().max(512),
      types: z.array(z.enum(["object", "array", "null", "boolean", "number", "string"])).max(6),
      counts: z.array(z.number().int().nonnegative()).max(8).optional(),
      states: z.array(z.string().max(32)).max(20).optional(),
    })).max(90),
  })).max(5),
});
const outcomeSchema = z.object({
  programAudit: programAuditSchema.optional().catch(undefined),
  programResult: programResultSchema.optional().catch(undefined),
  ok: z.boolean(),
  code: z.string().optional(),
  refreshToken: z.string().optional(),
  workouts: z.array(workoutSchema).optional(),
  review: z
    .array(
      z.object({
        code: z.string(),
        workout: z.string().optional(),
        date: z.string().optional(),
        exercise: z.string().optional(),
        number: z.number().int().optional(),
      }),
    )
    .optional(),
  reviewCount: z.number().int().optional(),
});
type Outcome = z.infer<typeof outcomeSchema>;

export async function worker(input: Record<string, unknown>, timeout: number): Promise<Outcome> {
  const result = await runJsonWorkerDetailed(
    path.join(workerRoot, ".boostcamp-venv/bin/python"),
    ["-B", path.join(workerRoot, "boostcamp_site.py")],
    workerRoot, input, timeout, outcomeSchema,
  );
  if (result.ok) return result.value;
  console.warn("Provider worker failed", { provider: "boostcamp", reason: result.reason });
  return { ok: false, code: "worker" };
}
