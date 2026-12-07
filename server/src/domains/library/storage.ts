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
import { db } from "../../shared/database.js";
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
  const used =
    Number(
      db
        .prepare<unknown[], { total: number }>(
          "SELECT COALESCE(SUM(size),0) total FROM files",
        )
        .get()!.total,
    ) +
    Number(
      db
        .prepare<unknown[], { total: number }>(
          "SELECT COALESCE(SUM(received_size),0) total FROM pending_uploads",
        )
        .get()!.total,
    ) +
    archivedImageBytes();
  const reserved = Number(
    db
      .prepare<unknown[], { total: number }>(
        "SELECT COALESCE(SUM(expected_size-received_size),0) total FROM pending_uploads",
      )
      .get()!.total,
  );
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

let reservationQueue: Promise<unknown> = Promise.resolve();
export const reserveCapacity = (size: number, reserve: () => unknown, limit = maxBytes) => {
  const operation = reservationQueue.then(async () => {
    await assertCapacity(size, limit);
    return reserve();
  });
  reservationQueue = operation.catch(() => undefined);
  return operation;
};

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
  if (!record.mime.startsWith("video/")) return record;
  try {
    await assertCapacity(record.size, uploadPolicy(record.user_id).maxBytes);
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
      db.prepare("UPDATE files SET stored_name=?,mime=?,size=? WHERE id=?").run(
        convertedName,
        "video/mp4",
        convertedInfo.size,
        record.id,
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
      db.prepare("UPDATE files SET size=? WHERE id=?").run(
        mutedInfo.size,
        record.id,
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
      db.prepare("UPDATE files SET size=? WHERE id=?").run(
        optimizedInfo.size,
        record.id,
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
    db.prepare("UPDATE files SET poster_name=? WHERE id=?").run(
      posterName,
      record.id,
    );
    record.poster_name = posterName;
  } catch {
    /* Poster creation is optional. */
  }
  return record;
};

let mediaQueue: Promise<unknown> = Promise.resolve();
const processMedia = (
  record: Models.FileRecord,
  transcode = false,
  muteAudio = false,
) => {
  const operation = mediaQueue.then(() =>
    processMediaNow(record, transcode, muteAudio),
  );
  mediaQueue = operation.catch(() => undefined);
  return operation;
};

const finalizeNow = async ({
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
}: Models.FinalizeOptions) => {
  if (mediaTypes.has(mime) && !(await inspectFile(temporary, mime)))
    throw badRequest(
      "The file content does not match its declared media type.",
    );
  const sourceHash = await hashFile(temporary);
  const safeOriginalName = path
    .basename(originalName || "upload")
    .slice(0, 240);
  if (visibility !== "protected" && expiresAt === null) {
    const duplicate = db
      .prepare<unknown[], Models.FileRecord>(
        "SELECT * FROM files WHERE user_id=? AND source_hash=? AND source_mime=? AND original_name=? AND visibility=? AND expires_at IS NULL AND transcode=? AND keep_location=? AND mute_audio=? AND status='ready' LIMIT 1",
      )
      .get(
        userId,
        sourceHash,
        mime,
        safeOriginalName,
        visibility,
        transcode ? 1 : 0,
        keepLocation ? 1 : 0,
        muteAudio ? 1 : 0,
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
        ["-overwrite_original", "-GPS:All=", "-Location:All=", "-GPSLatitude=", "-GPSLongitude=", "-GPSAltitude=",
          "-GPSCoordinates=", "-LocationInformation=", "-LocationName=", "-LocationCreated=", "-LocationShown=", temporary],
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
  db.prepare(
    "INSERT INTO files (id,stored_name,original_name,mime,size,created_at,expires_at,visibility,password_hash,user_id,status,source_hash,source_mime,transcode,keep_location,mute_audio) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    record.id,
    record.stored_name,
    record.original_name,
    record.mime,
    record.size,
    record.created_at,
    record.expires_at,
    record.visibility,
    record.password_hash,
    record.user_id,
    record.status,
    record.source_hash,
    record.source_mime,
    record.transcode,
    record.keep_location,
    record.mute_audio,
  );
  try {
    await rename(temporary, path.join(uploadDir, storedName));
  } catch (error) {
    db.prepare("DELETE FROM files WHERE id=?").run(record.id);
    throw error;
  }
  try {
    await processMedia(record, transcode, muteAudio);
    record.final_hash = await hashFile(
      path.join(uploadDir, record.stored_name),
    );
    db.prepare("UPDATE files SET final_hash=? WHERE id=?").run(
      record.final_hash,
      record.id,
    );
  } catch (error) {
    await rm(path.join(uploadDir, record.stored_name), { force: true });
    if (record.poster_name)
      await rm(path.join(uploadDir, record.poster_name), { force: true });
    db.prepare("DELETE FROM files WHERE id=?").run(record.id);
    throw error;
  }
  return record;
};

export const ensureFinalHash = async (record: Models.FileRecord) => {
  if (record.final_hash) return record.final_hash;
  const finalHash = await hashFile(path.join(uploadDir, record.stored_name));
  db.prepare("UPDATE files SET final_hash=? WHERE id=?").run(
    finalHash,
    record.id,
  );
  record.final_hash = finalHash;
  return finalHash;
};

let finalizeQueue: Promise<unknown> = Promise.resolve();
export const finalize = (options: Models.FinalizeOptions) => {
  const operation = finalizeQueue.then(() => finalizeNow(options));
  finalizeQueue = operation.catch(() => undefined);
  return operation;
};

export const cleanup = async () => {
  db.prepare("DELETE FROM completed_uploads WHERE created_at<=?").run(now() - 86400000);
  db.prepare(
    "DELETE FROM bundles WHERE expires_at IS NOT NULL AND expires_at<=?",
  ).run(now());
  const expired = db
    .prepare<unknown[], Models.FileRecord>(
      "SELECT * FROM files WHERE expires_at IS NOT NULL AND expires_at<=?",
    )
    .all(now());
  for (const file of expired) {
    await rm(path.join(uploadDir, file.stored_name), { force: true });
    if (file.poster_name)
      await rm(path.join(uploadDir, file.poster_name), { force: true });
    db.prepare("DELETE FROM files WHERE id=?").run(file.id);
  }
  const abandoned = db
    .prepare<unknown[], Models.PendingUpload>(
      "SELECT * FROM pending_uploads WHERE created_at<=?",
    )
    .all(now() - 86400000);
  for (const item of abandoned) {
    await rm(path.join(tempDir, item.temp_name), { force: true });
    db.prepare("DELETE FROM pending_uploads WHERE id=?").run(item.id);
  }
  const referenced = new Set(
    db
      .prepare<unknown[], Models.PendingUpload>(
        "SELECT temp_name FROM pending_uploads",
      )
      .all()
      .map((item) => item.temp_name),
  );
  for (const entry of await readdir(tempDir, { withFileTypes: true })) {
    if (!entry.isFile() || referenced.has(entry.name)) continue;
    const filename = path.join(tempDir, entry.name);
    if ((await stat(filename)).mtimeMs <= now() - 86400000)
      await rm(filename, { force: true });
  }
};
