import { open } from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import { postgresConnection } from "../../shared/postgres.js";
import { changeLibrarySharing } from "../library/collection-service.js";
import { epochMillis, fileForAccount } from "../library/records.js";
import { inlineTypes, uploadDir } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { id, now } from "../../shared/security.js";
import type { FileRecord } from "../../shared/types.js";
import { authorizeMedia, permitsFitnessMime } from "./file-policy.js";
import {
  areaFor,
  type Area,
  type Category,
  type createInput,
  type filters,
  type updateInput,
} from "./contracts.js";
import {
  checkedLinks,
  describeTraining,
  photoReferences,
  resolveTrainingSet,
  trainingReferences,
  type MediaLinks,
} from "./references.js";

type Create = z.output<typeof createInput>;
type Update = z.output<typeof updateInput>;
type Filters = z.output<typeof filters>;
type MediaRow = MediaLinks & {
  id: string;
  fileId: string;
  category: Category;
  day: string;
  time: string | null;
  perspective: Create["perspective"];
  notes: string;
  allowSharing: boolean;
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
};
type Item = MediaRow & {
  name: string;
  mime: string;
  status: string;
  size: number;
  poster: string | null;
  attachmentCount: number;
  visibility: FileRecord["visibility"];
};

const columns = `m.id, m.file_id AS "fileId", m.category, m.day::text AS day, m.time, m.perspective, m.notes, m.allow_sharing AS "allowSharing",
  m.exercise_id AS "exerciseId", m.session_id AS "sessionId", m.set_page_id AS "setPageId", m.set_id AS "setId",
  m.set_identity AS "setIdentity", m.body_id AS "bodyId", m.parent_id AS "parentId",
  ${epochMillis("m.created_at")} AS "createdAt", ${epochMillis("m.updated_at")} AS "updatedAt"`;
const from =
  "FROM library.fitness_media m JOIN library.files f ON f.id=m.file_id AND f.user_id=m.user_id";
const live = "(f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP)";
const mediaWhere = (area: Area) =>
  area === "body"
    ? "m.category='photo'"
    : "m.category IN ('recording','analysis')";
const emptyLinks: MediaLinks = {
  exerciseId: null,
  sessionId: null,
  setPageId: null,
  setId: null,
  setIdentity: null,
  bodyId: null,
};
const fileKind = (kind: Category) =>
  kind === "photo" ? "image" : kind === "analysis" ? "analysis" : "recording";
async function ownedMedia(user: string, area: Area, mediaId: string) {
  const {
    rows: [row],
  } = await postgresConnection().query<MediaRow>(
    `
    SELECT ${columns} ${from} WHERE m.user_id=$1 AND m.id=$2 AND ${mediaWhere(area)} AND ${live}
  `,
    [user, mediaId],
  );
  if (!row) throw new HttpError(404, "Fitness media not found.");
  return row;
}

async function fileFor(user: string, fileId: string) {
  const file = await fileForAccount(user, fileId);
  if (!file) throw new HttpError(404, "Library file not found.");
  return file;
}

const collectionShared = `EXISTS (
  SELECT 1 FROM library.collection_files cf JOIN library.collections b ON (cf.user_id,cf.collection_id)=(b.user_id,b.id)
  WHERE cf.user_id=f.user_id AND cf.file_id=f.id AND b.visibility<>'private'
)`;

async function checkFile(
  user: string,
  fileId: string,
  kind: Category,
  allowSharing: boolean,
) {
  const file = await fileFor(user, fileId);
  if (!permitsFitnessMime(file.mime, kind))
    throw new HttpError(422, `Choose a supported ${fileKind(kind)} file.`);
  if (file.expires_at !== null)
    throw new HttpError(
      422,
      "Set the Library file to permanent before attaching it.",
    );
  if (file.status !== "ready" || !file.final_hash)
    throw new HttpError(422, "Wait for the Library file to finish processing.");
  if (file.keep_location)
    throw new HttpError(
      422,
      "Upload this file with location metadata removal enabled.",
    );
  if (!allowSharing) {
    const shared =
      file.visibility !== "private" ||
      (
        await postgresConnection().query(
          `
      SELECT 1 FROM library.files f WHERE f.user_id=$1 AND f.id=$2 AND ${collectionShared}
    `,
          [user, fileId],
        )
      ).rowCount;
    if (shared)
      throw new HttpError(
        409,
        "Make the file private and remove it from shared collections before attaching it.",
      );
  }
  return file;
}

