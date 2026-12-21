import { readFileSync } from "node:fs";

type Point = [number, number];
type Polygon = Point[][];
type Area = {
  id: string;
  name: string;
  state?: string;
  country: string;
};
type Entry = {
  area: Area;
  polygon: Polygon;
  bounds: [number, number, number, number];
};
const states = [
  "",
  "Burgenland",
  "Carinthia",
  "Lower Austria",
  "Upper Austria",
  "Salzburg",
  "Styria",
  "Tyrol",
  "Vorarlberg",
  "Vienna",
];
const cell = 0.1;
function contains(ring: Point[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i],
      [c, d] = ring[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a)
      inside = !inside;
  }
  return inside;
}
function polygon(value: unknown): Polygon | undefined {
  if (!Array.isArray(value) || !value.length) return;
  const rings: Polygon = [];
  for (const ring of value) {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const points: Point[] = [];
    for (const p of ring) {
      if (
        !Array.isArray(p) ||
        typeof p[0] !== "number" ||
        typeof p[1] !== "number" ||
        !Number.isFinite(p[0]) ||
        !Number.isFinite(p[1]) ||
        Math.abs(p[0]) > 180 ||
        Math.abs(p[1]) > 90
      )
        return;
      points.push([p[0], p[1]]);
    }
    rings.push(points);
  }
  return rings;
}
export function municipalityIndex(raw: unknown) {
  const cells = new Map<string, Entry[]>();
  if (
    !raw ||
    typeof raw !== "object" ||
    !("features" in raw) ||
    !Array.isArray(raw.features)
  )
    throw new Error("Expected a GeoJSON FeatureCollection");
  let count = 0;
  for (const feature of raw.features) {
    const p = feature?.properties,
      g = feature?.geometry;
    if (!p || !g) continue;
    const id = String(p.id ?? p.iso ?? p.g_id ?? p.GKZ ?? "");
    const name = p.name ?? p.g_name ?? p.G_NAME ?? p.GEM_NAME;
    if (!id || typeof name !== "string" || !name.trim()) continue;
    // The Austrian 2021 dataset contains overlapping Vienna districts.
    if (/^9\d{4}$/.test(id) && id !== "90001") continue;
    const area: Area = {
      id,
      name,
      country: typeof p.country === "string" ? p.country : "Austria",
      state: typeof p.state === "string" ? p.state : states[Number(id[0])],
    };
    const parts =
      g.type === "Polygon"
        ? [g.coordinates]
        : g.type === "MultiPolygon"
          ? g.coordinates
          : [];
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      const shape = polygon(part);
      if (!shape) continue;
      const bounds: Entry["bounds"] = [180, 90, -180, -90];
      for (const [x, y] of shape[0]) {
        bounds[0] = Math.min(bounds[0], x);
        bounds[1] = Math.min(bounds[1], y);
        bounds[2] = Math.max(bounds[2], x);
        bounds[3] = Math.max(bounds[3], y);
      }
      const [w, s, e, n] = bounds.map((v) => Math.floor(v / cell));
      if ((e - w + 1) * (n - s + 1) > 10000) continue;
      const entry = { area, polygon: shape, bounds };
      for (let x = w; x <= e; x++)
        for (let y = s; y <= n; y++) {
          const key = x + ":" + y;
          const list = cells.get(key) ?? [];
          list.push(entry);
          cells.set(key, list);
        }
      count++;
    }
  }
  if (!count) throw new Error("No usable municipality polygons");
  return (lat: number, lon: number): Area | undefined => {
    const matches = (
      cells.get(Math.floor(lon / cell) + ":" + Math.floor(lat / cell)) ?? []
    ).filter(
      ({ polygon: rings, bounds: [w, s, e, n] }) =>
        lon >= w &&
        lon <= e &&
        lat >= s &&
        lat <= n &&
        contains(rings[0], lon, lat) &&
        !rings.slice(1).some((r) => contains(r, lon, lat)),
    );
    const first = matches[0]?.area;
    return first && matches.every((m) => m.area.id === first.id)
      ? first
      : undefined;
  };
}
export type MunicipalityLookup = ReturnType<typeof municipalityIndex>;
let loaded: MunicipalityLookup | undefined;
let attempted = false;
export function localMunicipality(lat: number, lon: number) {
  if (!attempted) {
    attempted = true;
    try {
      const file =
        process.env.PLACES_MUNICIPALITIES_FILE ??
        "/var/lib/dacho-me/places-municipalities.geojson";
      loaded = municipalityIndex(JSON.parse(readFileSync(file, "utf8")));
    } catch (error) {
      if (
        process.env.PLACES_MUNICIPALITIES_FILE ||
        (error as NodeJS.ErrnoException).code !== "ENOENT"
      )
        console.warn(
          "Places municipality dataset unavailable; geographic names disabled.",
        );
    }
  }
  return loaded?.(lat, lon);
}
export type { Area };
