import { open } from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import { db } from "../../shared/database.js";
import { inlineTypes, uploadDir } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { id, now } from "../../shared/security.js";
import type { FileRecord } from "../../shared/types.js";
import { authorizeMedia, permitsFitnessMime } from "./file-policy.js";
import { areaFor, type Area, type Category, type createInput, type filters, type updateInput } from "./contracts.js";
import { checkedLinks, describeTraining, photoReferences, trainingReferences, type MediaLinks } from "./references.js";

type Create = z.output<typeof createInput>;
type Update = z.output<typeof updateInput>;
type Filters = z.output<typeof filters>;
type MediaRow = MediaLinks & {
  id: string; fileId: string; category: Category; day: string; time: string | null;
  perspective: Create["perspective"]; notes: string; allowSharing: number;
  parentId: string | null; createdAt: number; updatedAt: number;
};
type Item = MediaRow & {
  name: string; mime: string; status: string; size: number; poster: string | null;
  attachmentCount: number; visibility: FileRecord["visibility"];
};

const columns = `m.id, m.file_id AS fileId, m.category, m.day, m.time, m.perspective, m.notes, m.allow_sharing AS allowSharing,
  m.exercise_id AS exerciseId, m.session_id AS sessionId, m.set_page_id AS setPageId, m.set_id AS setId,
  m.set_identity AS setIdentity, m.body_id AS bodyId, m.parent_id AS parentId,
  m.created_at AS createdAt, m.updated_at AS updatedAt`;
const from = "FROM fitness_media m JOIN files f ON f.id=m.file_id AND f.user_id=m.user_id";
const live = "(f.expires_at IS NULL OR f.expires_at > unixepoch('subsec')*1000)";
const mediaWhere = (area: Area) => area === "body" ? "m.category='photo'" : "m.category IN ('recording','analysis')";
const makePlaceholders = (values: unknown[]) => values.map(() => "?").join(",");
const emptyLinks: MediaLinks = { exerciseId: null, sessionId: null, setPageId: null, setId: null, setIdentity: null, bodyId: null };
const fileKind = (kind: Category) => kind === "photo" ? "image" : kind === "analysis" ? "analysis" : "recording";
function ownedMedia(user: string, area: Area, mediaId: string) {
  const row = db.prepare<unknown[], MediaRow>(
    `SELECT ${columns} ${from} WHERE m.user_id=? AND m.id=? AND ${mediaWhere(area)} AND ${live}`
  ).get(user, mediaId);
  if (!row) throw new HttpError(404, "Fitness media not found.");
  return row;
}
const fileFor = (user: string, fileId: string) => {
  const file = db.prepare<[string, string], FileRecord>("SELECT * FROM files WHERE id=? AND user_id=?").get(fileId, user);
  if (!file) throw new HttpError(404, "Library file not found.");
  return file;
};
const sharedMembership = (fileId: string) => db.prepare(
  "SELECT 1 FROM bundle_files bf JOIN bundles b ON b.id=bf.bundle_id WHERE bf.file_id=? AND b.visibility!='private' LIMIT 1"
).get(fileId);
const fileIsShared = (file: FileRecord) => file.visibility !== "private" || !!sharedMembership(file.id);

function checkFile(user: string, fileId: string, kind: Category, allowSharing: boolean) {
  const file = fileFor(user, fileId);
  if (!permitsFitnessMime(file.mime, kind))
    throw new HttpError(422, `Choose a supported ${fileKind(kind)} file.`);
  if (file.expires_at !== null)
    throw new HttpError(422, "Set the Library file to permanent before attaching it.");
  if (file.status !== "ready" || !file.final_hash)
    throw new HttpError(422, "Wait for the Library file to finish processing.");
  if (file.keep_location)
    throw new HttpError(422, "Upload this file with location metadata removal enabled.");
  if (!allowSharing && fileIsShared(file))
    throw new HttpError(409, "Make the file private and remove it from shared collections before attaching it.");
  return file;
}