export async function libraryCandidates(
  user: string,
  area: Area,
  kind: Category,
  query: string,
  offset: number,
  allowSharing: boolean,
) {
  await authorizeMedia(user, area);
  if (area !== areaFor(kind))
    throw new HttpError(422, "Invalid media category.");
  const types = [...inlineTypes].filter((mime) =>
    permitsFitnessMime(mime, kind),
  );
  if (kind === "analysis") types.push("application/pdf");
  const { rows } = await postgresConnection().query<{
    id: string;
    name: string;
    mime: string;
    visibility: string;
    shared: boolean;
    poster: string | null;
  }>(
    `
    SELECT f.id,f.original_name AS name,f.mime,f.visibility,f.poster_name AS poster,(f.visibility<>'private' OR ${collectionShared}) AS shared
    FROM library.files f WHERE f.user_id=$1 AND f.expires_at IS NULL AND NOT f.keep_location
      AND f.status='ready' AND f.final_hash IS NOT NULL AND f.mime=ANY($2::text[]) AND strpos(lower(f.original_name),lower($3))>0
      AND ($4 OR (f.visibility='private' AND NOT ${collectionShared})) ORDER BY f.created_at DESC,f.id LIMIT 25 OFFSET $5
  `,
    [user, types, query, kind === "photo" && allowSharing, offset],
  );
  const previewQuery = new URLSearchParams({
    category: kind,
    sharing: String(kind === "photo" && allowSharing),
  });
  const items = rows.slice(0, 24).map(({ poster, ...file }) => ({
    ...file,
    thumbnailUrl:
      file.mime.startsWith("image/") ||
      (file.mime.startsWith("video/") && poster)
        ? `/api/fitness-media/${area}/library/${file.id}/preview?${previewQuery}`
        : null,
  }));
  return { items, nextOffset: rows.length > 24 ? offset + 24 : null };
}

export async function libraryPreview(
  user: string,
  area: Area,
  kind: Category,
  fileId: string,
  allowSharing: boolean,
) {
  await authorizeMedia(user, area);
  if (area !== areaFor(kind))
    throw new HttpError(422, "Invalid media category.");
  const file = await checkFile(
    user,
    fileId,
    kind,
    kind === "photo" && allowSharing,
  );
  if (file.mime.startsWith("image/")) return file;
  if (file.mime.startsWith("video/") && file.poster_name)
    return { ...file, mime: "image/jpeg", stored_name: file.poster_name };
  throw new HttpError(404, "Preview not available.");
}

function checkLinks(input: Update, kind: Category) {
  if (
    (kind !== "photo" && (input.bodyId || input.allowSharing)) ||
    (kind !== "recording" &&
      (input.setPageId || input.sessionId || input.exerciseId))
  )
    throw new HttpError(
      422,
      "These options are unavailable for this media category.",
    );
}
function takeLinks(
  input: Update,
  current: MediaLinks = emptyLinks,
): MediaLinks {
  return {
    exerciseId:
      input.exerciseId === undefined ? current.exerciseId : input.exerciseId,
    sessionId:
      input.sessionId === undefined ? current.sessionId : input.sessionId,
    setPageId:
      input.setPageId === undefined ? current.setPageId : input.setPageId,
    bodyId: input.bodyId === undefined ? current.bodyId : input.bodyId,
    setId: null,
    setIdentity: null,
  };
}

export async function createMedia(user: string, area: Area, input: Create) {
  await authorizeMedia(user, area);
  if (area !== areaFor(input.category))
    throw new HttpError(422, "Invalid media category.");
  if ((input.category === "analysis") !== Boolean(input.parentId))
    throw new HttpError(422, "An analysis requires a parent recording.");
  if (
    input.parentId &&
    (await ownedMedia(user, area, input.parentId)).category !== "recording"
  )
    throw new HttpError(422, "Choose a recording as the parent.");
  checkLinks(input, input.category);
  const allowSharing = input.allowSharing === true;
  const file = await checkFile(
    user,
    input.fileId,
    input.category,
    allowSharing,
  );
  if (file.mime === "application/pdf") {
    const handle = await open(
      path.join(uploadDir, file.stored_name),
      "r",
    ).catch(() => null);
    if (!handle) throw new HttpError(404, "Library file not found.");
    try {
      const header = Buffer.alloc(5);
      await handle.read(header, 0, header.length, 0);
      if (header.toString() !== "%PDF-")
        throw new HttpError(422, "The file content does not match PDF.");
    } finally {
      await handle.close();
    }
  }
  const links = await checkedLinks(user, takeLinks(input), area);
  const mediaId = id();
  await changeLibrarySharing(user, async () => {
    await checkFile(user, input.fileId, input.category, allowSharing);
    await postgresConnection().query(
      `
      INSERT INTO library.fitness_media (id,user_id,file_id,category,day,time,perspective,notes,allow_sharing,exercise_id,session_id,
        set_page_id,set_id,set_identity,body_id,parent_id,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
    `,
      [
        mediaId,
        user,
        input.fileId,
        input.category,
        input.day,
        input.time ?? null,
        input.perspective ?? null,
        input.notes ?? "",
        allowSharing,
        links.exerciseId,
        links.sessionId,
        links.setPageId,
        links.setId,
        links.setIdentity,
        links.bodyId,
        input.parentId ?? null,
      ],
    );
  });
  return { id: mediaId };
}

