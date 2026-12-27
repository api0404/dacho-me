import { accountTimezone } from "../../shared/account-calendar.js";
import { createHash } from "node:crypto";
import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { modulesFor } from "../identity/modules.js";
import {
  dayMs,
  defaultReconstruction,
  type Reconstruction,
  type Event,
  type Payload,
} from "./model.js";

import { devicesFor, requireDevice, type Device } from "./devices.js";
import { changePlaces } from "./transactions.js";
import {
  removeWaypoints,
  saveWaypointIntent,
  verifyWaypoints,
} from "./waypoint-sync.js";
import { categoriesFor, waypointsFor, zonesFor } from "./zones.js";

export {
  authenticateDevice,
  changeSync,
  createDevice,
  devicesFor,
  deviceSources,
  revokeDevice,
  rotateDevice,
  updateDeviceSource,
} from "./devices.js";
export {
  addCategory,
  removeCategory,
  renameCategory,
  categoriesFor,
  ownCategoriesFor,
  deleteZone,
  saveZone,
  waypointsFor,
  zonesFor,
} from "./zones.js";

type Settings = {
  timezone: string;
  retentionDays: number | null;
  streetMap: boolean;
  reconstruction: Reconstruction;
};
const millis = (column: string) =>
  `(extract(epoch from ${column}) * 1000)::float8`;
const stamp = (value: number) => new Date(value);
export async function settingsFor(user: string): Promise<Settings> {
  const {
    rows: [row],
  } = await postgresConnection().query<
    Omit<Settings, "reconstruction"> & {
      bridge_minutes: number;
      ongoing_minutes: number;
      geofence_hours: number;
    }
  >(
    `
    SELECT timezone,retention_days AS "retentionDays",street_map AS "streetMap",bridge_minutes,ongoing_minutes,geofence_hours
    FROM places.settings WHERE user_id=$1
  `,
    [user],
  );
  if (row)
    return {
      timezone: await accountTimezone(user),
      retentionDays: row.retentionDays,
      streetMap: row.streetMap,
      reconstruction: {
        bridgeMinutes: row.bridge_minutes,
        ongoingMinutes: row.ongoing_minutes,
        geofenceHours: row.geofence_hours,
      },
    };
  const enabled = await postgresConnection().query(
    `
    SELECT 1 FROM identity."user" u JOIN places.defaults d ON d.id=1
    WHERE u.id=$1 AND u."createdAt">=d.street_map_since
  `,
    [user],
  );
  return {
    timezone: await accountTimezone(user),
    retentionDays: null,
    streetMap: !!enabled.rowCount,
    reconstruction: { ...defaultReconstruction },
  };
}

export function saveSettings(
  user: string,
  input: Omit<Settings, "timezone" | "streetMap" | "reconstruction"> & {
    timezone?: string;
    streetMap?: boolean;
    reconstruction?: Reconstruction;
  },
) {
  return changePlaces(user, async () => {
    const prior = await settingsFor(user);
    const reconstruction = input.reconstruction ?? prior.reconstruction;
    await postgresConnection().query(
      `
      INSERT INTO places.settings (user_id,timezone,retention_days,street_map,bridge_minutes,ongoing_minutes,geofence_hours)
      VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_id) DO UPDATE SET timezone=excluded.timezone,
      retention_days=excluded.retention_days,street_map=excluded.street_map,bridge_minutes=excluded.bridge_minutes,
      ongoing_minutes=excluded.ongoing_minutes,geofence_hours=excluded.geofence_hours
    `,
      [
        user,
        prior.timezone,
        input.retentionDays,
        input.streetMap ?? prior.streetMap,
        reconstruction.bridgeMinutes,
        reconstruction.ongoingMinutes,
        reconstruction.geofenceHours,
      ],
    );
    if (input.retentionDays !== null)
      await deleteHistory(user, 0, Date.now() - input.retentionDays * dayMs);
    return settingsFor(user);
  });
}

