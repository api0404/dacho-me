import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { authSecret } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { defaultActivityZone, activityZone } from "../activity/model.js";
import { modulesFor } from "../identity/modules.js";
import {
  categories,
  dayMs,
  endpoint,
  regionLimit,
  defaultReconstruction,
  type Reconstruction,
  type SourceInput,
  type Event,
  type Payload,
  type Zone,
  type ZoneInput,
} from "./model.js";

type Device = {
  id: string;
  user_id: string;
  name: string;
  credential_hash: string;
  tracker: string;
  created_at: Date;
  revoked_at: Date | null;
  last_received: Date | null;
  source_kind: SourceInput["sourceKind"];
  linked_device_id: string | null;
  sync_enabled: boolean;
  sync_requested: Date | null;
  sync_sent: Date | null;
  sync_remove: boolean;
  sync_verified: Date | null;
};
type Settings = {
  timezone: string;
  retentionDays: number | null;
  streetMap: boolean;
  reconstruction: Reconstruction;
};
const millis = (column: string) =>
  `(extract(epoch from ${column}) * 1000)::float8`;
const stamp = (value: number) => new Date(value);
const credentialHash = (value: string) =>
  createHmac("sha256", authSecret)
    .update("places device v1\0" + value)
    .digest("hex");

async function changePlaces<T>(user: string, operation: () => Promise<T>) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      "places:" + user,
    ]);
    return operation();
  });
}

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
      timezone: row.timezone,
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
    timezone: defaultActivityZone,
    retentionDays: null,
    streetMap: !!enabled.rowCount,
    reconstruction: { ...defaultReconstruction },
  };
}

