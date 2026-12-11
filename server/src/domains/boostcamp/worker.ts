import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const workerRoot = fileURLToPath(new URL("../../../worker/", import.meta.url));

const set = z.object({
  exercise: z.string(),
  exercise_id: z.string(),
  source_name: z.string(),
  set_id: z.string(),
  number: z.number().int().positive(),
  weight: z.number().nullable(),
  reps: z.number().int().nullable(),
  rir: z.number().nullable(),
  note: z.string(),
  seconds: z.number().nullable(),
  exercise_order: z.number().int().nullable(),
});
const workout = z.object({
  key: z.string().min(1),
  source_id: z.string(),
  completed: z.iso.datetime({ offset: true }),
  day: z.string().nullable(),
  title: z.string(),
  program: z.string(),
  sets: z.array(set),
  fully_mapped: z.boolean(),
  duration_seconds: z.number().int().positive().nullable(),
});
const outcomeSchema = z.object({
  ok: z.boolean(),
  code: z.string().optional(),
  refreshToken: z.string().optional(),
  workouts: z.array(workout).optional(),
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
export type Workout = z.infer<typeof workout>;
type Outcome = z.infer<typeof outcomeSchema>;

export function worker(
  input: Record<string, unknown>,
  timeout: number,
): Promise<Outcome> {
  return new Promise((resolve) => {
    const child = spawn(
      path.join(workerRoot, ".boostcamp-venv/bin/python"),
      ["-B", path.join(workerRoot, "boostcamp_site.py")],
      {
        stdio: ["pipe", "pipe", "ignore"],
        cwd: workerRoot,
        env: { PATH: process.env.PATH, LANG: "C.UTF-8" },
      },
    );
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    const fail = () => resolve({ ok: false, code: "worker" });
    let result = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      result += chunk;
      if (result.length > 32 * 1024 * 1024) child.kill("SIGKILL");
    });
    child.on("error", () => {
      clearTimeout(timer);
      fail();
    });
    child.stdin.on("error", () => {
      /* close handles early exits */
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return fail();
      try {
        const outcome = outcomeSchema.safeParse(JSON.parse(result));
        if (!outcome.success) return fail();
        resolve(outcome.data);
      } catch {
        fail();
      }
    });
    child.stdin.end(JSON.stringify(input));
  });
}
