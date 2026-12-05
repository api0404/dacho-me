import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RecentWorkout, ReviewItem } from "./storage.js";

const workerRoot = fileURLToPath(new URL("../../../worker/", import.meta.url));

interface Outcome {
  ok: boolean;
  code?: string;
  refreshToken?: string;
  metrics?: {
    workouts: number;
    create: number;
    update: number;
    unchanged: number;
    attention: boolean;
    review?: ReviewItem[];
    review_count?: number;
    latest_workout_finished_at?: string | null;
    recent_workouts?: RecentWorkout[];
    latest_verified_session_id?: string | null;
    created_session_ids?: string[];
    changed_session_ids?: string[];
  };
}

export function worker(input: Record<string, unknown>, timeout: number): Promise<Outcome> {
  return new Promise((resolve) => {
    const child = spawn(path.join(workerRoot, ".boostcamp-venv/bin/python"), ["-B", path.join(workerRoot, "boostcamp_site.py")], {
      stdio: ["pipe", "pipe", "ignore"],
      cwd: workerRoot,
      env: { PATH: process.env.PATH, LANG: "C.UTF-8" },
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    const fail = () => resolve({ ok: false, code: "worker" });
    let result = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      result += chunk;
      if (result.length > 1024 * 1024) child.kill("SIGKILL");
    });
    child.on("error", () => { clearTimeout(timer); fail(); });
    child.stdin.on("error", () => { /* close handles early exits */ });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return fail();
      try {
        const outcome: Outcome = JSON.parse(result);
        if (typeof outcome?.ok !== "boolean") return fail();
        resolve(outcome);
      } catch { fail(); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}