export function libraryCandidates(user: string, area: Area, kind: Category, query: string, offset: number, allowSharing: boolean) {
  authorizeMedia(user, area);
  if (area !== areaFor(kind)) throw new HttpError(422, "Invalid media category.");
  const types = [...inlineTypes].filter(mime => permitsFitnessMime(mime, kind));
  if (kind === "analysis") types.push("application/pdf");
  const rows = db.prepare<unknown[], { id: string; name: string; mime: string; visibility: string; shared: number; poster: string | null }>(`
    SELECT f.id, f.original_name AS name, f.mime, f.visibility, f.poster_name AS poster, (f.visibility!='private' OR EXISTS (
      SELECT 1 FROM bundle_files bf JOIN bundles b ON b.id=bf.bundle_id WHERE bf.file_id=f.id AND b.visibility!='private'
    )) AS shared FROM files f
    WHERE f.user_id=? AND f.expires_at IS NULL AND f.keep_location=0 AND f.status='ready' AND f.final_hash IS NOT NULL
      AND f.mime IN (${makePlaceholders(types)}) AND instr(lower(f.original_name), lower(?))>0
      AND (? OR (f.visibility='private' AND NOT EXISTS (
        SELECT 1 FROM bundle_files bf JOIN bundles b ON b.id=bf.bundle_id WHERE bf.file_id=f.id AND b.visibility!='private'
      )))
    ORDER BY f.created_at DESC, f.id LIMIT 25 OFFSET ?
  `).all(user, ...types, query, Number(kind === "photo" && allowSharing), offset);
  const previewQuery = new URLSearchParams({ category: kind, sharing: String(kind === "photo" && allowSharing) });
  const items = rows.slice(0, 24).map(({ poster, ...file }) => ({
    ...file,
    thumbnailUrl: file.mime.startsWith("image/") || (file.mime.startsWith("video/") && poster)
      ? `/api/fitness-media/${area}/library/${file.id}/preview?${previewQuery}`
      : null,
  }));
  return { items, nextOffset: rows.length > 24 ? offset + 24 : null };
}

export function libraryPreview(user: string, area: Area, kind: Category, fileId: string, allowSharing: boolean) {
  authorizeMedia(user, area);
  if (area !== areaFor(kind)) throw new HttpError(422, "Invalid media category.");
  const file = checkFile(user, fileId, kind, kind === "photo" && allowSharing);
  if (file.mime.startsWith("image/")) return file;
  if (file.mime.startsWith("video/") && file.poster_name)
    return { ...file, mime: "image/jpeg", stored_name: file.poster_name };
  throw new HttpError(404, "Preview not available.");
}

function checkLinks(input: Update, kind: Category) {
  if ((kind !== "photo" && (input.bodyId || input.allowSharing)) ||
      (kind !== "recording" && (input.setPageId || input.sessionId || input.exerciseId)))
    throw new HttpError(422, "These options are unavailable for this media category.");
}
function takeLinks(input: Update, current: MediaLinks = emptyLinks): MediaLinks {
  return {
    exerciseId: input.exerciseId === undefined ? current.exerciseId : input.exerciseId,
    sessionId: input.sessionId === undefined ? current.sessionId : input.sessionId,
    setPageId: input.setPageId === undefined ? current.setPageId : input.setPageId,
    bodyId: input.bodyId === undefined ? current.bodyId : input.bodyId,
    setId: null, setIdentity: null,
  };
}

