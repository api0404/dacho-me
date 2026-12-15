import { spawn } from "node:child_process";
import type { z } from "zod";

export function runJsonWorker<T>(
  executable: string, args: string[], cwd: string,
  input: Record<string, unknown>, timeout: number, schema: z.ZodType<T>,
): Promise<T | null> {
  return new Promise(resolve => {
    const child = spawn(executable, args, {
      stdio: ["pipe", "pipe", "ignore"], cwd,
      env: { PATH: process.env.PATH, LANG: "C.UTF-8" },
    });
    let result = "";
    let oversized = false;
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (oversized) return;
      result += chunk;
      if (result.length > 32 * 1024 * 1024) {
        oversized = true;
        child.kill("SIGKILL");
      }
    });
    child.on("error", () => { clearTimeout(timer); resolve(null); });
    child.stdin.on("error", () => {});
    child.on("close", code => {
      clearTimeout(timer);
      if (code !== 0 || oversized) return resolve(null);
      try {
        const parsed = schema.safeParse(JSON.parse(result));
        resolve(parsed.success ? parsed.data : null);
      } catch { resolve(null); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}
