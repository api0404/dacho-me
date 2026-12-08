import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { db } from "../../shared/database.js";
import { authSecret } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { defaultActivityZone, activityZone } from "../activity/model.js";
import { modulesFor } from "../identity/modules.js";
import { categories, dayMs, endpoint, regionLimit, defaultReconstruction, type Reconstruction, type SourceInput, type Event, type Payload, type Zone, type ZoneInput } from "./model.js";

type Device = {
  id: string; user_id: string; name: string; credential_hash: string; tracker: string;
  created_at: number; revoked_at: number | null; last_received: number | null;
  source_kind: SourceInput["sourceKind"]; linked_device_id: string | null;
  sync_enabled: number; sync_requested: number | null; sync_sent: number | null; sync_remove: number; sync_verified: number | null;
};
type Settings = { timezone: string; retentionDays: number | null; streetMap: boolean; reconstruction: Reconstruction };
const accountDevices = db.prepare<[string], Device>("SELECT * FROM places_devices WHERE user_id=? ORDER BY created_at,id");
const locationFor = db.prepare<[string, string], Event>(`SELECT id,stamp,lat,lon,accuracy,battery,charging FROM places_events
  WHERE user_id=? AND device_id=? AND kind='location' ORDER BY stamp DESC,id DESC LIMIT 1`);
const lastBattery = db.prepare<[string, string], Pick<Event, "battery" | "charging">>(`SELECT battery,charging FROM places_events
  WHERE user_id=? AND device_id=? AND kind IN ('location','transition') AND battery IS NOT NULL ORDER BY stamp DESC,id DESC LIMIT 1`);

