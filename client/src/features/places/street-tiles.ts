export async function streetTile({ x, y, z }: { x: number; y: number; z: number }, signal: AbortSignal) {
  const response = await fetch("/api/places/map-tiles", {
    method: "POST", cache: "no-store", credentials: "same-origin", signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ z, x, y }),
  });
  if (!response.ok) throw new Error("Tile unavailable.");
  return response.blob();
}
