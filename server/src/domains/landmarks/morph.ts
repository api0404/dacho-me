import path from "node:path";
import { db } from "../../shared/database.js";
import { dataDir } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import type { MorphWorker } from "./morph-worker.js";

export interface MorphRequest {
  revision: number;
  width: number;
  height: number;
  landmarks: Record<string, { x: number; y: number }>;
  basis: number[][];
  pxPerMm: number;
  plan: Record<string, number>;
}
const number = { type: "number" };
export const morphBodySchema = {
  type: "object", additionalProperties: false,
  required: ["revision", "width", "height", "landmarks", "basis", "pxPerMm", "plan"],
  properties: {
    revision: { type: "integer", minimum: 1 },
    width: { type: "integer", minimum: 2, maximum: 32766 },
    height: { type: "integer", minimum: 2, maximum: 32766 },
    pxPerMm: { type: "number", exclusiveMinimum: 0, maximum: 1000 },
    landmarks: {
      type: "object", minProperties: 12, maxProperties: 100,
      propertyNames: { pattern: "^[A-Za-z][A-Za-z0-9_]{0,63}$" },
      additionalProperties: {
        type: "object", required: ["x", "y"], additionalProperties: false,
        properties: { x: { ...number, minimum: 0, maximum: 32766 }, y: { ...number, minimum: 0, maximum: 32766 } },
      },
    },
    basis: { type: "array", minItems: 2, maxItems: 2, items: { type: "array", minItems: 2, maxItems: 2, items: { ...number, minimum: -1, maximum: 1 } } },
    plan: {
      type: "object", additionalProperties: false,
      required: ["lf1_x", "lf1_y", "bsso_x", "genio_x", "genio_y", "mandibular_rotation_deg"],
      properties: Object.fromEntries(["lf1_x", "lf1_y", "bsso_x", "genio_x", "genio_y", "mandibular_rotation_deg"].map(key => [key, { ...number, minimum: key === "mandibular_rotation_deg" ? -10 : -20, maximum: key === "mandibular_rotation_deg" ? 10 : 20 }])),
    },
  },
};

export async function renderMorph(worker: MorphWorker, projectId: string, userId: string, payload: MorphRequest) {
  const project = db.prepare("SELECT revision FROM landmark_projects WHERE id=? AND user_id=?").get(projectId, userId) as { revision: number } | undefined;
  if (!project) throw new HttpError(404, "Project not found.");
  if (project.revision !== payload.revision) throw new HttpError(409, "The project changed. Save or reload it before morphing.");
  const image = db.prepare("SELECT image_name,image_width,image_height FROM landmark_project_images WHERE project_id=? AND view='profile'").get(projectId) as { image_name: string; image_width: number; image_height: number } | undefined;
  if (!image) throw new HttpError(409, "Add a side photo first.");
  if (image.image_width !== payload.width || image.image_height !== payload.height) throw new HttpError(409, "The side photo changed. Reload the project.");
  for (const point of Object.values(payload.landmarks)) {
    if (point.x > payload.width - 1 || point.y > payload.height - 1) throw new HttpError(422, "Landmarks must lie inside the source photo.");
  }
  const result = await worker.render({ ...payload, imagePath: path.join(dataDir, "landmark-images", path.basename(image.image_name)) });
  const current = db.prepare("SELECT revision FROM landmark_projects WHERE id=? AND user_id=?").get(projectId, userId) as { revision: number } | undefined;
  if (!current || current.revision !== payload.revision) throw new HttpError(409, "The project changed during rendering. Render again.");
  return result;
}