export function ingest(authenticated: Device, body: Payload, now = Date.now()) {
  const user = authenticated.user_id;
  return changePlaces(user, async () => {
    const db = postgresConnection();
    const device = await requireDevice(user, authenticated.id);
    if (
      device.revoked_at ||
      device.credential_hash !== authenticated.credential_hash ||
      !(await modulesFor(user)).places
    )
      throw new HttpError(401, "Device credentials changed.");
    const retention = (await settingsFor(user)).retentionDays;
    let received = false;
    async function record(
      event: Partial<Event> & Pick<Event, "kind" | "stamp">,
    ) {
      if (event.stamp > now + 5 * 60_000)
        throw new HttpError(400, "Measurement is dated in the future.");
      if (event.kind !== "waypoint") received = true;
      if (retention !== null && event.stamp < now - retention * dayMs) return;
      const digest =
        event.kind === "location"
          ? [event.kind, event.stamp, event.lat, event.lon]
          : event.kind === "transition"
            ? [
                event.kind,
                event.stamp,
                event.waypoint_stamp,
                event.region,
                event.region_id,
                event.transition,
              ]
            : event;
      const fingerprint = createHash("sha256")
        .update(JSON.stringify(digest))
        .digest("hex");
      await db.query(
        `
        INSERT INTO places.events (user_id,device_id,fingerprint,kind,stamp,received,lat,lon,accuracy,
          vertical_accuracy,altitude,velocity,battery,charging,motion,trigger,region,waypoint_stamp,region_id,regions,transition,radius)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22
        WHERE NOT EXISTS (SELECT 1 FROM places.deleted_ranges WHERE user_id=$1 AND start<=$5 AND "end">$5)
        ON CONFLICT(device_id,fingerprint) DO NOTHING
      `,
        [
          user,
          device.id,
          fingerprint,
          event.kind,
          stamp(event.stamp),
          stamp(now),
          event.lat,
          event.lon,
          event.accuracy,
          event.vertical_accuracy,
          event.altitude,
          event.velocity,
          event.battery,
          event.charging,
          event.motion,
          event.trigger,
          event.region,
          event.waypoint_stamp,
          event.region_id,
          event.regions,
          event.transition,
          event.radius,
        ],
      );
    }
    for (const msg of Array.isArray(body) ? body : [body]) {
      if (msg._type === "waypoint" || msg._type === "waypoints") {
        if (msg._type === "waypoints")
          await verifyWaypoints(device, msg.waypoints, now);
        for (const w of msg._type === "waypoint" ? [msg] : msg.waypoints) {
          await record({
            kind: "waypoint",
            stamp: w.tst * 1000,
            waypoint_stamp: w.tst,
            region: w.desc,
            region_id: w.rid ?? null,
            lat: w.lat ?? null,
            lon: w.lon ?? null,
            radius: w.rad ?? null,
          });
        }
      } else if (msg._type === "location" || msg._type === "transition") {
        await record({
          kind: msg._type,
          stamp: msg.tst * 1000,
          lat: msg.lat ?? null,
          lon: msg.lon ?? null,
          accuracy: msg.acc !== undefined && msg.acc >= 0 ? msg.acc : null,
          vertical_accuracy:
            msg.vac !== undefined && msg.vac >= 0 ? msg.vac : null,
          altitude: msg.alt ?? null,
          velocity: msg.vel !== undefined && msg.vel >= 0 ? msg.vel : null,
          battery: msg.batt !== undefined && msg.batt >= 0 ? msg.batt : null,
          charging: msg.bs ?? null,
          motion:
            msg.motionactivities === undefined
              ? null
              : JSON.stringify(msg.motionactivities),
          trigger: msg.t ?? null,
          regions:
            msg.inregions || msg.inrids
              ? JSON.stringify({
                  names: msg.inregions ?? [],
                  ids: msg.inrids ?? [],
                })
              : null,
          ...(msg._type === "transition" && {
            region: msg.desc ?? null,
            waypoint_stamp: msg.wtst ?? null,
            region_id: msg.rid ?? null,
            transition: msg.event,
          }),
        });
      }
    }
    await db.query(
      "UPDATE places.devices SET last_received=$1 WHERE id=$2 AND user_id=$3",
      [stamp(now), device.id, user],
    );
    if (!received || !device.sync_enabled || !device.sync_requested) return [];
    const waypoints = await waypointsFor(user);
    await saveWaypointIntent(device, waypoints.waypoints);
    if (device.sync_remove)
      waypoints.waypoints.unshift(
        ...(await removeWaypoints(device, waypoints.waypoints)),
      );
    await db.query(
      `
      UPDATE places.devices SET sync_requested=NULL,sync_remove=false,sync_sent=coalesce($1,sync_sent),
        sync_verified=NULL WHERE id=$2 AND user_id=$3
    `,
      [waypoints.waypoints.length ? stamp(now) : null, device.id, user],
    );
    return waypoints.waypoints.length
      ? [{ _type: "cmd", action: "setWaypoints", waypoints }]
      : [];
  });
}

