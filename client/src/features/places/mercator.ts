export const maxLatitude = 85.0511287798066;
const rad = Math.PI / 180;
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180;
export const northing = (lat: number) => Math.asinh(Math.tan(clamp(lat, -maxLatitude, maxLatitude) * rad)) / rad;
export const latitudeAt = (north: number) => Math.atan(Math.sinh(clamp(north, -180, 180) * rad)) / rad;

export function tilesInView(lon: number, north: number, scale: number, width: number, height: number) {
  const z = clamp(Math.round(Math.log2(360 * scale / 256)), 0, 19);
  const count = 2 ** z;
  const size = 360 * scale / count;
  const offsetX = width / 2 - (lon + 180) * scale;
  const offsetY = height / 2 - (180 - north) * scale;
  const tiles = [];
  for (let column = Math.floor(-offsetX / size); column < (width - offsetX) / size; column++) {
    const x = ((column % count) + count) % count;
    for (let y = Math.max(0, Math.floor(-offsetY / size)); y < Math.min(count, (height - offsetY) / size); y++) {
      tiles.push({ z, x, y, id: `${z}/${x}/${y}`, key: `${z}/${column}/${y}`, left: offsetX + column * size, top: offsetY + y * size, size });
    }
  }
  return tiles;
}
