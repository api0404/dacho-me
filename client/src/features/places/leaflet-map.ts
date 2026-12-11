import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./leaflet-map.css";
import { streetTile } from "./street-tiles";
import type { Bounds, Coordinate } from "./model";

export const austria: Coordinate = { lat: 47.6, lon: 14.1 };
export const wrapLongitude = (lon: number) =>
  ((((lon + 180) % 360) + 360) % 360) - 180;
export const nearLongitude = (lon: number, anchor: number) =>
  anchor + wrapLongitude(lon - anchor);
export const latLng = (
  { lat, lon }: Coordinate,
  anchor?: number,
): L.LatLngTuple => [
  lat,
  anchor === undefined ? lon : nearLongitude(lon, anchor),
];
export const toPoint = ({ lat, lng }: L.LatLng): Coordinate => ({
  lat,
  lon: wrapLongitude(lng),
});
export function privateMap(
  node: HTMLElement,
  initial: Coordinate,
  zoom: number,
) {
  node.dataset.appNavigation = "ignore";
  const map = L.map(node, {
    minZoom: 3,
    maxZoom: 19,
    scrollWheelZoom: true,
    zoomAnimation: true,
    worldCopyJump: true,
  }).setView(latLng(initial), zoom, { animate: false });
  map.attributionControl.setPrefix(false);
  L.control.scale({ imperial: false, maxWidth: 90 }).addTo(map);
  return map;
}
export function viewportBounds(map: L.Map): Bounds {
  const bounds = map.getBounds();
  const west = bounds.getWest(),
    east = bounds.getEast();
  return {
    south: Math.max(-90, bounds.getSouth()),
    north: Math.min(90, bounds.getNorth()),
    west: east - west >= 360 ? -180 : wrapLongitude(west),
    east: east - west >= 360 ? 180 : wrapLongitude(east),
  };
}

// Both maps use the same authenticated, same-origin tile proxy. Limit concurrent
// requests, abort unloaded tiles, and keep only a bounded client memory cache.
export function privateStreetLayer(map: L.Map, onError: () => void) {
  type Tile = {
    image: HTMLImageElement;
    coords: L.Coords;
    done: L.DoneCallback;
    controller: AbortController;
    url?: string;
  };
  const tiles = new Map<HTMLElement, Tile>();
  const queue: Tile[] = [];
  let active = 0,
    disposed = false;
  function discard(image: HTMLElement) {
    const tile = tiles.get(image);
    if (!tile) return;
    tile.controller.abort();
    tile.image.onload = tile.image.onerror = null;
    if (tile.url) URL.revokeObjectURL(tile.url);
    tiles.delete(image);
  }
  function pump() {
    while (!disposed && active < 6 && queue.length) {
      const tile = queue.shift()!;
      if (tile.controller.signal.aborted) continue;
      active++;
      const finish = (error?: Error) => {
        if (tile.controller.signal.aborted) return;
        if (error) onError();
        tile.done(error, tile.image);
      };
      void streetTile(tile.coords, tile.controller.signal)
        .then(
          (blob) => {
            if (tile.controller.signal.aborted) return;
            tile.url = URL.createObjectURL(blob);
            tile.image.onload = () => finish();
            tile.image.onerror = () => finish(new Error("Tile unavailable"));
            tile.image.src = tile.url;
          },
          () => finish(new Error("Tile unavailable")),
        )
        .finally(() => {
          active--;
          pump();
        });
    }
  }
  class StreetLayer extends L.GridLayer {
    protected override createTile(coords: L.Coords, done: L.DoneCallback) {
      const image = document.createElement("img");
      image.alt = "";
      const tile: Tile = {
        image,
        coords,
        done,
        controller: new AbortController(),
      };
      tiles.set(image, tile);
      queue.push(tile);
      pump();
      return image;
    }
  }
  const layer = new StreetLayer({
    maxNativeZoom: 19,
    keepBuffer: 2,
    updateWhenIdle: true,
    updateWhenZooming: false,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
    className: "private-street-layer",
  })
    .on("tileunload", (event: L.TileEvent) => discard(event.tile))
    .addTo(map);
  return {
    remove() {
      disposed = true;
      layer.remove();
      for (const tile of tiles.keys()) discard(tile);
      queue.length = 0;
    },
  };
}
