import Busboy from "busboy";
import type { FastifyReply } from "fastify";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, open, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { dataDir, maxBytes } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { badRequest, conflict, HttpError } from "../../shared/errors.js";
import type * as Models from "../../shared/types.js";

import { id, now } from "../../shared/security.js";
import { assertCapacity } from "../library/storage.js";

const imageDir = path.join(dataDir, "landmark-images");
const pendingDir = path.join(dataDir, "pending");
await mkdir(imageDir, { recursive: true });

const allowedMimes = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);
const columns =
  "id,slug,name,image_name,image_original_name,image_mime,image_size,image_width,image_height,project_json,revision,created_at,updated_at,user_id";
const imageColumns =
  "project_id,view,image_name,image_original_name,image_mime,image_size,image_width,image_height";

const validSignature = async (filename: string, mime: string) => {
  const handle = await open(filename, "r");
  try {
    const bytes = Buffer.alloc(12);
    await handle.read(bytes, 0, bytes.length, 0);
    if (mime === "image/jpeg")
      return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    if (mime === "image/png")
      return bytes
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    return (
      bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP"
    );
  } finally {
    await handle.close();
  }
};

const cleanName = (value: unknown) =>
  String(value || "Untitled project")
    .trim()
    .slice(0, 100) || "Untitled project";
const canonicalProject = (project: Models.ProjectDocument) =>
  project?.schemaVersion === 2 &&
  project?.measurementSpec?.schema === "dacho-faceiq-landmarking-spec" &&
  project?.measurementSpec?.version === 1 &&
  project.views &&
  Object.keys(project.views).some((view) =>
    ["front", "profile"].includes(view),
  );
const parseProject = (value: unknown) => {
  let project: Models.ProjectDocument;
  try {
    project = typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    throw badRequest("Project data is not valid JSON.");
  }
  if (!canonicalProject(project))
    throw badRequest("Project data is not the canonical FaceIQ schema.");
  if (JSON.stringify(project).length > 2 * 1024 * 1024)
    throw new HttpError(413, "Project data is too large.");
  for (const [view, state] of Object.entries(project.views))
    if (!["front", "profile"].includes(view) || state?.view !== view)
      throw badRequest("Project view data is invalid.");
  return project;
};

const allocateSlug = (name: string) => {
  const base =
    cleanName(name)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 42) || "face";
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = `${base}-${id().slice(0, 6).toLowerCase()}`;
    if (
      !db
        .prepare<unknown[], Models.ProjectRecord>(
          "SELECT 1 FROM landmark_projects WHERE slug=?",
        )
        .get(candidate)
    )
      return candidate;
  }
  throw new HttpError(503, "Could not allocate a project slug.");
};

const projectImages = (projectId: string) =>
  db
    .prepare<unknown[], Models.ProjectImageRecord>(
      `SELECT ${imageColumns} FROM landmark_project_images WHERE project_id=? ORDER BY view`,
    )
    .all(projectId);
const imagePayload = (record: Models.ProjectImageRecord) => ({
  filename: record.image_original_name,
  mime: record.image_mime,
  size: record.image_size,
  width: record.image_width,
  height: record.image_height,
  url: `/landmark-api/projects/${record.project_id}/image/${record.view}`,
});

const transaction = (operation: () => unknown) => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
};

const publicProject = (record: Models.ProjectRecord, includeData = false) => {
  const project: Models.ProjectDocument = JSON.parse(record.project_json);
  const images = Object.fromEntries(
    projectImages(record.id).map((image) => [image.view, imagePayload(image)]),
  );
  return {
    id: record.id,
    slug: record.slug,
    name: record.name,
    activeView: project.activeView || Object.keys(project.views)[0],
    views: images,
    landmarkCount: Object.values(project.views || {}).reduce(
      (sum, state) => sum + Object.keys(state.landmarks || {}).length,
      0,
    ),
    revision: record.revision,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    ...(includeData ? { project } : {}),
  };
};

