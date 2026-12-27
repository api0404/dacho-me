import { serialize } from "../../shared/serialize.js";
import { archivedImageBytes } from "../identity/archived-projects.js";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  dataDir,
  extensionFor,
  maxBytes,
  mediaTypes,
  minFreeBytes,
  quotaBytes,
  tempDir,
  uploadDir,
} from "../../shared/config.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { fileColumns } from "./records.js";
import { cleanupAccountFiles } from "../identity/account-deletion.js";
import { badRequest, HttpError } from "../../shared/errors.js";
import { id, now } from "../../shared/security.js";
import type * as Models from "../../shared/types.js";

import { uploadPolicy } from "./access.js";

const run = promisify(execFile);

export const hashFile = (filename: string) =>
  new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filename);
    stream.on("data", (piece) => hash.update(piece));
    stream.once("error", reject);
    stream.once("end", () => resolve(hash.digest("hex")));
  });

const validSignature = (bytes: Buffer, type: string) => {
  if (type === "image/jpeg")
    return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (type === "image/png")
    return bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (type === "image/gif")
    return ["GIF87a", "GIF89a"].includes(
      bytes.subarray(0, 6).toString("ascii"),
    );
  if (type === "image/webp")
    return (
      bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP"
    );
  if (type === "image/avif")
    return (
      bytes.subarray(4, 8).toString("ascii") === "ftyp" &&
      ["avif", "avis"].includes(bytes.subarray(8, 12).toString("ascii"))
    );
  if (["image/heic", "image/heif"].includes(type))
    return (
      bytes.subarray(4, 8).toString("ascii") === "ftyp" &&
      ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(
        bytes.subarray(8, 12).toString("ascii"),
      )
    );
  if (["video/mp4", "video/quicktime"].includes(type))
    return bytes.subarray(4, 8).toString("ascii") === "ftyp";
  if (["video/webm", "video/x-matroska"].includes(type))
    return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (type === "video/x-msvideo")
    return (
      bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "AVI "
    );
  return false;
};

const inspectFile = async (filename: string, mime: string) => {
  const handle = await open(filename, "r");
  try {
    const header = Buffer.alloc(16);
    await handle.read(header, 0, header.length, 0);
    return validSignature(header, mime);
  } finally {
    await handle.close();
  }
};

export const storage = async () => {
  const [
    {
      rows: [totals],
    },
    archiveBytes,
  ] = await Promise.all([
    postgresConnection().query<{ used: string; reserved: string }>(`
      SELECT (SELECT coalesce(sum(size),0) FROM library.files) + coalesce(sum(received_size),0) AS used,
        coalesce(sum(expected_size-received_size),0) AS reserved FROM library.pending_uploads
    `),
    archivedImageBytes(),
  ]);
  const used = Number(totals!.used) + archiveBytes,
    reserved = Number(totals!.reserved);
  const filesystem = await statfs(dataDir);
  return {
    used,
    reserved,
    quota: quotaBytes,
    free: Number(filesystem.bavail) * Number(filesystem.bsize),
    minimumFree: minFreeBytes,
  };
};

export const assertCapacity = async (size: number, limit = maxBytes) => {
  const current = await storage();
  if (size > limit)
    throw new HttpError(
      413,
      `Files must be ${Math.floor(limit / 1024 / 1024)} MB or smaller.`,
    );
  if (current.used + current.reserved + size > quotaBytes)
    throw new HttpError(507, "Storage quota would be exceeded.");
  if (current.free - size < minFreeBytes)
    throw new HttpError(507, "The server is low on disk space.");
};

export function reserveCapacity<T>(
  size: number,
  reserve: () => Promise<T>,
  limit = maxBytes,
) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('library-storage-capacity', 0))",
    );
    await assertCapacity(size, limit);
    return reserve();
  });
}

