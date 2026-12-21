import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { authSecret } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { modulesFor } from "../identity/modules.js";
import { dayMs, endpoint, type Event, type SourceInput } from "./model.js";
import { changePlaces } from "./transactions.js";
import { pendingRemovals, saveWaypointIntent } from "./waypoint-sync.js";
import { waypointsFor } from "./zones.js";

export type Device = {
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
const millis = (column: string) =>
  `(extract(epoch from ${column}) * 1000)::float8`;
const credentialHash = (value: string) =>
  createHmac("sha256", authSecret)
    .update("places device v1\0" + value)
    .digest("hex");

async function accountDevices(user: string) {
  return (
    await postgresConnection().query<Device>(
      "SELECT * FROM places.devices WHERE user_id=$1 ORDER BY created_at,id",
      [user],
    )
  ).rows;
}

export async function requireDevice(user: string, id: string) {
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