export function saveSettings(
  user: string,
  input: Omit<Settings, "streetMap" | "reconstruction"> & {
    streetMap?: boolean;
    reconstruction?: Reconstruction;
  },
) {
  const timezone = activityZone(input.timezone);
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
        timezone,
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

async function accountDevices(user: string) {
  return (
    await postgresConnection().query<Device>(
      "SELECT * FROM places.devices WHERE user_id=$1 ORDER BY created_at,id",
      [user],
    )
  ).rows;
}

async function requireDevice(user: string, id: string) {
  const {
    rows: [device],
  } = await postgresConnection().query<Device>(
    "SELECT * FROM places.devices WHERE user_id=$1 AND id=$2",
    [user, id],
  );
  if (!device) throw new HttpError(404, "Device unavailable.");
  return device;
}

async function deviceStatus(device: Device) {
  const {
    id,
    user_id,
    name,
    tracker,
    created_at,
    revoked_at,
    last_received,
    sync_enabled,
    sync_requested,
    sync_sent,
    sync_verified,
  } = device;
  const db = postgresConnection();
  const [
    {
      rows: [location],
    },
    {
      rows: [battery],
    },
    removals,
  ] = await Promise.all([
    db.query<
      Pick<
        Event,
        "id" | "stamp" | "lat" | "lon" | "accuracy" | "battery" | "charging"
      >
    >(
      `
      SELECT id::float8 AS id,${millis("stamp")} AS stamp,lat,lon,accuracy,battery,charging FROM places.events
      WHERE user_id=$1 AND device_id=$2 AND kind='location' ORDER BY places.events.stamp DESC,id DESC LIMIT 1
    `,
      [user_id, id],
    ),
    db.query<Pick<Event, "battery" | "charging">>(
      `
      SELECT battery,charging FROM places.events WHERE user_id=$1 AND device_id=$2 AND kind IN ('location','transition')
      AND battery IS NOT NULL ORDER BY stamp DESC,id DESC LIMIT 1
    `,
      [user_id, id],
    ),
    sync_enabled ? pendingRemovals(device) : [],
  ]);
  return {
    id,
    name,
    tracker,
    sourceKind: device.source_kind,
    linkedDeviceId: device.linked_device_id,
    createdAt: created_at.getTime(),
    revokedAt: revoked_at?.getTime() ?? null,
    lastReceived: last_received?.getTime() ?? null,
    lastLocation: location ?? null,
    battery: battery ?? null,
    syncEnabled: sync_enabled,
    syncRequested: sync_requested?.getTime() ?? null,
    syncSent: sync_sent?.getTime() ?? null,
    syncVerified: sync_verified?.getTime() ?? null,
    syncRemovals: removals.length,
    status: revoked_at
      ? "Revoked"
      : !location || !last_received
        ? "Waiting for location"
        : Date.now() - last_received.getTime() > dayMs
          ? "No recent reports"
          : "Reporting",
  };
}

export async function devicesFor(user: string) {
  return Promise.all((await accountDevices(user)).map(deviceStatus));
}

export async function deviceSources(user: string) {
  return (await accountDevices(user)).map(
    ({ id, source_kind, linked_device_id }) => ({
      id,
      sourceKind: source_kind,
      linkedDeviceId: linked_device_id,
    }),
  );
}

async function credentials(
  device: Device,
  password: string,
  detailed: boolean,
) {
  const configuration = {
    _type: "configuration",
    mode: 3,
    url: endpoint,
    auth: true,
    username: device.id,
    password,
    deviceId: device.id,
    tid: device.tracker,
    monitoring: detailed ? 2 : 1,
    tls: true,
    allowinvalidcerts: false,
    allowRemoteLocation: false,
    remoteConfiguration: false,
    cmd: device.sync_enabled,
    ...(device.sync_enabled
      ? { waypoints: (await waypointsFor(device.user_id)).waypoints }
      : {}),
  };
  return { device: await deviceStatus(device), configuration };
}

async function validateSource(user: string, input: SourceInput, id?: string) {
  if (input.sourceKind === "owntracks" && input.linkedDeviceId !== null)
    throw new HttpError(
      400,
      "Only a shortcut can link to an OwnTracks device.",
    );
  if (input.linkedDeviceId) {
    if (input.linkedDeviceId === id)
      throw new HttpError(400, "A device cannot link to itself.");
    const parent = await requireDevice(user, input.linkedDeviceId);
    if (parent.source_kind !== "owntracks" || parent.revoked_at)
      throw new HttpError(400, "Select an active OwnTracks device.");
  }
  if (
    id &&
    input.sourceKind === "shortcut" &&
    (await accountDevices(user)).some(
      (device) => device.linked_device_id === id,
    )
  )
    throw new HttpError(
      409,
      "Unlink dependent shortcuts before changing this device type.",
    );
}

export function updateDeviceSource(
  user: string,
  id: string,
  input: SourceInput,
) {
  return changePlaces(user, async () => {
    await requireDevice(user, id);
    await validateSource(user, input, id);
    const shortcut = input.sourceKind === "shortcut";
    const {
      rows: [device],
    } = await postgresConnection().query<Device>(
      `
      UPDATE places.devices SET source_kind=$1,linked_device_id=$2,
      sync_enabled=(NOT $3::boolean AND sync_enabled),sync_requested=CASE WHEN $3 THEN NULL ELSE sync_requested END,
      sync_remove=(NOT $3 AND sync_remove) WHERE user_id=$4 AND id=$5 RETURNING *
    `,
      [input.sourceKind, input.linkedDeviceId, shortcut, user, id],
    );
    return deviceStatus(device!);
  });
}

export function createDevice(
  user: string,
  input: {
    name: string;
    tracker: string;
    timezone?: string;
    sync: boolean;
  } & SourceInput,
  detailed: boolean,
) {
  return changePlaces(user, async () => {
    const db = postgresConnection();
    if (
      (await accountDevices(user)).filter((device) => !device.revoked_at)
        .length >= 12
    )
      throw new HttpError(409, "Revoke a device before connecting another.");
    if (
      input.timezone &&
      !(
        await db.query("SELECT 1 FROM places.settings WHERE user_id=$1", [user])
      ).rowCount
    )
      await saveSettings(user, {
        timezone: input.timezone,
        retentionDays: null,
      });
    await validateSource(user, input);
    const id = randomUUID();
    const password = randomBytes(32).toString("base64url");
    const sync = input.sourceKind === "owntracks" && input.sync;
    const {
      rows: [device],
    } = await db.query<Device>(
      `
      INSERT INTO places.devices (id,user_id,name,credential_hash,tracker,created_at,sync_enabled,source_kind,linked_device_id)
      VALUES ($1,$2,$3,$4,$5,CURRENT_TIMESTAMP,$6,$7,$8) RETURNING *
    `,
      [
        id,
        user,
        input.name,
        credentialHash(password),
        input.tracker,
        sync,
        input.sourceKind,
        input.linkedDeviceId,
      ],
    );
    if (sync)
      await saveWaypointIntent(device!, (await waypointsFor(user)).waypoints);
    return credentials(device!, password, detailed);
  });
}

export function rotateDevice(user: string, id: string, detailed: boolean) {
  return changePlaces(user, async () => {
    const prior = await requireDevice(user, id);
    if (
      prior.revoked_at &&
      (await accountDevices(user)).filter((device) => !device.revoked_at)
        .length >= 12
    )
      throw new HttpError(409, "Revoke a device before reconnecting another.");
    const password = randomBytes(32).toString("base64url");
    const {
      rows: [device],
    } = await postgresConnection().query<Device>(
      `
      UPDATE places.devices SET credential_hash=$1,revoked_at=NULL,last_received=NULL WHERE user_id=$2 AND id=$3 RETURNING *
    `,
      [credentialHash(password), user, id],
    );
    if (device!.sync_enabled)
      await saveWaypointIntent(device!, (await waypointsFor(user)).waypoints);
    return credentials(device!, password, detailed);
  });
}

export function revokeDevice(user: string, id: string) {
  return changePlaces(user, async () => {
    const result = await postgresConnection().query(
      `
      UPDATE places.devices SET revoked_at=CURRENT_TIMESTAMP,credential_hash='',sync_enabled=false,sync_requested=NULL WHERE user_id=$1 AND id=$2
    `,
      [user, id],
    );
    if (!result.rowCount) throw new HttpError(404, "Device unavailable.");
  });
}

export function changeSync(
  user: string,
  id: string,
  enabled: boolean,
  queue: boolean,
  remove: boolean,
) {
  return changePlaces(user, async () => {
    const device = await requireDevice(user, id);
    if (device.revoked_at) throw new HttpError(409, "This device is revoked.");
    if (device.source_kind === "shortcut")
      throw new HttpError(400, "Shortcuts do not support geofence sync.");
    const {
      rows: [updated],
    } = await postgresConnection().query<Device>(
      `
      UPDATE places.devices SET sync_enabled=$1,sync_requested=CASE WHEN $1 AND $2 THEN CURRENT_TIMESTAMP END,
      sync_remove=($1 AND $2 AND $3),sync_verified=CASE WHEN $1 AND $2 THEN NULL ELSE sync_verified END
      WHERE user_id=$4 AND id=$5 RETURNING *
    `,
      [enabled, queue, remove, user, id],
    );
    return deviceStatus(updated!);
  });
}

export async function authenticateDevice(authorization?: string) {
  if (!authorization || !/^Basic [a-z0-9+/=]{30,180}$/i.test(authorization))
    return null;
  const [id, password, extra] = Buffer.from(authorization.slice(6), "base64")
    .toString("utf8")
    .split(":");
  if (
    extra !== undefined ||
    !/^[a-f0-9-]{36}$/.test(id) ||
    !/^[A-Za-z0-9_-]{43}$/.test(password ?? "")
  )
    return null;
  const {
    rows: [device],
  } = await postgresConnection().query<Device>(
    `
    SELECT d.* FROM places.devices d JOIN identity."user" u ON d.user_id=u.id
    WHERE d.id=$1 AND d.revoked_at IS NULL AND (NOT COALESCE(u.banned,false) OR u."banExpires"<CURRENT_TIMESTAMP)
  `,
    [id],
  );
  const expected = device?.credential_hash || "0".repeat(64);
  if (
    !timingSafeEqual(
      Buffer.from(expected, "hex"),
      Buffer.from(credentialHash(password), "hex"),
    ) ||
    !device ||
    !(await modulesFor(device.user_id)).places
  )
    return null;
  return device;
}

export async function zonesFor(user: string): Promise<Zone[]> {
  const { rows } = await postgresConnection().query<Zone>(
    `
    SELECT id,name,category,lat,lon,radius,color,icon,notes,enabled,sync,commute,waypoint_stamp::float8 AS waypoint_stamp,
      waypoint_name,address FROM places.zones WHERE user_id=$1 ORDER BY name,id
  `,
    [user],
  );
  return rows;
}

export async function categoriesFor(user: string) {
  const { rows } = await postgresConnection().query<{ name: string }>(
    "SELECT name FROM places.categories WHERE user_id=$1 ORDER BY name",
    [user],
  );
  return [...new Set([...categories, ...rows.map((row) => row.name)])];
}

export function addCategory(user: string, name: string) {
  return changePlaces(user, async () => {
    const current = await categoriesFor(user);
    if (current.some((value) => value.toLowerCase() === name.toLowerCase()))
      throw new HttpError(409, "Category already exists.");
    if (current.length >= 100)
      throw new HttpError(409, "Category limit reached.");
    await postgresConnection().query(
      "INSERT INTO places.categories (user_id,name) VALUES ($1,$2)",
      [user, name],
    );
    return categoriesFor(user);
  });
}

export function saveZone(user: string, input: ZoneInput, id?: string) {
  return changePlaces(user, async () => {
    const db = postgresConnection();
    const zones = await zonesFor(user);
    const previous = zones.find((zone) => zone.id === id);
    if (id && !previous) throw new HttpError(404, "Zone unavailable.");
    if (!previous && zones.length >= 1000)
      throw new HttpError(409, "Zone limit reached.");
    if (!(await categoriesFor(user)).includes(input.category))
      throw new HttpError(400, "Select a category.");
    if (
      input.enabled &&
      input.sync &&
      zones.filter((zone) => zone.enabled && zone.sync && zone.id !== id)
        .length >= regionLimit
    )
      throw new HttpError(
        409,
        "OwnTracks can monitor up to 20 selected regions on iOS.",
      );
    const key = previous?.id ?? randomUUID();
    const {
      rows: [last],
    } = await db.query<{ stamp: number | null }>(
      "SELECT MAX(stamp)::float8 AS stamp FROM places.waypoint_keys WHERE user_id=$1",
      [user],
    );
    const waypointStamp =
      previous?.waypoint_stamp ??
      Math.max((last!.stamp ?? 0) + 1, Math.floor(Date.now() / 1000));
    const waypointName =
      previous?.waypoint_name ?? `${input.name} [D-${key.slice(0, 8)}]`;
    const address =
      input.address === undefined &&
      previous?.lat === input.lat &&
      previous.lon === input.lon
        ? previous.address
        : (input.address ?? null);
    if (!previous)
      await db.query(
        "INSERT INTO places.waypoint_keys (user_id,stamp) VALUES ($1,$2)",
        [user, waypointStamp],
      );
    await db.query(
      `
      INSERT INTO places.zones AS zone (id,user_id,name,category,lat,lon,radius,color,icon,notes,enabled,sync,commute,waypoint_stamp,waypoint_name,address)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,category=excluded.category,lat=excluded.lat,lon=excluded.lon,
      address=excluded.address,radius=excluded.radius,color=excluded.color,icon=excluded.icon,notes=excluded.notes,
      enabled=excluded.enabled,sync=excluded.sync,commute=excluded.commute WHERE zone.user_id=excluded.user_id
    `,
      [
        key,
        user,
        input.name,
        input.category,
        input.lat,
        input.lon,
        input.radius,
        input.color,
        input.icon,
        input.notes,
        input.enabled,
        input.sync,
        input.commute,
        waypointStamp,
        waypointName,
        address,
      ],
    );
    const updated = await zonesFor(user);
    await queueChangedWaypoints(user, zones, updated);
    return updated.find((zone) => zone.id === key)!;
  });
}

export function deleteZone(user: string, id: string) {
  return changePlaces(user, async () => {
    const before = await zonesFor(user);
    const deleted = await postgresConnection().query(
      "DELETE FROM places.zones WHERE user_id=$1 AND id=$2",
      [user, id],
    );
    if (!deleted.rowCount) throw new HttpError(404, "Zone unavailable.");
    await queueChangedWaypoints(
      user,
      before,
      before.filter((zone) => zone.id !== id),
    );
  });
}

function selectedWaypoints(zones: Zone[]) {
  return zones
    .filter((zone) => zone.enabled && zone.sync)
    .map((zone) => ({
      _type: "waypoint",
      tst: zone.waypoint_stamp,
      desc: zone.waypoint_name,
      lat: zone.lat,
      lon: zone.lon,
      rad: zone.radius,
    }))
    .sort((a, b) => a.tst - b.tst);
}

export async function waypointsFor(user: string) {
  return {
    _type: "waypoints",
    waypoints: selectedWaypoints(await zonesFor(user)),
  };
}

async function queueChangedWaypoints(
  user: string,
  before: Zone[],
  after: Zone[],
) {
  const desired = selectedWaypoints(after);
  if (JSON.stringify(selectedWaypoints(before)) === JSON.stringify(desired))
    return;
  await postgresConnection().query(
    `
    UPDATE places.devices SET sync_requested=$1,sync_remove=false,sync_verified=NULL
    WHERE user_id=$2 AND sync_enabled AND revoked_at IS NULL
  `,
    [desired.length ? new Date() : null, user],
  );
}

type Waypoint = ReturnType<typeof selectedWaypoints>[number];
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

async function saveWaypointIntent(device: Device, waypoints: Waypoint[]) {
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

async function pendingRemovals(device: Device, desired?: Waypoint[]) {
  const names = new Set(
    (desired ?? (await waypointsFor(device.user_id)).waypoints).map(
      (zone) => zone.desc,
    ),
  );
  return (await syncState(device)).filter((zone) => !names.has(zone.desc));
}

async function removeWaypoints(device: Device, desired: Waypoint[]) {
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

async function verifyWaypoints(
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
    stamp(now),
    device.id,
  ]);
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
