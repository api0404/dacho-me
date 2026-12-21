import { postgresConnection } from "../../shared/postgres.js";

// Server-wide production authority is deliberately separate from module grants.
// Even other administrators cannot use the configured release credential.
export function releaseAccess(user: string, role: string | null | undefined) {
  return (
    process.env.DACHO_RELEASE_MCP_ENABLED === "true" &&
    !!process.env.DACHO_RELEASE_GITHUB_TOKEN?.trim() &&
    !!process.env.DACHO_RELEASE_OWNER_ID &&
    user === process.env.DACHO_RELEASE_OWNER_ID &&
    role === "admin"
  );
}

export async function activeReleaseAccess(user: string) {
  const {
    rows: [account],
  } = await postgresConnection().query<{ role: string | null }>(
    `SELECT role FROM identity."user" WHERE id=$1 AND "emailVerified"
      AND (NOT coalesce(banned,false) OR "banExpires" <= CURRENT_TIMESTAMP)`,
    [user],
  );
  return !!account && releaseAccess(user, account.role);
}
