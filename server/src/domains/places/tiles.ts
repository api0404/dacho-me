import { createHmac } from "node:crypto";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import { authSecret, dataDir } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";

export const tileInput = z.strictObject({
  z: z.number().int().min(0).max(19), x: z.number().int().min(0), y: z.number().int().min(0),
}).refine(tile => tile.x < 2 ** tile.z && tile.y < 2 ** tile.z);
type Tile = z.output<typeof tileInput>;
type Entry = { image: Buffer; expires: number; ttl: number; staleUntil: number; etag: string | null; modified: string | null };
type TileResult = { image: Buffer; expires: number };
const images = new Map<string, Entry>();
const pending = new Map<string, Promise<TileResult>>();
const tileLimit = 512 * 1024;
const memoryLimit = 128 * 1024 * 1024;
const diskLimit = 512 * 1024 * 1024;
const day = 86400_000;
const maxIdle = 30 * day;
let bytes = 0;
const unavailable = () => new HttpError(502, "Street tiles are temporarily unavailable.");
export class TileBusy extends HttpError {
  constructor(readonly retryAfter: number) { super(429, "Street tiles are temporarily busy."); }
}
let tokens = 24, refillAt = Date.now(), pausedUntil = 0;
const retrySeconds = (until: number) => Math.max(1, Math.ceil((until - Date.now()) / 1000));
function upstreamSlot() {
  const now = Date.now();
  if (pausedUntil > now) throw new TileBusy(retrySeconds(pausedUntil));
  // Bound actual upstream traffic, not local cache reads. Burst 24, refill 2/sec.
  tokens = Math.min(24, tokens + Math.max(0, now - refillAt) / 500);
  refillAt = now;
  if (pending.size >= 12 || tokens < 1) throw new TileBusy(1);
  tokens--;
}
function pauseUpstream(response: Response) {
  const value = response.headers.get("retry-after");
  const seconds = value && /^\d+$/.test(value) ? Number(value) : value ? (Date.parse(value) - Date.now()) / 1000 : NaN;
  pausedUntil = Math.max(pausedUntil, Date.now() + Math.max(5, Number.isFinite(seconds) ? seconds : 60) * 1000);
}
function freshness(headers: Headers, prior?: Entry) {
  const now = Date.now();
  const control = headers.get("cache-control");
  const expiresHeader = Date.parse(headers.get("expires") ?? "");
  const maxAge = /(?:^|,)\s*max-age=(\d+)/i.exec(control ?? "");
  const age = Math.max(0, Number(headers.get("age")) || 0) * 1000;
  const noCache = /\bno-cache\b/i.test(control ?? "");
  const ttl = noCache ? 0 : maxAge ? Number(maxAge[1]) * 1000 :
    Number.isFinite(expiresHeader) ? Math.max(0, expiresHeader - now) : prior?.ttl ?? 7 * day;
  const expires = now + Math.max(0, ttl - age);
  const stale = /(?:^|,)\s*stale-if-error=(\d+)/i.exec(control ?? "");
  const allowance = noCache || /\b(?:must-revalidate|proxy-revalidate)\b/i.test(control ?? "") ? 0 :
    stale ? Number(stale[1]) * 1000 : control === null && prior ? Math.max(0, prior.staleUntil - prior.expires) : 0;
  return { ttl, expires, staleUntil: expires + allowance };
}
function forgetMemory(key: string) {
  bytes -= images.get(key)?.image.length ?? 0;
  images.delete(key);
}
function rememberMemory(key: string, entry: Entry) {
  forgetMemory(key);
  bytes += entry.image.length;
  images.set(key, entry);
  while (bytes > memoryLimit || images.size > 8000) forgetMemory(images.keys().next().value!);
}