const receiveUpload = async (request: Models.ApiRequest) => {
  const contentLength = Number(request.headers["content-length"]);
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0)
    throw new HttpError(411, "A valid Content-Length header is required.");
  if (contentLength > maxBytes + 3 * 1024 * 1024)
    throw new HttpError(413, "Upload is too large.");
  await assertCapacity(contentLength);
  const temporary = path.join(pendingDir, `${id()}.landmark-upload`);
  const parsed = await new Promise<ReceivedImage>((resolve, reject) => {
    let originalName = "image";
    let mime = "";
    let size = 0;
    let projectText = "";
    let name = "";
    let view = "";
    let revision = "";
    let filePromise: Promise<void> | undefined;
    let truncated = false;
    const parser = Busboy({
      headers: request.headers,
      limits: {
        files: 1,
        fileSize: maxBytes,
        fields: 4,
        fieldSize: 2 * 1024 * 1024,
        parts: 6,
      },
    });
    parser.on("field", (key, value) => {
      if (key === "project") projectText = value;
      if (key === "name") name = value;
      if (key === "view") view = value;
      if (key === "revision") revision = value;
    });
    parser.on("file", (_key, stream, info) => {
      originalName = path.basename(info.filename || "image").slice(0, 240);
      mime = info.mimeType;
      stream.on("data", (chunk) => {
        size += chunk.length;
      });
      stream.on("limit", () => {
        truncated = true;
      });
      filePromise = pipeline(
        stream,
        createWriteStream(temporary, { flags: "wx", mode: 0o600 }),
      );
      filePromise.catch(() => undefined);
    });
    parser.once("error", reject);
    parser.once("finish", async () => {
      try {
        await filePromise;
        if (!filePromise || !size) throw badRequest("An image is required.");
        if (truncated) throw new HttpError(413, "Image is too large.");
        resolve({
          originalName,
          mime,
          size,
          projectText,
          name,
          view,
          revision,
          temporary,
        });
      } catch (error) {
        reject(error);
      }
    });
    request.raw.once("aborted", () =>
      reject(badRequest("Upload interrupted.")),
    );
    request.raw.pipe(parser);
  });
  if (
    !allowedMimes.has(parsed.mime) ||
    !(await validSignature(temporary, parsed.mime))
  ) {
    await rm(temporary, { force: true });
    throw badRequest("Only valid JPEG, PNG, and WebP images are supported.");
  }
  return parsed;
};

export const listLandmarkProjects = (
  response: FastifyReply,
  userId: string,
) => {
  const projects = db
    .prepare<unknown[], Models.ProjectRecord>(
      `SELECT ${columns} FROM landmark_projects WHERE user_id=? ORDER BY updated_at DESC`,
    )
    .all(userId)
    .filter((record) => {
      try {
        return canonicalProject(JSON.parse(record.project_json));
      } catch {
        return false;
      }
    })
    .map((record) => publicProject(record));
  return response.code(200).send({ projects });
};

export const getLandmarkProject = (
  response: FastifyReply,
  projectId: string,
  userId: string,
) => {
  const record = db
    .prepare<unknown[], Models.ProjectRecord>(
      `SELECT ${columns} FROM landmark_projects WHERE id=? AND user_id=?`,
    )
    .get(projectId, userId);
  if (!record || !canonicalProject(JSON.parse(record.project_json)))
    return response.code(404).send({ error: "Project not found." });
  return response.code(200).send({ project: publicProject(record, true) });
};

