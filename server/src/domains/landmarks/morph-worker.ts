import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import path from "node:path";
import { HttpError } from "../../shared/errors.js";

// build.mjs copies the worker next to dist; development and production use the
// same layout. There is no listening port and no browser-accessible worker API.
const workerPath = fileURLToPath(new URL("../../../worker/worker.py", import.meta.url));
const bundledPython = path.join(path.dirname(workerPath), ".venv/bin/python");
const developmentPython = path.resolve(path.dirname(workerPath), "../../../worker/.venv/bin/python");

export class MorphWorker {
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending: { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout } | null = null;
  private output = "";

  close() {
    const child = this.child;
    this.child = null;
    child?.kill("SIGKILL");
    this.fail(new HttpError(503, "Morph worker stopped. Try again."));
  }

  private fail(error: Error) {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(error);
      this.pending = null;
    }
    this.output = "";
  }

  render(payload: unknown): Promise<unknown> {
    if (this.pending) return Promise.reject(new HttpError(429, "Morph renderer is busy. Try again shortly."));
    return new Promise((resolve, reject) => {
      if (!this.child) {
        const python = process.env.MORPH_PYTHON || (existsSync(bundledPython) ? bundledPython : existsSync(developmentPython) ? developmentPython : "python3");
        const child = spawn(python, [workerPath], {
          stdio: ["pipe", "pipe", "pipe"],
          env: { PATH: process.env.PATH, LANG: "C.UTF-8", PYTHONUNBUFFERED: "1", PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" },
        });
        this.child = child;
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
          if (this.child !== child) return;
          this.output += chunk;
          if (this.output.length > 12 * 1024 * 1024) return this.close();
          const newline = this.output.indexOf("\n");
          if (newline < 0 || !this.pending) return;
          try {
            const message = JSON.parse(this.output.slice(0, newline));
            this.output = this.output.slice(newline + 1);
            const pending = this.pending;
            this.pending = null;
            clearTimeout(pending.timer);
            if (message.error) pending.reject(new HttpError(422, String(message.error)));
            else pending.resolve(message.result);
          } catch {
            this.close();
          }
        });
        // Drain stderr without exposing filesystem paths or image data to users.
        child.stderr.on("data", () => {});
        const stopped = () => {
          if (this.child !== child) return;
          this.child = null;
          this.fail(new HttpError(503, "Morph renderer unavailable. Check the Python worker installation."));
        };
        child.on("error", stopped);
        child.on("exit", stopped);
        child.stdin.on("error", stopped);
      }
      const timer = setTimeout(() => {
        this.fail(new HttpError(504, "Morph render timed out. Try a smaller movement."));
        this.close();
      }, 45_000);
      this.pending = { resolve, reject, timer };
      this.child.stdin.write(JSON.stringify(payload) + "\n");
    });
  }
}