export async function updateMedia(
  user: string,
  area: Area,
  mediaId: string,
  input: Update,
) {
  await authorizeMedia(user, area);
  const row = await ownedMedia(user, area, mediaId);
  checkLinks(input, row.category);
  const next = takeLinks(input, row);
  const changed =
    next.exerciseId !== row.exerciseId ||
    next.sessionId !== row.sessionId ||
    next.setPageId !== row.setPageId ||
    next.bodyId !== row.bodyId;
  const links = changed ? await checkedLinks(user, next, area) : row;
  await changeLibrarySharing(user, async () => {
    const allowSharing = input.allowSharing ?? row.allowSharing;
    if (input.allowSharing !== undefined)
      await checkFile(user, row.fileId, row.category, allowSharing);
    const result = await postgresConnection().query(
      `
      UPDATE library.fitness_media SET day=$1,time=$2,perspective=$3,notes=$4,allow_sharing=$5,exercise_id=$6,
        session_id=$7,set_page_id=$8,set_id=$9,set_identity=$10,body_id=$11,updated_at=$12
      WHERE user_id=$13 AND id=$14 AND ${epochMillis("updated_at")}=$15
    `,
      [
        input.day ?? row.day,
        input.time === undefined ? row.time : input.time,
        input.perspective === undefined
          ? (row.perspective ?? null)
          : input.perspective,
        input.notes ?? row.notes,
        allowSharing,
        links.exerciseId,
        links.sessionId,
        links.setPageId,
        links.setId,
        links.setIdentity,
        links.bodyId,
        new Date(Math.max(now(), Math.ceil(row.updatedAt) + 1)),
        user,
        mediaId,
        row.updatedAt,
      ],
    );
    if (!result.rowCount)
      throw new HttpError(409, "This attachment changed. Refresh and retry.");
  });
  return { id: mediaId };
}

export async function removeMedia(user: string, area: Area, mediaId: string) {
  await authorizeMedia(user, area);
  await changeLibrarySharing(user, async () => {
    await ownedMedia(user, area, mediaId);
    await postgresConnection().query(
      "DELETE FROM library.fitness_media WHERE id=$1 AND user_id=$2",
      [mediaId, user],
    );
  });
  return { deleted: true };
}