export const serveLandmarkImage = async (
  request: Models.ApiRequest,
  response: FastifyReply,
  projectId: string,
  view: string,
  userId: string,
) => {
  const record = db
    .prepare<unknown[], Models.ProjectImageRecord>(
      `SELECT i.${imageColumns.split(",").join(",i.")} FROM landmark_project_images i JOIN landmark_projects p ON p.id=i.project_id WHERE i.project_id=? AND i.view=? AND p.user_id=?`,
    )
    .get(projectId, view, userId);
  if (!record)
    return response.code(404).send({ error: "Project image not found." });
  const filename = path.join(imageDir, record.image_name);
  const info = await stat(filename);
  response.code(200).headers({
    "Content-Type": record.image_mime,
    "Content-Length": info.size,
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(record.image_original_name)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.method === "HEAD") return response.send();
  return response.send(createReadStream(filename));
};

export const createLandmarkProject = async (
  request: Models.ApiRequest,
  response: FastifyReply,
  principal: Models.Principal,
) => {
  const parsed = await receiveUpload(request);
  try {
    const project = parseProject(parsed.projectText);
    const view = ["front", "profile"].includes(parsed.view)
      ? parsed.view
      : project.activeView;
    const state = project.views[view];
    const width = Number(state?.image?.width);
    const height = Number(state?.image?.height);
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1
    )
      throw badRequest("Image dimensions are invalid.");
    const projectId = id();
    const imageName = `${projectId}-${view}.${allowedMimes.get(parsed.mime)}`;
    const timestamp = now();
    const name = cleanName(parsed.name);
    const slug = allocateSlug(name);
    await rename(parsed.temporary, path.join(imageDir, imageName));
    try {
      transaction(() => {
        db.prepare(
          "INSERT INTO landmark_projects (id,slug,name,image_name,image_original_name,image_mime,image_size,image_width,image_height,project_json,revision,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?,?)",
        ).run(
          projectId,
          slug,
          name,
          imageName,
          parsed.originalName,
          parsed.mime,
          parsed.size,
          width,
          height,
          JSON.stringify(project),
          timestamp,
          timestamp,
          principal.id,
        );
        db.prepare(
          "INSERT INTO landmark_project_images (project_id,view,image_name,image_original_name,image_mime,image_size,image_width,image_height) VALUES (?,?,?,?,?,?,?,?)",
        ).run(
          projectId,
          view,
          imageName,
          parsed.originalName,
          parsed.mime,
          parsed.size,
          width,
          height,
        );
      });
    } catch (error) {
      await rm(path.join(imageDir, imageName), { force: true });
      throw error;
    }
    return getLandmarkProject(response, projectId, principal.id);
  } finally {
    await rm(parsed.temporary, { force: true });
  }
};

export const addLandmarkProjectView = async (
  request: Models.ApiRequest,
  response: FastifyReply,
  projectId: string,
  requestedView: string,
  userId: string,
) => {
  const existing = db
    .prepare<unknown[], Models.ProjectRecord>(
      `SELECT ${columns} FROM landmark_projects WHERE id=? AND user_id=?`,
    )
    .get(projectId, userId);
  if (!existing || !canonicalProject(JSON.parse(existing.project_json)))
    return response.code(404).send({ error: "Project not found." });
  if (
    db
      .prepare<unknown[], Models.ProjectImageRecord>(
        "SELECT 1 FROM landmark_project_images WHERE project_id=? AND view=?",
      )
      .get(projectId, requestedView)
  )
    throw conflict("That project already has this view.");
  const parsed = await receiveUpload(request);
  try {
    const revision = Number(parsed.revision);
    if (!Number.isSafeInteger(revision))
      throw badRequest("A project revision is required.");
    const project = parseProject(parsed.projectText);
    const state = project.views[requestedView];
    const width = Number(state?.image?.width);
    const height = Number(state?.image?.height);
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1
    )
      throw badRequest("Image dimensions are invalid.");
    const imageName = `${projectId}-${requestedView}-${id().slice(0, 6)}.${allowedMimes.get(parsed.mime)}`;
    const destination = path.join(imageDir, imageName);
    await rename(parsed.temporary, destination);
    try {
      transaction(() => {
        const updated = db
          .prepare(
            "UPDATE landmark_projects SET project_json=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?",
          )
          .run(JSON.stringify(project), now(), projectId, revision);
        if (!updated.changes)
          throw conflict("This project was changed on another device.");
        db.prepare(
          "INSERT INTO landmark_project_images (project_id,view,image_name,image_original_name,image_mime,image_size,image_width,image_height) VALUES (?,?,?,?,?,?,?,?)",
        ).run(
          projectId,
          requestedView,
          imageName,
          parsed.originalName,
          parsed.mime,
          parsed.size,
          width,
          height,
        );
      });
    } catch (error) {
      await rm(destination, { force: true });
      throw error;
    }
    return getLandmarkProject(response, projectId, userId);
  } finally {
    await rm(parsed.temporary, { force: true });
  }
};

