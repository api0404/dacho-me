import { publicOrigin } from "../../shared/origins.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { latitude, longitude } from "./model.js";

export const placeSearchInput = z.strictObject({
  query: z.string().trim().min(3).max(140),
});
const defaultEndpoint = "https://photon.komoot.io/api/";
const cache = new Map<string, { expires: number; items: Place[] }>();
const feature = z.object({
  geometry: z.object({
    type: z.literal("Point"),
    coordinates: z.tuple([longitude, latitude]),
  }),
  properties: z.record(z.string(), z.unknown()),
});
type Place = { name: string; address: string; lat: number; lon: number };
let requests: number[] = [];
let active = 0;
let pauseUntil = 0;

function endpoint() {
  const configured = process.env.PLACES_GEOCODER_URL ?? defaultEndpoint;
  try {
    const url = new URL(configured);
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.hostname !== "nominatim.openstreetmap.org"
    )
      return url;
  } catch {
    /* Optional endpoint configuration may disable search. */
  }
  throw new HttpError(
    503,
    "Address search is unavailable. You can still select a location on the map.",
  );
}

function normalize(value: unknown): Place[] {
  const result = z
    .object({ features: z.array(z.unknown()).max(24) })
    .safeParse(value);
  if (!result.success)
    throw new HttpError(502, "Address search is temporarily unavailable.");
  const output: Place[] = [];
  for (const entry of result.data.features) {
    const parsed = feature.safeParse(entry);
    if (!parsed.success) continue;
    const {
      properties,
      geometry: {
        coordinates: [lon, lat],
      },
    } = parsed.data;
    const text = (key: string) =>
      typeof properties[key] === "string"
        ? properties[key].trim().slice(0, 100)
        : "";
    const street = [text("street"), text("housenumber")]
      .filter(Boolean)
      .join(" ");
    const city =
      text("city") || text("town") || text("village") || text("locality");
    const postal = [text("postcode"), city].filter(Boolean).join(" ");
    const name =
      text("name") ||
      street ||
      city ||
      text("postcode") ||
      text("state") ||
      text("country");
    if (!name) continue;
    const address =
      [
        ...new Set(
          [street, postal, text("state"), text("country")].filter(Boolean),
        ),
      ]
        .join(", ")
        .slice(0, 400) || name;
    if (!output.some((item) => item.name === name && item.address === address))
      output.push({ name, address, lat, lon });
    if (output.length === 6) break;
  }
  return output;
}

export async function searchPlaces(
  owner: string,
  query: string,
  signal: AbortSignal,
) {
  const url = endpoint();
  const normalized = query.replace(/\s+/gu, " ");
  const key = createHash("sha256")
    .update(JSON.stringify([owner, url.href, normalized]))
    .digest("hex");
  const now = Date.now();
  const existing = cache.get(key);
  if (existing && existing.expires > now) return existing.items;
  requests = requests.filter((time) => time > now - 60_000);
  if (requests.length >= 30 || active >= 4 || pauseUntil > now)
    throw new HttpError(
      429,
      "Address search is busy. Try again shortly or use the map.",
    );
  signal.throwIfAborted();
  requests.push(now);
  active++;
  // Use one broad, fixed Austria bias for everyone. Exact device or map coordinates stay local.
  url.search = new URLSearchParams({
    q: normalized,
    limit: "6",
    lat: "47.6",
    lon: "14.1",
    zoom: "7",
    location_bias_scale: "0.8",
  }).toString();
  try {
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
      redirect: "error",
      headers: {
        Accept: "application/json",
        "User-Agent": `dacho.me Places/1.0 (+${publicOrigin}/support)`,
      },
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (
        response.status === 429 ||
        response.status === 403 ||
        response.status === 503
      ) {
        const retry = response.headers.get("retry-after");
        const delay =
          retry && /^\d+$/.test(retry)
            ? Number(retry) * 1000
            : Date.parse(retry ?? "") - Date.now();
        pauseUntil = Date.now() + Math.max(60_000, delay || 0);
      }
      throw new HttpError(502, "Address search is temporarily unavailable.");
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Missing provider response");
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 128 * 1024) {
        await reader.cancel();
        throw new Error("Provider response exceeded size limit");
      }
      chunks.push(next.value);
    }
    const items = normalize(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    const control = response.headers.get("cache-control") ?? "";
    const maxAge = /(?:^|,)\s*max-age=(\d+)/i.exec(control);
    const expires = Date.parse(response.headers.get("expires") ?? "");
    const ttl = Math.min(
      300_000,
      maxAge
        ? (Number(maxAge[1]) - (Number(response.headers.get("age")) || 0)) *
            1000
        : Number.isFinite(expires)
          ? expires - Date.now()
          : 300_000,
    );
    if (ttl > 0 && !/\b(?:no-cache|no-store|private)\b/i.test(control)) {
      for (const [id, entry] of cache)
        if (entry.expires <= now) cache.delete(id);
      if (cache.size >= 256) cache.delete(cache.keys().next().value!);
      cache.set(key, { items, expires: Date.now() + ttl });
    }
    return items;
  } catch {
    // Network errors may include the URL and manually entered search address.
    throw new HttpError(502, "Address search is temporarily unavailable.");
  } finally {
    active--;
  }
}
