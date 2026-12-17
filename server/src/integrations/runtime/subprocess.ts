import { spawn } from "node:child_process";
import type { z } from "zod";

export type WorkerFailureReason = "spawn_error" | "timeout" | "output_limit" | "nonzero_exit" | "invalid_json" | "invalid_schema";
type WorkerResult<T> = { ok: true; value: T } | { ok: false; reason: WorkerFailureReason };

// Never include worker input, stdout, stderr or upstream exception messages in diagnostics.
export function runJsonWorkerDetailed<T>(
  executable: string, args: string[], cwd: string,
  input: Record<string, unknown>, timeout: number, schema: z.ZodType<T>,
): Promise<WorkerResult<T>> {
  return new Promise(resolve => {
    const launch = () => spawn(executable, args, {
      stdio: ["pipe", "pipe", "ignore"], cwd,
      env: { PATH: process.env.PATH, LANG: "C.UTF-8" },
    });
    let child: ReturnType<typeof launch>;
    try {
      child = launch();
    } catch {
      // Some OS spawn failures (for example ENOTDIR) throw before events exist.
      resolve({ ok: false, reason: "spawn_error" });
      return;
    }
    let result = "";
    let bytes = 0;
    let stopped: WorkerFailureReason | undefined;
    const timer = setTimeout(() => {
      stopped ??= "timeout";
      child.kill("SIGKILL");
    }, timeout);
    const finish = (outcome: WorkerResult<T>) => {
      clearTimeout(timer);
      resolve(outcome);
    };
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (stopped) return;
      bytes += Buffer.byteLength(chunk, "utf8");
      if (bytes > 32 * 1024 * 1024) {
        stopped = "output_limit";
        child.kill("SIGKILL");
        return;
      }
      result += chunk;
    });
    child.on("error", () => finish({ ok: false, reason: stopped ?? "spawn_error" }));
    child.stdin.on("error", () => {});
    child.on("close", code => {
      if (stopped) return finish({ ok: false, reason: stopped });
      if (code !== 0) return finish({ ok: false, reason: "nonzero_exit" });
      let decoded: unknown;
      try { decoded = JSON.parse(result); }
      catch { return finish({ ok: false, reason: "invalid_json" }); }
      try {
        const parsed = schema.safeParse(decoded);
        finish(parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: "invalid_schema" });
      } catch {
        finish({ ok: false, reason: "invalid_schema" });
      }
    });
    child.stdin.end(JSON.stringify(input));
  });
}