export const replaceLandmarkProjectView = async (
  request: Models.ApiRequest,
  response: FastifyReply,
  projectId: string,
  requestedView: string,
  userId: string,
) => {
  const existing = db
    .prepare<unknown[], Models.ProjectRecord>(
      `SELECT ${columns} FROM landmark_projects WHERE id=? AND user_id=?`,
    )
    .get(projectId, userId);
  if (!existing || !canonicalProject(JSON.parse(existing.project_json)))
    return response.code(404).send({ error: "Project not found." });
  const oldImage = db
    .prepare<unknown[], Models.ProjectImageRecord>(
      `SELECT ${imageColumns} FROM landmark_project_images WHERE project_id=? AND view=?`,
    )
    .get(projectId, requestedView);
  if (!oldImage)
    return response.code(404).send({ error: "Project image not found." });
  const parsed = await receiveUpload(request);
  let destination;
  try {
    const revision = Number(parsed.revision);
    if (!Number.isSafeInteger(revision))
      throw badRequest("A project revision is required.");
    const project = parseProject(parsed.projectText);
    const state = project.views[requestedView];
    const width = Number(state?.image?.width);
    const height = Number(state?.image?.height);
    if (
      !state ||
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1
    )
      throw badRequest("Replacement view data is invalid.");
    const imageName = `${projectId}-${requestedView}-${id().slice(0, 8)}.${allowedMimes.get(parsed.mime)}`;
    destination = path.join(imageDir, imageName);
    await rename(parsed.temporary, destination);
    try {
      transaction(() => {
        const updated = db
          .prepare(
            "UPDATE landmark_projects SET project_json=?,revision=revision+1,updated_at=? WHERE id=? AND user_id=? AND revision=?",
          )
          .run(JSON.stringify(project), now(), projectId, userId, revision);
        if (!updated.changes)
          throw conflict("This project was changed on another device.");
        db.prepare(
          "UPDATE landmark_project_images SET image_name=?,image_original_name=?,image_mime=?,image_size=?,image_width=?,image_height=? WHERE project_id=? AND view=?",
        ).run(
          imageName,
          parsed.originalName,
          parsed.mime,
          parsed.size,
          width,
          height,
          projectId,
          requestedView,
        );
        db.prepare(
          "UPDATE landmark_projects SET image_name=?,image_original_name=?,image_mime=?,image_size=?,image_width=?,image_height=? WHERE id=? AND image_name=?",
        ).run(
          imageName,
          parsed.originalName,
          parsed.mime,
          parsed.size,
          width,
          height,
          projectId,
          oldImage.image_name,
        );
      });
    } catch (error) {
      await rm(destination, { force: true });
      throw error;
    }
    await rm(path.join(imageDir, oldImage.image_name), { force: true });
    return getLandmarkProject(response, projectId, userId);
  } finally {
    await rm(parsed.temporary, { force: true });
  }
};