export async function createMedia(user: string, area: Area, input: Create) {
  authorizeMedia(user, area);
  if (area !== areaFor(input.category)) throw new HttpError(422, "Invalid media category.");
  if ((input.category === "analysis") !== Boolean(input.parentId))
    throw new HttpError(422, "An analysis requires a parent recording.");
  if (input.parentId && ownedMedia(user, area, input.parentId).category !== "recording")
    throw new HttpError(422, "Choose a recording as the parent.");
  checkLinks(input, input.category);
  const allowSharing = input.allowSharing === true;
  const file = checkFile(user, input.fileId, input.category, allowSharing);
  if (file.mime === "application/pdf") {
    const handle = await open(path.join(uploadDir, file.stored_name), "r").catch(() => null);
    if (!handle) throw new HttpError(404, "Library file not found.");
    try {
      const header = Buffer.alloc(5);
      await handle.read(header, 0, header.length, 0);
      if (header.toString() !== "%PDF-") throw new HttpError(422, "The file content does not match PDF.");
    } finally { await handle.close(); }
  }
  const links = await checkedLinks(user, takeLinks(input), area);
  const mediaId = id(), stamp = now();
  db.transaction(() => {
    checkFile(user, input.fileId, input.category, allowSharing);
    db.prepare(`INSERT INTO fitness_media (
      id,user_id,file_id,category,day,time,perspective,notes,allow_sharing,exercise_id,session_id,
      set_page_id,set_id,set_identity,body_id,parent_id,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      mediaId, user, input.fileId, input.category, input.day, input.time ?? null, input.perspective ?? null, input.notes ?? "",
      Number(allowSharing), links.exerciseId, links.sessionId, links.setPageId, links.setId, links.setIdentity,
      links.bodyId, input.parentId ?? null, stamp, stamp,
    );
  }).immediate();
  return { id: mediaId };
}

export async function updateMedia(user: string, area: Area, mediaId: string, input: Update) {
  authorizeMedia(user, area);
  const row = ownedMedia(user, area, mediaId);
  checkLinks(input, row.category);
  const next = takeLinks(input, row);
  const changed = next.exerciseId !== row.exerciseId || next.sessionId !== row.sessionId ||
    next.setPageId !== row.setPageId || next.bodyId !== row.bodyId;
  const links = changed ? await checkedLinks(user, next, area) : row;
  db.transaction(() => {
    const allowSharing = input.allowSharing ?? Boolean(row.allowSharing);
    if (input.allowSharing !== undefined) checkFile(user, row.fileId, row.category, allowSharing);
    const result = db.prepare(`UPDATE fitness_media SET
      day=?,time=?,perspective=?,notes=?,allow_sharing=?,exercise_id=?,session_id=?,set_page_id=?,set_id=?,set_identity=?,
      body_id=?,updated_at=? WHERE user_id=? AND id=? AND updated_at=?`).run(
      input.day ?? row.day, input.time === undefined ? row.time : input.time,
      input.perspective === undefined ? row.perspective ?? null : input.perspective,
      input.notes ?? row.notes, Number(allowSharing), links.exerciseId, links.sessionId, links.setPageId, links.setId,
      links.setIdentity, links.bodyId, Math.max(now(), row.updatedAt + 1), user, mediaId, row.updatedAt,
    );
    if (!result.changes) throw new HttpError(409, "This attachment changed. Refresh and retry.");
  }).immediate();
  return { id: mediaId };
}

export function removeMedia(user: string, area: Area, mediaId: string) {
  authorizeMedia(user, area);
  ownedMedia(user, area, mediaId);
  db.prepare("DELETE FROM fitness_media WHERE id=? AND user_id=?").run(mediaId, user);
  return { deleted: true };
}

export async function listMedia(user: string, area: Area, input: Filters, browser = false) {
  authorizeMedia(user, area);
  const conditions = ["m.user_id=?", mediaWhere(area), live];
  const values: (string | number)[] = [user];
  for (const [field, value] of [
    ["m.id=", input.id], ["m.category=", input.category], ["m.parent_id=", input.parentId],
    ["m.session_id=", input.sessionId], ["m.set_page_id=", input.setPageId],
    ["m.day>=", input.from], ["m.day<=", input.to],
  ]) if (value) {
    conditions.push(field + "?");
    values.push(value);
  }
  let refs: Awaited<ReturnType<typeof trainingReferences>> | null = null;
  if (input.exerciseId) {
    // Older rows without a source exercise ID use one exact set page as an
    // anchor. Expand a filter across the current history of that exercise.
    const keys = new Set([input.exerciseId]);
    if (input.exerciseId.startsWith("page:")) {
      refs = await trainingReferences(user);
      const series = refs.exercises.get(input.exerciseId)?.[0]?.exercise.series;
      if (series) for (const [key, entries] of refs.exercises) {
        if (key.startsWith("page:") && entries.some(entry => entry.exercise.series === series)) keys.add(key);
      }
    }
    const references = [...keys];
    // Bind one JSON parameter so a long exercise history cannot hit SQLite's variable limit.
    conditions.push("m.exercise_id IN (SELECT value FROM json_each(?))");
    values.push(JSON.stringify(references));
  }
  if (input.from && input.to && input.from > input.to) throw new HttpError(400, "Choose a valid date range.");
  if (!input.id && !input.category && !input.parentId) conditions.push("m.parent_id IS NULL");
  const rows = db.prepare<unknown[], Item>(`SELECT ${columns},
    f.original_name AS name, f.mime, f.status, f.size, f.poster_name AS poster, f.visibility,
    (SELECT COUNT(*) FROM fitness_media a WHERE a.parent_id=m.id AND a.user_id=m.user_id) AS attachmentCount
    ${from} WHERE ${conditions.join(" AND ")} ORDER BY m.day DESC, m.time DESC, m.created_at DESC, m.id LIMIT ? OFFSET ?
  `).all(...values, input.limit + 1, input.offset);
  const page = rows.slice(0, input.limit);
  const dates = page.map(row => row.day);
  const photos = area === "body" && page.length ? await photoReferences(user, page.some(row => !!row.bodyId), dates.at(-1), dates[0]) : null;
  const training = area === "training" && page.some(row => row.sessionId || row.exerciseId || row.setPageId)
    ? refs ?? await trainingReferences(user) : null;
  return {
    items: page.map(({ setIdentity: _identity, poster, ...row }) => {
      const base = `/api/fitness-media/${area}/items/${row.id}`;
      return {
        ...row, allowSharing: Boolean(row.allowSharing),
        weight: photos?.weights.get(row.day) ?? null,
        measurement: row.bodyId ? photos?.measurements.get(row.bodyId) ?? null : null,
        training: training && (row.sessionId || row.exerciseId || row.setPageId) ? describeTraining({ ...row, setIdentity: _identity }, training) : null,
        ...(browser && { mediaUrl: base + "/media", downloadUrl: base + "/download", posterUrl: poster ? base + "/poster" : null }),
      };
    }),
    nextOffset: rows.length > input.limit ? input.offset + input.limit : null,
  };
}

export function attachmentCounts(user: string) {
  authorizeMedia(user, "training");
  return { sets: db.prepare<[string], { pageId: string; setId: string; identity: string; count: number }>(`
    SELECT m.set_page_id AS pageId, m.set_id AS setId, m.set_identity AS identity, COUNT(*) AS count
    ${from} WHERE m.user_id=? AND m.set_page_id IS NOT NULL AND ${live}
    GROUP BY m.set_page_id, m.set_id, m.set_identity
  `).all(user) };
}

export function mediaFile(user: string, area: Area, mediaId: string) {
  authorizeMedia(user, area);
  return fileFor(user, ownedMedia(user, area, mediaId).fileId);
}

export function recordingForShare(user: string, mediaId: string) {
  authorizeMedia(user, "training");
  const row = ownedMedia(user, "training", mediaId);
  const file = fileFor(user, row.fileId);
  if (row.category !== "recording" || !file.mime.startsWith("video/") || !inlineTypes.has(file.mime) ||
      file.status !== "ready" || !file.final_hash)
    throw new HttpError(422, "Choose a playable training video to share.");
  return row;
}

export function exportFitnessMedia(user: string) {
  return db.prepare(`SELECT ${columns} FROM fitness_media m WHERE m.user_id=? ORDER BY m.created_at, m.id`).all(user);
}
