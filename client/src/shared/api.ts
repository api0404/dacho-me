import { pendingMutations } from "./pending";
export { pendingMutations } from "./pending";
import type { ApiErrorBody } from "./types";
import { recoverBrowserSession } from "./session";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function fetchJson<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has("Content-Type")
  )
    headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...options, headers });
  if (response.status === 204) return {} as T;
  const text = await response.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    if (!response.ok && await recoverBrowserSession(path, response.status))
      throw new ApiError("Sign in again to continue.", response.status);
    throw new ApiError(
      `Server unavailable (${response.status})`,
      response.status,
    );
  }
  if (!response.ok) {
    const error: ApiErrorBody = data && typeof data === "object" ? data as ApiErrorBody : {};
    if (await recoverBrowserSession(path, response.status, error.code, error.message || error.error))
      throw new ApiError("Sign in again to continue.", response.status);
    throw new ApiError(
      error.message || error.error || `Request failed (${response.status})`,
      response.status,
    );
  }
  return data as T;
}

export const apiJson = <T>(path: string, options: RequestInit = {}) =>
  requestJson<T>(`/api${path}`, options);


// Tracker responses are shared briefly in memory between Home and the detail
// views. Never cache auth, account credentials, files, or any server data on disk.
const reads = new Map<string, Promise<unknown>>();
const snapshots = new Map<string, { path: string; value: unknown; at: number }>();
const generations = new Map<string, number>();
const domain = (path: string) => /^\/api\/(nutrition|weight|training|activity|goals)(?:\/|$)/.exec(path)?.[1];
function invalidate(area?: string) {
  for (const [key, value] of snapshots) if (!area || domain(value.path) === area) snapshots.delete(key);
  for (const key of reads.keys()) if (!area || domain(JSON.parse(key)[0]) === area) reads.delete(key);
  for (const name of area ? [area] : ["nutrition", "weight", "training", "activity", "goals"])
    generations.set(name, (generations.get(name) || 0) + 1);
}
window.addEventListener("dacho:clear-records", () => invalidate());
window.addEventListener("dacho:resume", () => invalidate());
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const read = !options.method || options.method.toUpperCase() === "GET";
  const area = domain(path);
  const generation = area ? generations.get(area) || 0 : 0;
  const key = JSON.stringify([path, [...new Headers(options.headers)], options.credentials, options.cache]);
  const cacheable = read && !!area && !options.signal && options.cache !== "no-store";
  const snapshot = cacheable ? snapshots.get(key) : undefined;
  if (snapshot && Date.now() - snapshot.at < 15_000) return Promise.resolve(copy(snapshot.value) as T);
  if (read && !options.signal && reads.has(key)) return reads.get(key) as Promise<T>;
  if (!read) pendingMutations.value++;
  const request = fetchJson<T>(path, options).then(result => {
    if (cacheable && generation === (generations.get(area!) || 0)) {
      if (snapshots.size >= 80) snapshots.delete(snapshots.keys().next().value!);
      snapshots.set(key, { path, value: copy(result), at: Date.now() });
    }
    if (!read) {
      const changed = area || (path.startsWith("/api/boostcamp/") ? "training" : undefined);
      if (changed) invalidate(changed);
      if (changed === "goals") invalidate("weight");
      if (changed === "weight" || changed === "training") invalidate("goals");
      window.dispatchEvent(new CustomEvent("dacho:data-changed", { detail: { path } }));
    }
    return result;
  }).finally(() => {
    if (!read) pendingMutations.value--;
    else if (!options.signal && reads.get(key) === request) reads.delete(key);
  });
  if (read && !options.signal) reads.set(key, request);
  return request;
}