export async function listMedia(
  user: string,
  area: Area,
  input: Filters,
  browser = false,
) {
  await authorizeMedia(user, area);
  const conditions = ["m.user_id=$1", mediaWhere(area), live];
  const values: (string | string[] | number)[] = [user];
  for (const [field, value] of [
    ["m.id=", input.id],
    ["m.category=", input.category],
    ["m.parent_id=", input.parentId],
    ["m.session_id=", input.sessionId],
    ["m.set_page_id=", input.setPageId],
    ["m.day>=", input.from],
    ["m.day<=", input.to],
  ])
    if (value) {
      values.push(value);
      conditions.push(field + "$" + values.length);
    }
  let refs: Awaited<ReturnType<typeof trainingReferences>> | null = null;
  if (input.exerciseId) {
    // Older rows without a source exercise ID use one exact set page as an
    // anchor. Expand a filter across the current history of that exercise.
    const keys = new Set([input.exerciseId]);
    if (input.exerciseId.startsWith("page:")) {
      refs = await trainingReferences(user);
      const series = refs.exercises.get(input.exerciseId)?.[0]?.exercise.series;
      if (series)
        for (const [key, entries] of refs.exercises) {
          if (
            key.startsWith("page:") &&
            entries.some((entry) => entry.exercise.series === series)
          )
            keys.add(key);
        }
    }
    values.push([...keys]);
    conditions.push(`m.exercise_id=ANY($${values.length}::text[])`);
  }
  if (input.from && input.to && input.from > input.to)
    throw new HttpError(400, "Choose a valid date range.");
  if (!input.id && !input.category && !input.parentId)
    conditions.push("m.parent_id IS NULL");
  const { rows } = await postgresConnection().query<Item>(
    `SELECT ${columns},
    f.original_name AS name,f.mime,f.status,f.size::float8 AS size,f.poster_name AS poster,f.visibility,
    (SELECT COUNT(*)::integer FROM library.fitness_media a WHERE a.parent_id=m.id AND a.user_id=m.user_id) AS "attachmentCount"
    ${from} WHERE ${conditions.join(" AND ")} ORDER BY m.day DESC,m.time DESC NULLS LAST,m.created_at DESC,m.id
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}
  `,
    [...values, input.limit + 1, input.offset],
  );
  const page = rows.slice(0, input.limit);
  const dates = page.map((row) => row.day);
  const photos =
    area === "body" && page.length
      ? await photoReferences(
          user,
          page.some((row) => !!row.bodyId),
          dates.at(-1),
          dates[0],
        )
      : null;
  const training =
    area === "training" &&
    page.some((row) => row.sessionId || row.exerciseId || row.setPageId)
      ? (refs ?? (await trainingReferences(user)))
      : null;
  return {
    items: page.map(({ setIdentity: _identity, poster, ...row }) => {
      const base = `/api/fitness-media/${area}/items/${row.id}`;
      return {
        ...row,
        allowSharing: Boolean(row.allowSharing),
        weight: photos?.weights.get(row.day) ?? null,
        measurement: row.bodyId
          ? (photos?.measurements.get(row.bodyId) ?? null)
          : null,
        training:
          training && (row.sessionId || row.exerciseId || row.setPageId)
            ? describeTraining({ ...row, setIdentity: _identity }, training)
            : null,
        ...(browser && {
          mediaUrl: base + "/media",
          downloadUrl: base + "/download",
          posterUrl: poster ? base + "/poster" : null,
        }),
      };
    }),
    nextOffset: rows.length > input.limit ? input.offset + input.limit : null,
  };
}

export async function attachmentCounts(user: string) {
  await authorizeMedia(user, "training");
  const { rows } = await postgresConnection().query<{
    pageId: string;
    setId: string | null;
    identity: string | null;
    count: number;
  }>(
    `
    SELECT m.set_page_id AS "pageId",m.set_id AS "setId",m.set_identity AS identity,COUNT(*)::integer AS count
    ${from} WHERE m.user_id=$1 AND m.set_page_id IS NOT NULL AND ${live}
    GROUP BY m.set_page_id,m.set_id,m.set_identity
  `,
    [user],
  );
  if (!rows.length) return { sets: rows };
  const refs = await trainingReferences(user);
  const counts = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const match = resolveTrainingSet(
      { setPageId: row.pageId, setId: row.setId, setIdentity: row.identity },
      refs,
    );
    const identity = match?.set.mediaIdentity ?? row.identity;
    const key = JSON.stringify([row.pageId, row.setId, identity]);
    const set = counts.get(key);
    if (set) set.count += row.count;
    else counts.set(key, { ...row, identity });
  }
  return { sets: [...counts.values()] };
}

export async function mediaFile(user: string, area: Area, mediaId: string) {
  await authorizeMedia(user, area);
  return fileFor(user, (await ownedMedia(user, area, mediaId)).fileId);
}

export async function recordingForShare(user: string, mediaId: string) {
  const row = await ownedMedia(user, "training", mediaId);
  const file = await fileFor(user, row.fileId);
  if (
    row.category !== "recording" ||
    !file.mime.startsWith("video/") ||
    !inlineTypes.has(file.mime) ||
    file.status !== "ready" ||
    !file.final_hash
  )
    throw new HttpError(422, "Choose a playable training video to share.");
  return row;
}

export async function exportFitnessMedia(user: string) {
  return (
    await postgresConnection().query<MediaRow>(
      `SELECT ${columns} FROM library.fitness_media m WHERE m.user_id=$1 ORDER BY m.created_at,m.id`,
      [user],
    )
  ).rows;
}
