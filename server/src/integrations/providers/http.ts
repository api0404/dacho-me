import { setTimeout as sleep } from "node:timers/promises";
export class ProviderHttpError extends Error {
  constructor(readonly status: number | null) {
    super("Provider request failed");
  }
}
export type JsonObject = Record<string, unknown>;
export function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid provider object");
  return value as JsonObject;
}
export function rows(value: unknown): JsonObject[] {
  if (!Array.isArray(value)) throw new Error("Invalid provider rows");
  return value.map(object);
}
export const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";
export function number(value: unknown): number | null {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && !value.trim())
  )
    return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
export function identity(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === "number" && Number.isSafeInteger(v)) return String(v);
    if (text(v)) return text(v);
  }
  return "";
}
// Preserve numeric upstream identifiers outside JavaScript's safe integer range.
export function parseProviderJson(raw: string): unknown {
  return JSON.parse(
    raw,
    (_key: string, value: unknown, context?: { source?: string }) => {
      if (
        typeof value === "number" &&
        Number.isInteger(value) &&
        !Number.isSafeInteger(value) &&
        context?.source &&
        /^-?\d+$/.test(context.source)
      )
        return context.source;
      return value;
    },
  );
}
const transient = new Set([408, 429, 500, 502, 503, 504]);
export function transport(signal: AbortSignal, request: typeof fetch = fetch) {
  return async (
    url: string,
    body: unknown,
    headers: Record<string, string> = {},
    options: { attempts?: number; timeout?: number; retry?: boolean } = {},
  ) => {
    const attempts = options.attempts ?? 4;
    for (let i = 0; i < attempts; i++) {
      signal.throwIfAborted();
      let status: number | null = null,
        delay = 1000 * (2 ** i + Math.random());
      try {
        const response = await request(url, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(options.timeout ?? 25000),
          ]),
          headers: {
            "Content-Type":
              typeof body === "string"
                ? "application/x-www-form-urlencoded"
                : "application/json",
            ...headers,
          },
          body: typeof body === "string" ? body : JSON.stringify(body),
        });
        if (response.ok) {
          if (!response.body) throw new Error("Missing provider response");
          const reader = response.body.getReader(),
            chunks: Uint8Array[] = [];
          let size = 0;
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              size += value.byteLength;
              if (size > 32 * 1024 * 1024)
                throw new Error("Provider response too large");
              chunks.push(value);
            }
          } finally {
            await reader.cancel().catch(() => {});
          }
          return object(
            parseProviderJson(Buffer.concat(chunks).toString("utf8")),
          );
        }
        status = response.status;
        const retryAfter = response.headers.get("Retry-After");
        if (retryAfter) {
          const seconds = Number(retryAfter);
          delay = Math.max(
            delay,
            Number.isFinite(seconds)
              ? seconds * 1000
              : Date.parse(retryAfter) - Date.now() || 0,
          );
        }
        await response.body?.cancel();
      } catch (error) {
        if (signal.aborted) throw new ProviderHttpError(null);
        if (
          error instanceof SyntaxError ||
          (error instanceof Error &&
            /Invalid provider|response too large|Missing provider/.test(
              error.message,
            ))
        )
          throw error;
      }
      if (
        i === attempts - 1 ||
        options.retry === false ||
        (status !== null && !transient.has(status)) ||
        delay > 120000
      )
        throw new ProviderHttpError(status);
      await sleep(delay, undefined, { signal });
    }
    throw new ProviderHttpError(null);
  };
}
export type Transport = ReturnType<typeof transport>;
