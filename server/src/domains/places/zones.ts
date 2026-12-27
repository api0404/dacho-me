import { randomUUID } from "node:crypto";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { categories, regionLimit, type Zone, type ZoneInput } from "./model.js";
import { changePlaces } from "./transactions.js";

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

/** The categories a person added, without the built-in ones. */
export async function ownCategoriesFor(user: string) {
  const { rows } = await postgresConnection().query<{ name: string }>(
    "SELECT name FROM places.categories WHERE user_id=$1 ORDER BY name",
    [user],
  );
  return rows
    .map((row) => row.name)
    .filter((name) => !categories.includes(name));
}

export async function categoriesFor(user: string) {
  return [...categories, ...(await ownCategoriesFor(user))];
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

/** Rename a category of your own, and the places that use it. */
export function renameCategory(user: string, name: string, next: string) {
  return changePlaces(user, async () => {
    const own = await ownCategory(user, name);
    if (
      (await categoriesFor(user)).some(
        (value) => value !== own && value.toLowerCase() === next.toLowerCase(),
      )
    )
      throw new HttpError(409, "Category already exists.");
    const db = postgresConnection();
    await db.query(
      "UPDATE places.categories SET name=$3 WHERE user_id=$1 AND name=$2",
      [user, own, next],
    );
    await db.query(
      "UPDATE places.zones SET category=$3 WHERE user_id=$1 AND category=$2",
      [user, own, next],
    );
    return categoriesFor(user);
  });
}

/** Remove a category of your own; its places move to Other. */
export function removeCategory(user: string, name: string) {
  return changePlaces(user, async () => {
    const own = await ownCategory(user, name);
    const db = postgresConnection();
    await db.query(
      "UPDATE places.zones SET category='Other' WHERE user_id=$1 AND category=$2",
      [user, own],
    );
    await db.query(
      "DELETE FROM places.categories WHERE user_id=$1 AND name=$2",
      [user, own],
    );
    return categoriesFor(user);
  });
}

async function ownCategory(user: string, name: string) {
  if (categories.includes(name))
    throw new HttpError(409, "Built-in categories cannot be changed.");
  if (!(await ownCategoriesFor(user)).includes(name))
    throw new HttpError(404, "Category unavailable.");
  return name;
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