function defaultStreetMap(user: string) {
  return !!db.prepare("SELECT 1 FROM user,places_defaults WHERE user.id=? AND places_defaults.id=1 AND user.createdAt>=places_defaults.street_map_since").get(user);
}
export function settingsFor(user: string): Settings {
  const row = db.prepare<[string], { timezone: string; retentionDays: number | null; street_map: number; bridge_minutes: number; ongoing_minutes: number; geofence_hours: number }>(
    "SELECT timezone,retention_days AS retentionDays,street_map,bridge_minutes,ongoing_minutes,geofence_hours FROM places_settings WHERE user_id=?").get(user);
  return row ? { timezone: row.timezone, retentionDays: row.retentionDays, streetMap: row.street_map === 1,
    reconstruction: { bridgeMinutes: row.bridge_minutes, ongoingMinutes: row.ongoing_minutes, geofenceHours: row.geofence_hours } }
    : { timezone: defaultActivityZone, retentionDays: null, streetMap: defaultStreetMap(user), reconstruction: { ...defaultReconstruction } };
}
export function saveSettings(user: string, input: Omit<Settings, "streetMap" | "reconstruction"> & { streetMap?: boolean; reconstruction?: Reconstruction }) {
  const timezone = activityZone(input.timezone);
  db.transaction(() => {
    const prior = settingsFor(user);
    const reconstruction = input.reconstruction ?? prior.reconstruction;
    db.prepare(`INSERT INTO places_settings (user_id,timezone,retention_days,street_map,bridge_minutes,ongoing_minutes,geofence_hours) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET timezone=excluded.timezone,retention_days=excluded.retention_days,
      street_map=excluded.street_map,bridge_minutes=excluded.bridge_minutes,ongoing_minutes=excluded.ongoing_minutes,geofence_hours=excluded.geofence_hours`)
      .run(user, timezone, input.retentionDays, Number(input.streetMap ?? prior.streetMap), reconstruction.bridgeMinutes, reconstruction.ongoingMinutes, reconstruction.geofenceHours);
    if (input.retentionDays !== null)
      deleteHistory(user, 0, Date.now() - input.retentionDays * dayMs);
  }).immediate();
  return settingsFor(user);
}
export function requireDevice(user: string, id: string) {
  const row = db.prepare<[string,string], Device>("SELECT * FROM places_devices WHERE user_id=? AND id=?").get(user, id);
  if (!row) throw new HttpError(404, "Device unavailable.");
  return row;
}
function deviceStatus(device: Device) {
  const { id, user_id, name, tracker, created_at, revoked_at, last_received, sync_enabled, sync_requested, sync_sent, sync_verified } = device;
  const lastLocation = locationFor.get(user_id, id) ?? null;
  return { id, name, tracker, sourceKind: device.source_kind, linkedDeviceId: device.linked_device_id, createdAt: created_at, revokedAt: revoked_at, lastReceived: last_received,
    lastLocation, battery: lastBattery.get(user_id, id) ?? null, syncEnabled: !!sync_enabled,
    syncRequested: sync_requested, syncSent: sync_sent, syncVerified: sync_verified,
    syncRemovals: sync_enabled ? pendingRemovals(device).length : 0,
    status: revoked_at !== null ? "Revoked" : !lastLocation || last_received === null ? "Waiting for location" :
      Date.now() - last_received! > dayMs ? "No recent reports" : "Reporting" };
}
export const devicesFor = (user: string) => accountDevices.all(user).map(deviceStatus);
const credentialHash = (value: string) => createHmac("sha256", authSecret).update("places device v1\0" + value).digest("hex");
function credentials(device: Device, password: string, detailed: boolean) {
  const config = {
    _type: "configuration", mode: 3, url: endpoint, auth: true, username: device.id, password,
    deviceId: device.id, tid: device.tracker, monitoring: detailed ? 2 : 1,
    tls: true, allowinvalidcerts: false, allowRemoteLocation: false, remoteConfiguration: false, cmd: !!device.sync_enabled,
    ...(device.sync_enabled ? { waypoints: waypointsFor(device.user_id).waypoints } : {}),
  };
  return { device: deviceStatus(device), configuration: config };
}
function validateSource(user: string, input: SourceInput, id?: string) {
  if (input.sourceKind === "owntracks" && input.linkedDeviceId !== null)
    throw new HttpError(400, "Only a shortcut can link to an OwnTracks device.");
  if (input.linkedDeviceId) {
    if (input.linkedDeviceId === id) throw new HttpError(400, "A device cannot link to itself.");
    const parent = requireDevice(user, input.linkedDeviceId);
    if (parent.source_kind !== "owntracks" || parent.revoked_at !== null)
      throw new HttpError(400, "Select an active OwnTracks device.");
  }
  if (id && input.sourceKind === "shortcut" && accountDevices.all(user).some(device => device.linked_device_id === id))
    throw new HttpError(409, "Unlink dependent shortcuts before changing this device type.");
}
export function updateDeviceSource(user: string, id: string, input: SourceInput) {
  return db.transaction(() => {
    requireDevice(user, id);
    validateSource(user, input, id);
    db.prepare(`UPDATE places_devices SET source_kind=?,linked_device_id=?,
      sync_enabled=CASE WHEN ? THEN 0 ELSE sync_enabled END,
      sync_requested=CASE WHEN ? THEN NULL ELSE sync_requested END,
      sync_remove=CASE WHEN ? THEN 0 ELSE sync_remove END
      WHERE user_id=? AND id=?`).run(input.sourceKind, input.linkedDeviceId,
        +(input.sourceKind === "shortcut"), +(input.sourceKind === "shortcut"), +(input.sourceKind === "shortcut"), user, id);
    return deviceStatus(requireDevice(user, id));
  }).immediate();
}
export function createDevice(user: string, input: { name: string; tracker: string; timezone?: string; sync: boolean } & SourceInput, detailed: boolean) {
  return db.transaction(() => {
    if (accountDevices.all(user).filter(device => !device.revoked_at).length >= 12)
      throw new HttpError(409, "Revoke a device before connecting another.");
    if (input.timezone && !db.prepare("SELECT 1 FROM places_settings WHERE user_id=?").get(user))
      saveSettings(user, { timezone: input.timezone, retentionDays: null });
    validateSource(user, input);
    const id = randomUUID();
    const password = randomBytes(32).toString("base64url");
    const sync = input.sourceKind === "owntracks" && input.sync;
    db.prepare(`INSERT INTO places_devices (id,user_id,name,credential_hash,tracker,created_at,sync_enabled,source_kind,linked_device_id)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(id, user, input.name, credentialHash(password), input.tracker, Date.now(), +sync, input.sourceKind, input.linkedDeviceId);
    const device = requireDevice(user, id);
    if (sync) saveWaypointIntent(device, waypointsFor(user).waypoints);
    return credentials(device, password, detailed);
  }).immediate();
}
export function rotateDevice(user: string, id: string, detailed: boolean) {
  const prior = requireDevice(user, id);
  if (prior.revoked_at !== null && accountDevices.all(user).filter(device => device.revoked_at === null).length >= 12)
    throw new HttpError(409, "Revoke a device before reconnecting another.");
  const password = randomBytes(32).toString("base64url");
  db.prepare("UPDATE places_devices SET credential_hash=?,revoked_at=NULL,last_received=NULL WHERE user_id=? AND id=?").run(credentialHash(password), user, id);
  const device = requireDevice(user, id);
  if (device.sync_enabled) saveWaypointIntent(device, waypointsFor(user).waypoints);
  return credentials(device, password, detailed);
}
export function revokeDevice(user: string, id: string) {
  requireDevice(user, id);
  db.prepare(`UPDATE places_devices SET revoked_at=?,credential_hash='',sync_enabled=0,sync_requested=NULL WHERE user_id=? AND id=?`).run(Date.now(), user, id);
}
export function changeSync(user: string, id: string, enabled: boolean, queue: boolean, remove: boolean) {
  const device = requireDevice(user, id);
  if (device.revoked_at) throw new HttpError(409, "This device is revoked.");
  if (device.source_kind === "shortcut") throw new HttpError(400, "Shortcuts do not support geofence sync.");
  db.prepare(`UPDATE places_devices SET sync_enabled=?,sync_requested=?,sync_remove=?,
    sync_verified=CASE WHEN ? THEN NULL ELSE sync_verified END
    WHERE user_id=? AND id=?`).run(Number(enabled), enabled && queue ? Date.now() : null, Number(enabled && queue && remove), Number(enabled && queue), user, id);
  return deviceStatus(requireDevice(user, id));
}
export function authenticateDevice(authorization?: string) {
  if (!authorization || !/^Basic [a-z0-9+/=]{30,180}$/i.test(authorization)) return null;
  const [id, password, extra] = Buffer.from(authorization.slice(6), "base64").toString("utf8").split(":");
  if (extra !== undefined || !/^[a-f0-9-]{36}$/.test(id) || !/^[A-Za-z0-9_-]{43}$/.test(password ?? "")) return null;
  const device = db.prepare<[string, number], Device>(`SELECT d.* FROM places_devices d JOIN user u ON d.user_id=u.id
    WHERE d.id=? AND d.revoked_at IS NULL AND (NOT COALESCE(u.banned,0) OR (u.banExpires IS NOT NULL AND u.banExpires<?))`).get(id, Date.now());
  const expected = device?.credential_hash || "0".repeat(64);
  if (!timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(credentialHash(password), "hex")) ||
      !device || !modulesFor(device.user_id).places) return null;
  return device;
}

export function zonesFor(user: string): Zone[] {
  return db.prepare<[string], Zone>("SELECT id,name,category,lat,lon,radius,color,icon,notes,enabled,sync,commute,waypoint_stamp,waypoint_name,address FROM places_zones WHERE user_id=? ORDER BY name,id")
    .all(user).map(zone => ({ ...zone, enabled: !!zone.enabled, sync: !!zone.sync, commute: !!zone.commute }));
}
export function categoriesFor(user: string) {
  return [...new Set([...categories, ...db.prepare<[string], { name: string }>("SELECT name FROM places_categories WHERE user_id=? ORDER BY name").all(user).map(row => row.name)])];
}
export function addCategory(user: string, name: string) {
  if (categoriesFor(user).some(value => value.toLowerCase() === name.toLowerCase())) throw new HttpError(409, "Category already exists.");
  if (categoriesFor(user).length >= 100) throw new HttpError(409, "Category limit reached.");
  db.prepare("INSERT INTO places_categories (user_id,name) VALUES (?,?)").run(user, name);
  return categoriesFor(user);
}
export function saveZone(user: string, input: ZoneInput, id?: string) {
  return db.transaction(() => {
    const before = waypointSignature(user);
    const zones = zonesFor(user);
    const previous = zones.find(zone => zone.id === id);
    if (id && !previous) throw new HttpError(404, "Zone unavailable.");
    if (!previous && zones.length >= 1000) throw new HttpError(409, "Zone limit reached.");
    if (!categoriesFor(user).includes(input.category)) throw new HttpError(400, "Select a category.");
    if (input.enabled && input.sync && zones.filter(zone => zone.enabled && zone.sync && zone.id !== id).length >= regionLimit)
      throw new HttpError(409, "OwnTracks can monitor up to 20 selected regions on iOS.");
    const key = previous?.id ?? randomUUID();
    const last = db.prepare<[string], { stamp: number | null }>("SELECT MAX(stamp) AS stamp FROM places_waypoint_keys WHERE user_id=?").get(user)?.stamp ?? 0;
    const waypointStamp = previous?.waypoint_stamp ?? Math.max(last + 1, Math.floor(Date.now() / 1000));
    const waypointName = previous?.waypoint_name ?? `${input.name} [D-${key.slice(0, 8)}]`;
    if (!previous) db.prepare("INSERT INTO places_waypoint_keys (user_id,stamp) VALUES (?,?)").run(user, waypointStamp);
    db.prepare(`INSERT INTO places_zones (id,user_id,name,category,lat,lon,radius,color,icon,notes,enabled,sync,commute,waypoint_stamp,waypoint_name,address)
      VALUES (@key,@user,@name,@category,@lat,@lon,@radius,@color,@icon,@notes,@enabled,@sync,@commute,@waypointStamp,@waypointName,@address)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,category=excluded.category,lat=excluded.lat,lon=excluded.lon,address=excluded.address,
      radius=excluded.radius,color=excluded.color,icon=excluded.icon,notes=excluded.notes,enabled=excluded.enabled,sync=excluded.sync,commute=excluded.commute
      WHERE places_zones.user_id=excluded.user_id`)
      .run({ ...input, address: input.address === undefined && previous?.lat === input.lat && previous.lon === input.lon ? previous.address : input.address ?? null,
        key, user, waypointStamp, waypointName, sync: +input.sync, commute: +input.commute, enabled: +input.enabled });
    queueChangedWaypoints(user, before);
    return zonesFor(user).find(zone => zone.id === key)!;
  }).immediate();
}
export function deleteZone(user: string, id: string) {
  db.transaction(() => {
    const before = waypointSignature(user);
    if (!db.prepare("DELETE FROM places_zones WHERE user_id=? AND id=?").run(user, id).changes)
      throw new HttpError(404, "Zone unavailable.");
    queueChangedWaypoints(user, before);
  }).immediate();
}
export function waypointsFor(user: string) {
  return { _type: "waypoints", waypoints: zonesFor(user).filter(zone => zone.enabled && zone.sync).map(zone => ({
    _type: "waypoint", tst: zone.waypoint_stamp, desc: zone.waypoint_name, lat: zone.lat, lon: zone.lon, rad: zone.radius,
  })) };
}

function waypointSignature(user: string) {
  return JSON.stringify(waypointsFor(user).waypoints.sort((a, b) => a.tst - b.tst));
}
function queueChangedWaypoints(user: string, before: string) {
  if (before === waypointSignature(user)) return;
  // Only additive/update commands may be queued automatically. A changed
  // selection invalidates any earlier removal authorization.
  const queue = waypointsFor(user).waypoints.length ? Date.now() : null;
  db.prepare(`UPDATE places_devices SET sync_requested=?,sync_remove=0,sync_verified=NULL
    WHERE user_id=? AND sync_enabled=1 AND revoked_at IS NULL`).run(queue, user);
}
type Waypoint = ReturnType<typeof waypointsFor>["waypoints"][number];
type WantedWaypoint = { desc: string; stamp: number; lat: number; lon: number; radius: number; obsolete: number };
const syncState = db.prepare<[string], WantedWaypoint>(
  "SELECT desc,stamp,lat,lon,radius,obsolete FROM places_device_waypoints WHERE device_id=?");
function saveWaypointIntent(device: Device, waypoints: Waypoint[]) {
  const write = db.prepare(`INSERT INTO places_device_waypoints (device_id,desc,stamp,lat,lon,radius)
    VALUES (?,?,?,?,?,?) ON CONFLICT(device_id,desc) DO UPDATE SET lat=excluded.lat,lon=excluded.lon,
    radius=excluded.radius,obsolete=0`);
  for (const zone of waypoints) write.run(device.id, zone.desc, zone.tst, zone.lat, zone.lon, zone.rad);
}
function pendingRemovals(device: Device, desired = waypointsFor(device.user_id).waypoints) {
  const names = new Set(desired.map(zone => zone.desc));
  return syncState.all(device.id).filter(zone => !names.has(zone.desc));
}
function removeWaypoints(device: Device, desired: Waypoint[]) {
  const obsolete = pendingRemovals(device, desired).slice(0, regionLimit);
  const mark = db.prepare("UPDATE places_device_waypoints SET obsolete=1 WHERE device_id=? AND desc=?");
  for (const zone of obsolete) mark.run(device.id, zone.desc);
  // Recent iOS treats invalid coordinates as a targeted removal, keyed by desc.
  return obsolete.map(zone => ({ _type: "waypoint", desc: zone.desc, tst: zone.stamp, lat: -1_000_000, lon: -1_000_000, rad: zone.radius }));
}
function verifyWaypoints(device: Device, incoming: { desc: string; lat?: number; lon?: number; rad?: number }[], now: number) {
  if (!device.sync_enabled || device.sync_requested !== null) return;
  const wanted = syncState.all(device.id);
  if (!wanted.length || !wanted.every(zone => {
    const found = incoming.find(waypoint => waypoint.desc === zone.desc);
    return zone.obsolete ? !found : found?.lat !== undefined && found.lon !== undefined &&
      Math.abs(found.lat - zone.lat) < .00001 && Math.abs(found.lon - zone.lon) < .00001 && found.rad === zone.radius;
  })) return;
  db.prepare("DELETE FROM places_device_waypoints WHERE device_id=? AND obsolete=1").run(device.id);
  db.prepare("UPDATE places_devices SET sync_verified=? WHERE id=?").run(now, device.id);
}

const insert = db.prepare(`INSERT INTO places_events (user_id,device_id,fingerprint,kind,stamp,received,lat,lon,accuracy,
  vertical_accuracy,altitude,velocity,battery,charging,motion,trigger,region,waypoint_stamp,region_id,regions,transition,radius)
  VALUES (@user_id,@device_id,@fingerprint,@kind,@stamp,@received,@lat,@lon,@accuracy,@vertical_accuracy,@altitude,
    @velocity,@battery,@charging,@motion,@trigger,@region,@waypoint_stamp,@region_id,@regions,@transition,@radius)
  ON CONFLICT(device_id,fingerprint) DO NOTHING`);
const removed = db.prepare("SELECT 1 FROM places_deleted_ranges WHERE user_id=? AND start<=? AND end>? LIMIT 1");
export const ingest = db.transaction((device: Device, body: Payload, now = Date.now()) => {
  const user = device.user_id;
  const retention = settingsFor(user).retentionDays;
  let received = false;
  function record(event: Partial<Event> & Pick<Event, "kind" | "stamp">) {
    if (event.stamp > now + 5 * 60_000) throw new HttpError(400, "Measurement is dated in the future.");
    if (event.kind !== "waypoint") received = true;
    if ((retention !== null && event.stamp < now - retention * dayMs) || removed.get(user, event.stamp, event.stamp)) return;
    const digest = event.kind === "location" ? [event.kind, event.stamp, event.lat, event.lon]
      : event.kind === "transition" ? [event.kind, event.stamp, event.waypoint_stamp, event.region, event.region_id, event.transition]
      : event;
    insert.run({ lat: null, lon: null, accuracy: null, vertical_accuracy: null, altitude: null, velocity: null,
      battery: null, charging: null, motion: null, trigger: null, region: null, waypoint_stamp: null, region_id: null,
      regions: null, transition: null, radius: null, ...event, user_id: user, device_id: device.id, received: now,
      fingerprint: createHash("sha256").update(JSON.stringify(digest)).digest("hex") });
  }
  for (const msg of Array.isArray(body) ? body : [body]) {
    if (msg._type === "waypoint" || msg._type === "waypoints") {
      if (msg._type === "waypoints") verifyWaypoints(device, msg.waypoints, now);
      for (const w of msg._type === "waypoint" ? [msg] : msg.waypoints) {
        record({ kind: "waypoint", stamp: w.tst * 1000, waypoint_stamp: w.tst, region: w.desc,
          region_id: w.rid ?? null, lat: w.lat ?? null, lon: w.lon ?? null, radius: w.rad ?? null });
      }
    } else if (msg._type === "location" || msg._type === "transition") {
      record({
        kind: msg._type, stamp: msg.tst * 1000, lat: msg.lat ?? null, lon: msg.lon ?? null,
        accuracy: msg.acc !== undefined && msg.acc >= 0 ? msg.acc : null,
        vertical_accuracy: msg.vac !== undefined && msg.vac >= 0 ? msg.vac : null,
        altitude: msg.alt ?? null, velocity: msg.vel !== undefined && msg.vel >= 0 ? msg.vel : null,
        battery: msg.batt !== undefined && msg.batt >= 0 ? msg.batt : null, charging: msg.bs ?? null,
        motion: msg.motionactivities === undefined ? null : JSON.stringify(msg.motionactivities), trigger: msg.t ?? null,
        regions: msg.inregions || msg.inrids ? JSON.stringify({ names: msg.inregions ?? [], ids: msg.inrids ?? [] }) : null,
        ...(msg._type === "transition" && { region: msg.desc ?? null, waypoint_stamp: msg.wtst ?? null,
          region_id: msg.rid ?? null, transition: msg.event }),
      });
    }
  }
  db.prepare("UPDATE places_devices SET last_received=? WHERE id=? AND user_id=?").run(now, device.id, user);
  if (!received || !device.sync_enabled || device.sync_requested === null) return [];
  const waypoints = waypointsFor(user);
  saveWaypointIntent(device, waypoints.waypoints);
  const removals = device.sync_remove ? removeWaypoints(device, waypoints.waypoints) : [];
  waypoints.waypoints.unshift(...removals);
  db.prepare(`UPDATE places_devices SET sync_requested=NULL,sync_remove=0,sync_sent=CASE WHEN ? THEN ? ELSE sync_sent END,sync_verified=NULL WHERE id=? AND user_id=?`).run(Number(waypoints.waypoints.length > 0), now, device.id, user);
  return waypoints.waypoints.length ? [{ _type: "cmd", action: "setWaypoints", waypoints }] : [];
});

export const deleteHistory = db.transaction((user: string, start: number, end: number) => {
  if (end <= start) return 0;
  const result = db.prepare("DELETE FROM places_events WHERE user_id=? AND stamp>=? AND stamp<?").run(user, start, end);
  const overlapping = db.prepare<[string,number,number], { start: number; end: number }>(
    "SELECT start,end FROM places_deleted_ranges WHERE user_id=? AND start<=? AND end>=?").all(user, end, start);
  db.prepare("DELETE FROM places_deleted_ranges WHERE user_id=? AND start<=? AND end>=?").run(user, end, start);
  db.prepare("INSERT INTO places_deleted_ranges (user_id,start,end) VALUES (?,?,?)")
    .run(user, Math.min(start, ...overlapping.map(row => row.start)), Math.max(end, ...overlapping.map(row => row.end)));
  return result.changes;
});
export function deleteThrough(user: string) {
  const max = db.prepare<[string], { last: number | null }>("SELECT MAX(stamp) AS last FROM places_events WHERE user_id=?").get(user)?.last ?? 0;
  return Math.max(max, Date.now()) + 1;
}
export function pruneHistory(now = Date.now()) {
  const owners = db.prepare<[], { user_id: string; retention_days: number }>(
    "SELECT user_id,retention_days FROM places_settings WHERE retention_days IS NOT NULL").all();
  for (const row of owners) deleteHistory(row.user_id, 0, now - row.retention_days * dayMs);
}

export const eventFields = "id,provider,device_id,kind,stamp,received,lat,lon,accuracy,vertical_accuracy,altitude,velocity,battery,charging,motion,trigger,region,waypoint_stamp,region_id,regions,transition,radius";
export function* exportHistory(user: string, csv: boolean) {
  const fields = eventFields.split(",");
  const encode = (raw: unknown) => {
    if (raw === null) return "";
    const value = typeof raw === "string" && /^[\s]*[=+@-]/.test(raw) ? "'" + raw : String(raw);
    return '"' + value.replaceAll('"', '""') + '"';
  };
  const last = db.prepare<[string], { last: number | null }>("SELECT MAX(id) AS last FROM places_events WHERE user_id=?").get(user)?.last ?? 0;
  if (csv) yield fields.join(",") + "\r\n";
  else yield JSON.stringify({ settings: settingsFor(user), zones: zonesFor(user), categories: categoriesFor(user), devices: devicesFor(user) }).slice(0, -1) + ',"events":[';
  const batch = db.prepare<[string, number, number], Record<string, unknown> & { id: number }>(`SELECT ${eventFields} FROM places_events
    WHERE user_id=? AND id>? AND id<=? ORDER BY id LIMIT 1000`);
  let cursor = 0;
  while (cursor < last) {
    const rows = batch.all(user, cursor, last);
    if (!rows.length) break;
    const chunk = rows.map(row => csv ? fields.map(key => encode(row[key])).join(",") + "\r\n" : JSON.stringify(row));
    yield csv ? chunk.join("") : (cursor ? "," : "") + chunk.join(",");
    cursor = rows.at(-1)!.id;
  }
  if (!csv) yield "]}";
}
