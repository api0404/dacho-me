import { z } from "zod";
import { HttpError } from "../../shared/errors.js";

export const tileInput = z.strictObject({
  z: z.number().int().min(0).max(19), x: z.number().int().min(0), y: z.number().int().min(0),
}).refine(tile => tile.x < 2 ** tile.z && tile.y < 2 ** tile.z);
type Tile = z.output<typeof tileInput>;
type Entry = { image: Buffer; expires: number; etag: string | null; modified: string | null };
const images = new Map<string, Entry>();
const pending = new Map<string, Promise<Buffer>>();
const tileLimit = 512 * 1024;
const memoryLimit = 32 * 1024 * 1024;
let bytes = 0;
const unavailable = () => new HttpError(502, "Street tiles are temporarily unavailable.");

function freshness(headers: Headers) {
  if (/\bno-cache\b/i.test(headers.get("cache-control") ?? "")) return Date.now();
  const maxAge = /(?:^|,)\s*max-age=(\d+)/i.exec(headers.get("cache-control") ?? "");
  const age = Number(headers.get("age")) || 0;
  if (maxAge) return Date.now() + Math.max(0, Number(maxAge[1]) - age) * 1000;
  const expires = Date.parse(headers.get("expires") ?? "");
  return Number.isFinite(expires) ? expires : Date.now() + 7 * 86400_000;
}
function forget(key: string) {
  bytes -= images.get(key)?.image.length ?? 0;
  images.delete(key);
}
function remember(key: string, entry: Entry) {
  forget(key);
  bytes += entry.image.length;
  images.set(key, entry);
  while (bytes > memoryLimit || images.size > 2000) forget(images.keys().next().value!);
}
async function download(key: string, path: string, referer: string, existing?: Entry) {
  try {
    const headers = new Headers({ Accept: "image/png", Referer: referer, "User-Agent": "dacho.me Places/1.0 (+https://dacho.me/support)" });
    if (existing?.etag) headers.set("If-None-Match", existing.etag);
    else if (existing?.modified) headers.set("If-Modified-Since", existing.modified);
    const response = await fetch(`https://tile.openstreetmap.org/${path}.png`, {
      headers, redirect: "error", signal: AbortSignal.timeout(6000),
    });
    if (response.status === 304 && existing) {
      remember(key, { ...existing, expires: freshness(response.headers) });
      return existing.image;
    }
    const reader = response.body?.getReader();
    if (!reader || !response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/png" ||
        Number(response.headers.get("content-length")) > tileLimit) {
      await reader?.cancel();
      throw unavailable();
    }
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > tileLimit) { await reader.cancel(); throw unavailable(); }
      chunks.push(result.value);
    }
    const image = Buffer.concat(chunks, length);
    if (!image.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw unavailable();
    if (!/\bno-store\b/i.test(response.headers.get("cache-control") ?? "")) remember(key, {
      image, expires: freshness(response.headers), etag: response.headers.get("etag"), modified: response.headers.get("last-modified"),
    });
    else forget(key);
    return image;
  } catch {
    // Network errors may include the tile path, which describes a private viewport.
    throw unavailable();
  }
}

export function readTile(user: string, tile: Tile, referer: string): Promise<Buffer> {
  const path = `${tile.z}/${tile.x}/${tile.y}`;
  // Do not expose one account's recent viewports to another via a shared cache hit.
  const key = user + ":" + path;
  const existing = images.get(key);
  if (existing && existing.expires > Date.now()) {
    images.delete(key);
    images.set(key, existing);
    return Promise.resolve(existing.image);
  }
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  if (pending.size >= 24) throw new HttpError(429, "Too many street tiles are loading. Try again shortly.");
  const fetchTile = download(key, path, referer, existing).finally(() => pending.delete(key));
  pending.set(key, fetchTile);
  return fetchTile;
}