const expiryDurations: Record<string, number> = {
  "1h": 3600000,
  "1d": 86400000,
  "2d": 172800000,
  "7d": 604800000,
  "30d": 2592000000,
};
export const expiryFrom = (value = "permanent") =>
  expiryDurations[value] ? now() + expiryDurations[value] : null;

const processMediaNow = async (
  record: Models.FileRecord,
  transcode = false,
  muteAudio = false,
) => {
  try {
    await assertCapacity(
      record.size,
      (await uploadPolicy(record.user_id)).maxBytes,
    );
  } catch (error) {
    if (muteAudio)
      throw new HttpError(
        507,
        "The video was not published because there is not enough space to remove its audio safely.",
      );
    return record;
  }
  let filename = path.join(uploadDir, record.stored_name);
  let audioRemoved = false;
  if (transcode && record.mime !== "video/mp4") {
    const convertedName = `${record.id}.mp4`;
    const converted = path.join(uploadDir, `${convertedName}.converting`);
    try {
      const audioArguments = muteAudio ? ["-an"] : ["-c:a", "aac"];
      await run(
        "ffmpeg",
        [
          "-loglevel",
          "error",
          "-y",
          "-i",
          filename,
          "-c:v",
          "libx264",
          "-preset",
          "medium",
          "-crf",
          "22",
          "-pix_fmt",
          "yuv420p",
          ...audioArguments,
          "-movflags",
          "+faststart",
          "-fs",
          String(record.size),
          "-f",
          "mp4",
          converted,
        ],
        { timeout: 60 * 60 * 1000 },
      );
      await rm(filename);
      filename = path.join(uploadDir, convertedName);
      await rename(converted, filename);
      const convertedInfo = await stat(filename);
      await postgresConnection().query(
        "UPDATE library.files SET stored_name=$1,mime=$2,size=$3 WHERE id=$4",
        [convertedName, "video/mp4", convertedInfo.size, record.id],
      );
      record.stored_name = convertedName;
      record.mime = "video/mp4";
      record.size = convertedInfo.size;
      audioRemoved = muteAudio;
    } catch {
      await rm(converted, { force: true });
    }
  }
  if (muteAudio && !audioRemoved) {
    const extension = path.extname(record.stored_name) || ".video";
    const muted = `${filename}.muting${extension}`;
    try {
      const fastStart =
        record.mime === "video/mp4" ? ["-movflags", "+faststart"] : [];
      await run(
        "ffmpeg",
        [
          "-loglevel",
          "error",
          "-y",
          "-i",
          filename,
          "-map",
          "0:v:0",
          "-map_metadata",
          "0",
          "-c:v",
          "copy",
          "-an",
          ...fastStart,
          muted,
        ],
        { timeout: 10 * 60 * 1000 },
      );
      await rename(muted, filename);
      const mutedInfo = await stat(filename);
      await postgresConnection().query(
        "UPDATE library.files SET size=$1 WHERE id=$2",
        [mutedInfo.size, record.id],
      );
      record.size = mutedInfo.size;
    } catch {
      await rm(muted, { force: true });
      throw new HttpError(
        500,
        "The video was not published because its audio could not be removed safely.",
      );
    }
  }
  if (record.mime === "video/mp4") {
    const optimized = `${filename}.optimized.mp4`;
    try {
      await run(
        "ffmpeg",
        [
          "-loglevel",
          "error",
          "-y",
          "-i",
          filename,
          "-c",
          "copy",
          "-movflags",
          "+faststart",
          optimized,
        ],
        { timeout: 10 * 60 * 1000 },
      );
      await rename(optimized, filename);
      const optimizedInfo = await stat(filename);
      await postgresConnection().query(
        "UPDATE library.files SET size=$1 WHERE id=$2",
        [optimizedInfo.size, record.id],
      );
      record.size = optimizedInfo.size;
    } catch {
      await rm(optimized, { force: true });
    }
  }
  const posterName = `${record.id}.poster.jpg`;
  try {
    await run(
      "ffmpeg",
      [
        "-loglevel",
        "error",
        "-y",
        "-ss",
        "1",
        "-i",
        filename,
        "-frames:v",
        "1",
        "-vf",
        "scale=640:-2",
        path.join(uploadDir, posterName),
      ],
      { timeout: 2 * 60 * 1000 },
    );
    await postgresConnection().query(
      "UPDATE library.files SET poster_name=$1 WHERE id=$2",
      [posterName, record.id],
    );
    record.poster_name = posterName;
  } catch {
    /* Poster creation is optional. */
  }
  return record;
};