export const updateLandmarkProject = async (
  request: Models.ApiRequest,
  response: FastifyReply,
  projectId: string,
  userId: string,
) => {
  const existing = db
    .prepare<unknown[], Models.ProjectRecord>(
      `SELECT ${columns} FROM landmark_projects WHERE id=? AND user_id=?`,
    )
    .get(projectId, userId);
  if (!existing || !canonicalProject(JSON.parse(existing.project_json)))
    return response.code(404).send({ error: "Project not found." });
  const body = request.body;
  const revision = Number(body.revision);
  if (!Number.isSafeInteger(revision))
    throw badRequest("A project revision is required.");
  const project =
    body.project === undefined
      ? JSON.parse(existing.project_json)
      : parseProject(body.project);
  const name = body.name === undefined ? existing.name : cleanName(body.name);
  const result = db
    .prepare(
      "UPDATE landmark_projects SET name=?,project_json=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?",
    )
    .run(name, JSON.stringify(project), now(), projectId, revision);
  if (!result.changes) {
    const current = db
      .prepare<unknown[], Models.ProjectRecord>(
        `SELECT ${columns} FROM landmark_projects WHERE id=?`,
      )
      .get(projectId);
    throw Object.assign(
      conflict("This project was changed on another device."),
      { current: publicProject(current!, true) },
    );
  }
  return getLandmarkProject(response, projectId, userId);
};

export const duplicateLandmarkProject = async (
  response: FastifyReply,
  projectId: string,
  principal: Models.Principal,
) => {
  const source = db
    .prepare<unknown[], Models.ProjectRecord>(
      `SELECT ${columns} FROM landmark_projects WHERE id=? AND user_id=?`,
    )
    .get(projectId, principal.id);
  if (!source || !canonicalProject(JSON.parse(source.project_json)))
    return response.code(404).send({ error: "Project not found." });
  const images = projectImages(projectId);
  await assertCapacity(
    images.reduce((sum, image) => sum + image.image_size, 0),
  );
  const copyId = id();
  const copied: Models.ProjectImageRecord[] = [];
  const timestamp = now();
  const name = `${source.name} copy`.slice(0, 100);
  const slug = allocateSlug(name);
  try {
    for (const image of images) {
      const imageName = `${copyId}-${image.view}${path.extname(image.image_name)}`;
      await copyFile(
        path.join(imageDir, image.image_name),
        path.join(imageDir, imageName),
      );
      copied.push({ ...image, image_name: imageName });
    }
    const primary = copied[0];
    transaction(() => {
      db.prepare(
        "INSERT INTO landmark_projects (id,slug,name,image_name,image_original_name,image_mime,image_size,image_width,image_height,project_json,revision,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?,?)",
      ).run(
        copyId,
        slug,
        name,
        primary.image_name,
        primary.image_original_name,
        primary.image_mime,
        primary.image_size,
        primary.image_width,
        primary.image_height,
        source.project_json,
        timestamp,
        timestamp,
        principal.id,
      );
      const insert = db.prepare(
        "INSERT INTO landmark_project_images (project_id,view,image_name,image_original_name,image_mime,image_size,image_width,image_height) VALUES (?,?,?,?,?,?,?,?)",
      );
      for (const image of copied)
        insert.run(
          copyId,
          image.view,
          image.image_name,
          image.image_original_name,
          image.image_mime,
          image.image_size,
          image.image_width,
          image.image_height,
        );
    });
  } catch (error) {
    await Promise.all(
      copied.map((image) =>
        rm(path.join(imageDir, image.image_name), { force: true }),
      ),
    );
    throw error;
  }
  return getLandmarkProject(response, copyId, principal.id);
};

export const deleteLandmarkProject = async (
  response: FastifyReply,
  projectId: string,
  userId: string,
) => {
  const record = db
    .prepare<unknown[], Models.ProjectRecord>(
      "SELECT id FROM landmark_projects WHERE id=? AND user_id=?",
    )
    .get(projectId, userId);
  if (!record) return response.code(404).send({ error: "Project not found." });
  const images = projectImages(projectId);
  db.prepare("DELETE FROM landmark_projects WHERE id=?").run(projectId);
  await Promise.all(
    images.map((image) =>
      rm(path.join(imageDir, image.image_name), { force: true }),
    ),
  );
  return response.code(200).send({ deleted: true });
};

interface ReceivedImage {
  originalName: string;
  mime: string;
  size: number;
  projectText: string;
  name: string;
  view: string;
  revision: string;
  temporary: string;
}
