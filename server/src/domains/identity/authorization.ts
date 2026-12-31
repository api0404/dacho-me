import { appHostname } from "../../shared/origins.js";
import type { FastifyRequest } from "fastify";
import { HttpError } from "../../shared/errors.js";
import type { Principal, Session } from "../../shared/types.js";
import { modulesFor, type ModuleName } from "./modules.js";
export const sessionPrincipal = (session: Session | null): Principal | null =>
  session?.user?.id ? { id: session.user.id, name: session.user.name } : null;
export async function requirePrincipal(request: FastifyRequest) {
  if (!request.principal) throw new HttpError(401, "Sign in to upload.");
}
export async function requireBrowser(request: FastifyRequest) {
  if (!request.principal || request.headers["x-api-key"])
    throw new HttpError(401, "Sign in to continue.");
}

/** Workspace routes answer only on the app host, not on the public site. */
export async function requireAppHost(request: FastifyRequest) {
  if (request.hostname !== appHostname) throw new HttpError(404, "Not found.");
}

export async function requireAdmin(request: FastifyRequest) {
  await requireBrowser(request);
  if (request.current?.user.role !== "admin")
    throw new HttpError(403, "Administrator access is required.");
}

export function requireModule(module: ModuleName) {
  return async (request: FastifyRequest) => {
    await requirePrincipal(request);
    if (!(await modulesFor(request.principal!.id))[module])
      throw new HttpError(
        403,
        `Access to ${module === "files" ? "Files" : "Atlas"} is not enabled for this account.`,
      );
  };
}

export function requireAnyModule(...modules: ModuleName[]) {
  return async (request: FastifyRequest) => {
    await requireBrowser(request);
    const grants = await modulesFor(request.principal!.id);
    if (!modules.some((module) => grants[module]))
      throw new HttpError(
        403,
        "This account has no access to the requested module.",
      );
  };
}
