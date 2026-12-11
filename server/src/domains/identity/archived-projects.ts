import { postgresConnection } from "../../shared/postgres.js";

export async function archivedProjects(user: string) {
  const { rows } = await postgresConnection().query<{
    id: string;
    slug: string | null;
    name: string;
    project: string;
    createdAt: Date;
    updatedAt: Date;
  }>(
    `
    SELECT id,slug,name,project_json AS project,created_at AS "createdAt",updated_at AS "updatedAt"
    FROM library.archived_projects WHERE user_id=$1 ORDER BY created_at
  `,
    [user],
  );
  return rows.map(({ project, createdAt, updatedAt, ...row }) => ({
    ...row,
    createdAt: createdAt.getTime(),
    updatedAt: updatedAt.getTime(),
    project: JSON.parse(project) as unknown,
  }));
}

export async function archivedImageBytes() {
  const {
    rows: [row],
  } = await postgresConnection().query<{ total: string }>(
    "SELECT COALESCE(SUM(image_size),0) AS total FROM library.archived_project_images",
  );
  return Number(row!.total);
}
