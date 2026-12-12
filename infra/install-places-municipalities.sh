#!/usr/bin/env bash
set -euo pipefail

# Source: Statistics Austria open data, CC BY 4.0, municipalities 2026-01-01.
# Run as a normal user with sudo access. Only the final installation needs root.
url='https://www.statistik.gv.at/gs-open/GEODATA/ows?service=WFS&version=1.0.0&request=GetFeature&typeName=GEODATA:STATISTIK_AUSTRIA_GEM_20260101&outputFormat=SHAPE-ZIP&format_options=CHARSET:UTF-8'
target='/var/lib/dacho-me/places-municipalities.geojson'

for command in curl unzip ogr2ogr python3 sudo; do
  if ! command -v "$command" >/dev/null; then
    echo "Missing dependency: $command. Install curl unzip gdal-bin python3 sudo." >&2
    exit 1
  fi
done
sudo -v
sudo test -d "$(dirname "$target")" || {
  echo "Expected dacho.me data directory does not exist." >&2
  exit 1
}
work="$(mktemp -d)"
stage=''
cleanup() {
  rm -rf -- "$work"
  if [[ -n "$stage" ]]; then sudo rm -f -- "$stage"; fi
}
trap cleanup EXIT

echo "Downloading Statistics Austria municipality boundaries (2026-01-01)..."
curl --fail --location --silent --show-error --retry 3 \
  --proto '=https' --proto-redir '=https' --max-time 300 \
  --max-filesize 268435456 --output "$work/municipalities.zip" "$url"
mkdir "$work/shapes"
unzip -q "$work/municipalities.zip" -d "$work/shapes"
mapfile -d '' shapes < <(find "$work/shapes" -type f -iname '*.shp' -print0)
if [[ "${#shapes[@]}" -ne 1 ]]; then
  echo "Expected exactly one municipality shapefile." >&2
  exit 1
fi

echo "Converting to WGS84 GeoJSON..."
# The official source is in EPSG:31287 (metres). Simplify by 10 m in the source
# CRS to limit memory, retaining the polygon geometry needed for city labels.
ogr2ogr -f GeoJSON -t_srs EPSG:4326 -simplify 10 \
  -lco RFC7946=YES -lco COORDINATE_PRECISION=6 \
  "$work/converted.json" "${shapes[0]}"

python3 - "$work/converted.json" "$work/validated.json" <<'PY'
import json
import math
import re
import sys

with open(sys.argv[1], encoding="utf-8") as file:
    source = json.load(file)
if source.get("type") != "FeatureCollection":
    raise SystemExit("Expected GeoJSON FeatureCollection")
features = []
ids = set()
for feature in source["features"]:
    properties = {key.lower(): value for key, value in feature["properties"].items()}
    code = str(properties.get("id", "")).strip()
    name = properties.get("name")
    if not re.fullmatch(r"[1-9]\d{4}", code) or not isinstance(name, str) or not name.strip():
        raise SystemExit("Invalid municipality ID or name")
    if code.startswith("9"):
        if name.strip().casefold() not in ("wien", "vienna"):
            raise SystemExit("Expected municipality-level Vienna, not districts")
        code = "90001"
    if code in ids:
        raise SystemExit("Duplicate municipality ID: " + code)
    ids.add(code)
    geometry = feature.get("geometry") or {}
    kind = geometry.get("type")
    coordinates = geometry.get("coordinates")
    polygons = [coordinates] if kind == "Polygon" else coordinates if kind == "MultiPolygon" else None
    if not polygons:
        raise SystemExit("Missing polygon for " + code)
    for polygon in polygons:
        if not polygon:
            raise SystemExit("Empty polygon for " + code)
        for ring in polygon:
            if len(ring) < 4 or ring[0] != ring[-1]:
                raise SystemExit("Invalid ring for " + code)
            for x, y, *_ in ring:
                if not (math.isfinite(x) and math.isfinite(y) and 9 <= x <= 18 and 46 <= y <= 50):
                    raise SystemExit("Coordinates outside expected Austrian WGS84 bounds")
    features.append({
        "type": "Feature",
        "properties": {"id": code, "name": name.strip(), "country": "Austria"},
        "geometry": geometry,
    })

if not 2000 <= len(features) <= 2200 or not {"40101", "90001", "40201"}.issubset(ids):
    raise SystemExit("Incomplete or unexpected Austrian municipality dataset")

def inside_ring(ring, lon, lat):
    inside = False
    for a, b in zip(ring, ring[1:]):
        if (a[1] > lat) != (b[1] > lat):
            if lon < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]:
                inside = not inside
    return inside

def lookup(lon, lat):
    matches = set()
    for feature in features:
        geometry = feature["geometry"]
        polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
        for polygon in polygons:
            if inside_ring(polygon[0], lon, lat) and not any(inside_ring(r, lon, lat) for r in polygon[1:]):
                matches.add(feature["properties"]["id"])
    return matches

for lon, lat, code in [(14.286, 48.306, "40101"), (16.373, 48.208, "90001"), (14.421, 48.042, "40201")]:
    if lookup(lon, lat) != {code}:
        raise SystemExit("City-centre geometry smoke check failed: " + code)

with open(sys.argv[2], "w", encoding="utf-8") as file:
    json.dump({
        "type": "FeatureCollection",
        "attribution": "Statistics Austria - data.statistik.gv.at, CC BY 4.0; simplified by 10 m",
        "sourceDate": "2026-01-01",
        "features": features,
    }, file, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
print(f"Validated {len(features)} municipality features and three city-centre lookups.")
PY

echo "Installing validated data atomically..."
stage="$(sudo mktemp "$(dirname "$target")/.places-municipalities.XXXXXXXX")"
sudo install -o root -g root -m 0644 "$work/validated.json" "$stage"
sudo -u dacho test -r "$stage"
sudo mv -fT -- "$stage" "$target"
stage=''
echo "Installed $target"
echo "Restart dacho-me after deploying the geographic-segments feature:"
echo "  sudo systemctl restart dacho-me.service"
