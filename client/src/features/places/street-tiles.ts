import { watch } from "vue";
import { appUser } from "../../shared/mobile/access";

type Tile = { x: number; y: number; z: number };
type Cached = { blob: Blob; expires: number };
const entries = new Map<string, Cached>();
const maxBytes = 32 * 1024 * 1024;
let bytes = 0,
  retryAt = 0,
  generation = 0;
watch(
  () => appUser.value?.id,
  () => {
    entries.clear();
    bytes = 0;
    retryAt = 0;
    generation++;
  },
  { flush: "sync" },
);
function forget(key: string) {
  bytes -= entries.get(key)?.blob.size ?? 0;
  entries.delete(key);
}
function remember(key: string, entry: Cached) {
  forget(key);
  entries.set(key, entry);
  bytes += entry.blob.size;
  while (bytes > maxBytes || entries.size > 2000)
    forget(entries.keys().next().value!);
}
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}
function retryDelay(response: Response, attempt: number) {
  const raw = response.headers.get("retry-after");
  const seconds =
    raw && /^\d+$/.test(raw)
      ? Number(raw)
      : raw
        ? (Date.parse(raw) - Date.now()) / 1000
        : NaN;
  return Math.max(
    500 * 2 ** attempt,
    Number.isFinite(seconds) ? seconds * 1000 : 0,
  );
}
export async function streetTile({ x, y, z }: Tile, signal: AbortSignal) {
  const key = `${z}/${x}/${y}`;
  const version = generation;
  signal.throwIfAborted();
  const existing = entries.get(key);
  if (existing && existing.expires > Date.now()) {
    entries.delete(key);
    entries.set(key, existing);
    return existing.blob;
  }
  forget(key);
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    if (version !== generation) throw new Error("Session changed.");
    const cooldown = retryAt - Date.now();
    if (cooldown > 120_000) throw new Error("Tile unavailable.");
    if (cooldown > 0) await wait(cooldown + Math.random() * 250, signal);
    if (version !== generation) throw new Error("Session changed.");
    const response = await fetch("/api/places/map-tiles", {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ z, x, y }),
    });
    if (response.ok) {
      const ttl = Number(response.headers.get("X-Places-Tile-TTL"));
      const blob = await response.blob();
      if (
        version === generation &&
        appUser.value &&
        ttl > 0 &&
        Number.isFinite(ttl)
      ) {
        remember(key, { blob, expires: Date.now() + ttl * 1000 });
      }
      return blob;
    }
    if (
      response.status !== 429 &&
      response.status !== 502 &&
      response.status !== 503
    )
      throw new Error("Tile unavailable.");
    const delay = retryDelay(response, attempt);
    if (response.status === 429 || response.status === 503)
      retryAt = Math.max(retryAt, Date.now() + delay);
    await response.body?.cancel();
    if (attempt === 2 || delay > 120_000) break;
    await wait(delay + Math.random() * 250, signal);
  }
  throw new Error("Tile unavailable.");
}