// A conversion can take up to an hour. It has its own queue, so it only delays
// other conversions, and one conversion plus one short step run at a time.
const processMedia = async (
  record: Models.FileRecord,
  transcode = false,
  muteAudio = false,
) => {
  if (!record.mime.startsWith("video/")) return record;
  const convert = transcode && record.mime !== "video/mp4";
  return serialize(convert ? "media:convert" : "media:short", () =>
    processMediaNow(record, transcode, muteAudio),
  );
};

const finalizeNow = async (
  sourceHash: string,
  {
    temporary,
    originalName,
    mime,
    size,
    visibility,
    expiresAt,
    passwordHash,
    userId,
    transcode = false,
    keepLocation = false,
    muteAudio = false,
  }: Models.FinalizeOptions,
) => {
  const safeOriginalName = path
    .basename(originalName || "upload")
    .slice(0, 240);
  if (visibility !== "protected" && expiresAt === null) {
    const {
      rows: [duplicate],
    } = await postgresConnection().query<Models.FileRecord>(
      `
      SELECT ${fileColumns} FROM library.files f WHERE f.user_id=$1 AND f.source_hash=$2 AND f.source_mime=$3
        AND f.original_name=$4 AND f.visibility=$5 AND f.expires_at IS NULL AND f.transcode=$6
        AND f.keep_location=$7 AND f.mute_audio=$8 AND f.status='ready' LIMIT 1
    `,
      [
        userId,
        sourceHash,
        mime,
        safeOriginalName,
        visibility,
        transcode,
        keepLocation,
        muteAudio,
      ],
    );
    if (duplicate) {
      await rm(temporary, { force: true });
      return { ...duplicate, duplicate: true };
    }
  }
  if (mediaTypes.has(mime) && !keepLocation) {
    try {
      await run(
        "exiftool",
        [
          "-overwrite_original",
          "-GPS:All=",
          "-Location:All=",
          "-GPSLatitude=",
          "-GPSLongitude=",
          "-GPSAltitude=",
          "-GPSCoordinates=",
          "-LocationInformation=",
          "-LocationName=",
          "-LocationCreated=",
          "-LocationShown=",
          temporary,
        ],
        { timeout: 2 * 60 * 1000 },
      );
      size = (await stat(temporary)).size;
    } catch {
      throw new HttpError(
        500,
        "The upload was not published because its location metadata could not be removed safely.",
      );
    }
  }
  const fileId = id();
  const storedName = `${fileId}.${extensionFor(mime, originalName)}`;
  const record: Models.FileRecord = {
    id: fileId,
    stored_name: storedName,
    original_name: safeOriginalName,
    mime,
    size,
    created_at: now(),
    expires_at: expiresAt,
    visibility,
    password_hash: passwordHash,
    user_id: userId,
    poster_name: null,
    status: "ready",
    source_hash: sourceHash,
    source_mime: mime,
    transcode: transcode ? 1 : 0,
    keep_location: keepLocation ? 1 : 0,
    mute_audio: muteAudio ? 1 : 0,
  };
  const db = postgresConnection();
  await db.query(
    `
    INSERT INTO library.files (id,stored_name,original_name,mime,size,created_at,expires_at,visibility,password_hash,
      user_id,status,source_hash,source_mime,transcode,keep_location,mute_audio)
    VALUES ($1,$2,$3,$4,$5,$15,$6,$7,$8,$9,'processing',$10,$11,$12,$13,$14)
  `,
    [
      fileId,
      storedName,
      safeOriginalName,
      mime,
      size,
      expiresAt === null ? null : new Date(expiresAt),
      visibility,
      passwordHash,
      userId,
      sourceHash,
      mime,
      transcode,
      keepLocation,
      muteAudio,
      new Date(record.created_at),
    ],
  );
  try {
    await rename(temporary, path.join(uploadDir, storedName));
  } catch (error) {
    await db.query("DELETE FROM library.files WHERE id=$1", [record.id]);
    throw error;
  }
  try {
    await processMedia(record, transcode, muteAudio);
    record.final_hash = await hashFile(
      path.join(uploadDir, record.stored_name),
    );
    await db.query(
      "UPDATE library.files SET final_hash=$1,status='ready' WHERE id=$2",
      [record.final_hash, record.id],
    );
  } catch (error) {
    await rm(path.join(uploadDir, record.stored_name), { force: true });
    if (record.poster_name)
      await rm(path.join(uploadDir, record.poster_name), { force: true });
    await db.query("DELETE FROM library.files WHERE id=$1", [record.id]);
    throw error;
  }
  return record;
};