export function deleteHistory(user: string, start: number, end?: number) {
  return changePlaces(user, async () => {
    const db = postgresConnection();
    if (end === undefined) {
      const {
        rows: [latest],
      } = await db.query<{ last: Date | null }>(
        "SELECT MAX(stamp) AS last FROM places.events WHERE user_id=$1",
        [user],
      );
      end = Math.max(latest!.last?.getTime() ?? 0, Date.now()) + 1;
    }
    if (end <= start) return 0;
    const values = [user, stamp(start), stamp(end)];
    const { rowCount } = await db.query(
      "DELETE FROM places.events WHERE user_id=$1 AND stamp>=$2 AND stamp<$3",
      values,
    );
    await db.query(
      `
      WITH merged_ranges AS (
        DELETE FROM places.deleted_ranges WHERE user_id=$1 AND start<=$3 AND "end">=$2 RETURNING start,"end"
      )
      INSERT INTO places.deleted_ranges (user_id,start,"end")
      SELECT $1,least($2,MIN(start)),greatest($3,MAX("end")) FROM merged_ranges
    `,
      values,
    );
    return rowCount;
  });
}

export async function pruneHistory(now = Date.now()) {
  const { rows } = await postgresConnection().query<{
    user_id: string;
    retention_days: number;
  }>(
    "SELECT user_id,retention_days FROM places.settings WHERE retention_days IS NOT NULL",
  );
  for (const row of rows)
    await deleteHistory(row.user_id, 0, now - row.retention_days * dayMs);
}

export const eventFields =
  "id,provider,device_id,kind,stamp,received,lat,lon,accuracy,vertical_accuracy,altitude,velocity,battery,charging,motion,trigger,region,waypoint_stamp,region_id,regions,transition,radius";
const exportsByColumn: Partial<Record<string, string>> = {
  id: "id::float8 AS id",
  stamp: millis("stamp") + " AS stamp",
  received: millis("received") + " AS received",
  waypoint_stamp: "waypoint_stamp::float8 AS waypoint_stamp",
};
export const eventProjection = eventFields
  .split(",")
  .map((field) => exportsByColumn[field] ?? field)
  .join(",");

export async function* exportHistory(user: string, csv: boolean) {
  const fields = eventFields.split(",");
  const encode = (raw: unknown) => {
    if (raw === null) return "";
    const value =
      typeof raw === "string" && /^\s*[=+@-]/.test(raw)
        ? "'" + raw
        : String(raw);
    return '"' + value.replaceAll('"', '""') + '"';
  };
  const db = postgresConnection();
  const {
    rows: [{ last }],
  } = await db.query<{ last: string | null }>(
    "SELECT MAX(id) AS last FROM places.events WHERE user_id=$1",
    [user],
  );
  if (csv) yield fields.join(",") + "\r\n";
  else {
    const [settings, zones, categories, devices] = await Promise.all([
      settingsFor(user),
      zonesFor(user),
      categoriesFor(user),
      devicesFor(user),
    ]);
    yield (
      JSON.stringify({ settings, zones, categories, devices }).slice(0, -1) +
      ',"events":['
    );
  }
  let cursor = 0;
  while (cursor < Number(last)) {
    const { rows } = await db.query<Record<string, unknown> & { id: number }>(
      `
      SELECT ${eventProjection} FROM places.events WHERE user_id=$1 AND id>$2 AND id<=$3 ORDER BY places.events.id LIMIT 1000
    `,
      [user, cursor, last],
    );
    if (!rows.length) break;
    const chunk = rows.map((row) =>
      csv
        ? fields.map((key) => encode(row[key])).join(",") + "\r\n"
        : JSON.stringify(row),
    );
    yield csv ? chunk.join("") : (cursor ? "," : "") + chunk.join(",");
    cursor = rows.at(-1)!.id;
  }
  if (!csv) yield "]}";
}