// Separate, disposable cache; no raw tile indices or account IDs in its keys.
// Use private permissions and do not include this database in history exports/backups.
let disk: BetterSqlite3.Database | undefined, diskFailed = false;
let lastPrune = 0;
function cacheDisk() {
  if (diskFailed) return undefined;
  if (!disk) {
    try {
      const directory = path.join(dataDir, "cache");
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const file = path.join(directory, "places-tiles.sqlite");
      disk = new BetterSqlite3(file);
      chmodSync(file, 0o600);
      disk.exec(`PRAGMA auto_vacuum=FULL;
        CREATE TABLE IF NOT EXISTS tiles (
          key TEXT PRIMARY KEY, image BLOB NOT NULL, expires INTEGER NOT NULL, ttl INTEGER NOT NULL,
          staleUntil INTEGER NOT NULL, etag TEXT, modified TEXT, touched INTEGER NOT NULL, size INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS tiles_touched ON tiles(touched);`);
    } catch { disk?.close(); disk = undefined; diskFailed = true; }
  }
  return disk;
}
function prune(db: BetterSqlite3.Database, now: number) {
  if (now - lastPrune > 60 * 60_000) {
    db.prepare("DELETE FROM tiles WHERE touched < ?").run(now - maxIdle);
    lastPrune = now;
  }
  let { size, count } = db.prepare<[], { size: number; count: number }>(
    "SELECT COALESCE(SUM(size),0) AS size, COUNT(*) AS count FROM tiles").get()!;
  while (size > diskLimit || count > 20000) {
    const rows = db.prepare<[], { key: string; size: number }>("SELECT key,size FROM tiles ORDER BY touched LIMIT 64").all();
    if (!rows.length) break;
    const remove = db.prepare("DELETE FROM tiles WHERE key=?");
    for (const row of rows) {
      remove.run(row.key); size -= row.size; count--;
      if (size <= diskLimit && count <= 20000) break;
    }
  }
}
function remember(key: string, entry: Entry) {
  rememberMemory(key, entry);
  try {
    const db = cacheDisk();
    if (!db) return;
    db.transaction(() => {
      db.prepare(`INSERT OR REPLACE INTO tiles(key,image,expires,ttl,staleUntil,etag,modified,touched,size)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(key, entry.image, entry.expires, entry.ttl, entry.staleUntil, entry.etag, entry.modified, Date.now(), entry.image.length);
      prune(db, Date.now());
    })();
  } catch { /* A disk-cache failure must not prevent live maps. */ }
}
function forget(key: string) {
  forgetMemory(key);
  try { cacheDisk()?.prepare("DELETE FROM tiles WHERE key=?").run(key); } catch { /* Best effort. */ }
}
function cached(key: string): Entry | undefined {
  const memory = images.get(key);
  if (memory) { images.delete(key); images.set(key, memory); return memory; }
  try {
    const db = cacheDisk();
    if (!db) return undefined;
    const now = Date.now();
    const entry = db.prepare<[string, number], Entry>(
      "SELECT image,expires,ttl,staleUntil,etag,modified FROM tiles WHERE key=? AND touched>=?").get(key, now - maxIdle);
    if (entry) {
      db.prepare("UPDATE tiles SET touched=? WHERE key=?").run(now, key);
      rememberMemory(key, entry);
    }
    return entry;
  } catch { return undefined; }
}
async function download(key: string, tilePath: string, referer: string, existing?: Entry): Promise<TileResult> {
  try {
    const headers = new Headers({ Accept: "image/png", Referer: referer, "User-Agent": "dacho.me Places/1.0 (+https://dacho.me/support)" });
    if (existing?.etag) headers.set("If-None-Match", existing.etag);
    else if (existing?.modified) headers.set("If-Modified-Since", existing.modified);
    const response = await fetch(`https://tile.openstreetmap.org/${tilePath}.png`, {
      headers, redirect: "error", signal: AbortSignal.timeout(6000),
    });
    const noStore = /\bno-store\b/i.test(response.headers.get("cache-control") ?? "");
    if (response.status === 304 && existing) {
      const next = { ...existing, ...freshness(response.headers, existing),
        etag: response.headers.get("etag") ?? existing.etag, modified: response.headers.get("last-modified") ?? existing.modified };
      if (noStore) { forget(key); return { image: next.image, expires: 0 }; }
      remember(key, next);
      return next;
    }
    if (response.status === 429 || response.status === 503 || response.status === 403) {
      pauseUpstream(response);
      await response.body?.cancel();
      throw new TileBusy(retrySeconds(pausedUntil));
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
    const entry = { image, ...freshness(response.headers), etag: response.headers.get("etag"), modified: response.headers.get("last-modified") };
    if (noStore) { forget(key); return { image, expires: 0 }; }
    remember(key, entry);
    return entry;
  } catch (error) {
    // Serve stale tiles only where the provider explicitly allows stale-if-error.
    if (existing && existing.staleUntil > Date.now()) return { image: existing.image, expires: 0 };
    if (error instanceof TileBusy) throw error;
    // Network errors may include the tile path; keep errors generic.
    throw unavailable();
  }
}
export function readTile(user: string, tile: Tile, referer: string): Promise<TileResult> {
  const tilePath = `${tile.z}/${tile.x}/${tile.y}`;
  // Account-scoped keys prevent shared cache timing from exposing another user's viewports.
  const key = createHmac("sha256", authSecret).update("places-tile-v1\0").update(user).update("\0").update(tilePath).digest("hex");
  const existing = cached(key);
  if (existing && existing.expires > Date.now()) return Promise.resolve(existing);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  try { upstreamSlot(); }
  catch (error) {
    if (existing && existing.staleUntil > Date.now()) return Promise.resolve({ image: existing.image, expires: 0 });
    throw error;
  }
  const fetchTile = download(key, tilePath, referer, existing).finally(() => pending.delete(key));
  pending.set(key, fetchTile);
  return fetchTile;
}