export const ensureFinalHash = async (record: Models.FileRecord) => {
  if (record.final_hash) return record.final_hash;
  const finalHash = await hashFile(path.join(uploadDir, record.stored_name));
  await postgresConnection().query(
    "UPDATE library.files SET final_hash=$1 WHERE id=$2",
    [finalHash, record.id],
  );
  record.final_hash = finalHash;
  return finalHash;
};

export const finalize = async (options: Models.FinalizeOptions) => {
  const { temporary, mime, userId } = options;
  if (mediaTypes.has(mime) && !(await inspectFile(temporary, mime)))
    throw badRequest(
      "The file content does not match its declared media type.",
    );
  const sourceHash = await hashFile(temporary);
  // Identical files wait for each other so that a duplicate is recognized.
  return serialize(`finalize:${userId}:${sourceHash}`, () =>
    finalizeNow(sourceHash, options),
  );
};

export const cleanup = async () => {
  const db = postgresConnection();
  await inTransaction(postgresPool(), async (client) => {
    await client.query(
      "DELETE FROM library.completed_uploads WHERE created_at<=CURRENT_TIMESTAMP-interval '24 hours'",
    );
    await client.query(
      "DELETE FROM library.collections WHERE expires_at<=CURRENT_TIMESTAMP",
    );
    await client.query(`
      WITH expired AS (
        DELETE FROM library.files WHERE expires_at<=CURRENT_TIMESTAMP
          OR (status='processing' AND created_at<=CURRENT_TIMESTAMP-interval '24 hours')
        RETURNING stored_name,poster_name
      ), abandoned AS (
        DELETE FROM library.pending_uploads WHERE created_at<=CURRENT_TIMESTAMP-interval '24 hours' RETURNING temp_name
      )
      INSERT INTO core.account_disk_cleanup (directory,name)
      SELECT 'upload',stored_name FROM expired UNION ALL SELECT 'upload',poster_name FROM expired WHERE poster_name IS NOT NULL
      UNION ALL SELECT 'pending',temp_name FROM abandoned ON CONFLICT DO NOTHING
    `);
  });
  await cleanupAccountFiles();
  const { rows } = await db.query<{ temp_name: string }>(
    "SELECT temp_name FROM library.pending_uploads",
  );
  const referenced = new Set(rows.map((item) => item.temp_name));
  for (const entry of await readdir(tempDir, { withFileTypes: true })) {
    if (!entry.isFile() || referenced.has(entry.name)) continue;
    const filename = path.join(tempDir, entry.name);
    try {
      if ((await stat(filename)).mtimeMs <= now() - 86400000)
        await rm(filename, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
};
