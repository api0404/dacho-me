import { postgresConnection } from "../../shared/postgres.js";
import type { Device } from "./devices.js";
import { regionLimit } from "./model.js";
import { waypointsFor } from "./zones.js";

type Waypoint = Awaited<ReturnType<typeof waypointsFor>>["waypoints"][number];
type WantedWaypoint = {
  desc: string;
  stamp: number;
  lat: number;
  lon: number;
  radius: number;
  obsolete: boolean;
};
async function syncState(device: Device) {
  const { rows } = await postgresConnection().query<WantedWaypoint>(
    'SELECT "desc",stamp::float8 AS stamp,lat,lon,radius,obsolete FROM places.device_waypoints WHERE device_id=$1',
    [device.id],
  );
  return rows;
}

export async function saveWaypointIntent(
  device: Device,
  waypoints: Waypoint[],
) {
  const db = postgresConnection();
  for (const zone of waypoints) {
    await db.query(
      `
      INSERT INTO places.device_waypoints (device_id,"desc",stamp,lat,lon,radius)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(device_id,"desc") DO UPDATE SET lat=excluded.lat,lon=excluded.lon,
      radius=excluded.radius,obsolete=false
    `,
      [device.id, zone.desc, zone.tst, zone.lat, zone.lon, zone.rad],
    );
  }
}

export async function pendingRemovals(device: Device, desired?: Waypoint[]) {
  const names = new Set(
    (desired ?? (await waypointsFor(device.user_id)).waypoints).map(
      (zone) => zone.desc,
    ),
  );
  return (await syncState(device)).filter((zone) => !names.has(zone.desc));
}

export async function removeWaypoints(device: Device, desired: Waypoint[]) {
  const obsolete = (await pendingRemovals(device, desired)).slice(
    0,
    regionLimit,
  );
  await postgresConnection().query(
    'UPDATE places.device_waypoints SET obsolete=true WHERE device_id=$1 AND "desc"=ANY($2::text[])',
    [device.id, obsolete.map((zone) => zone.desc)],
  );
  return obsolete.map((zone) => ({
    _type: "waypoint",
    desc: zone.desc,
    tst: zone.stamp,
    lat: -1_000_000,
    lon: -1_000_000,
    rad: zone.radius,
  }));
}

export async function verifyWaypoints(
  device: Device,
  incoming: { desc: string; lat?: number; lon?: number; rad?: number }[],
  now: number,
) {
  if (!device.sync_enabled || device.sync_requested) return;
  const wanted = await syncState(device);
  if (
    !wanted.length ||
    !wanted.every((zone) => {
      const found = incoming.find((waypoint) => waypoint.desc === zone.desc);
      return zone.obsolete
        ? !found
        : found?.lat !== undefined &&
            found.lon !== undefined &&
            Math.abs(found.lat - zone.lat) < 0.00001 &&
            Math.abs(found.lon - zone.lon) < 0.00001 &&
            found.rad === zone.radius;
    })
  )
    return;
  const db = postgresConnection();
  await db.query(
    "DELETE FROM places.device_waypoints WHERE device_id=$1 AND obsolete",
    [device.id],
  );
  await db.query("UPDATE places.devices SET sync_verified=$1 WHERE id=$2", [
    new Date(now),
    device.id,
  ]);
}
