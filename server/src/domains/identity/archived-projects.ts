import { db } from "../../shared/database.js";

// Older installations may still have these tables. Only the existing account
// export and explicitly requested account deletion use the archived records.
const columns = db.prepare<[], { name: string }>("PRAGMA table_info(landmark_projects)").all();
const projectsExist = columns.length > 0;
const hasOwners = columns.some(({ name }) => name === "user_id");
const hasSlugs = columns.some(({ name }) => name === "slug");
const imagesExist = Boolean(db.prepare(
  "SELECT 1 FROM sqlite_master WHERE type='table' AND name='landmark_project_images'",
).get());
const projectList = hasOwners && db.prepare<[string], { project: string; id: string; name: string }>(
  `SELECT id,${hasSlugs ? "slug" : "NULL AS slug"},name,project_json AS project,created_at AS createdAt,updated_at AS updatedAt
   FROM landmark_projects WHERE user_id=? ORDER BY created_at`,
);
const ownedImages = hasOwners && db.prepare<[string, ...string[]], { image_name: string }>(
  `SELECT image_name FROM landmark_projects WHERE user_id=?
   ${imagesExist ? "UNION SELECT i.image_name FROM landmark_project_images i JOIN landmark_projects p ON p.id=i.project_id WHERE p.user_id=?" : ""}`,
);
const referencedProjectImage = projectsExist && db.prepare("SELECT 1 FROM landmark_projects WHERE image_name=?");
const referencedViewImage = imagesExist && db.prepare("SELECT 1 FROM landmark_project_images WHERE image_name=?");
const archivedSize = imagesExist && db.prepare<[], { total: number }>(
  "SELECT COALESCE(SUM(image_size),0) total FROM landmark_project_images",
);
const removeProjects = hasOwners && db.prepare("DELETE FROM landmark_projects WHERE user_id=?");

export function archivedProjects(user: string) {
  return projectList ? projectList.all(user).map(({ project, ...row }) => ({
    ...row, project: JSON.parse(project) as unknown,
  })) : [];
}

export function archivedImageNames(user: string) {
  if (!ownedImages) return [];
  const images = imagesExist ? ownedImages.all(user, user) : ownedImages.all(user);
  return images.map(({ image_name }) => image_name);
}

export function archivedImageReferenced(name: string) {
  return Boolean((referencedProjectImage && referencedProjectImage.get(name)) ||
    (referencedViewImage && referencedViewImage.get(name)));
}

export function deleteArchivedProjects(user: string) {
  if (removeProjects) removeProjects.run(user);
}

export function archivedImageBytes() {
  return archivedSize ? Number(archivedSize.get()!.total) : 0;
}
