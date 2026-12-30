import {
  deviceId,
  profileInput,
  listWorkspaceDevices,
  workspaceDevice,
  saveWorkspaceDevice,
} from "./workspace.js";
import {
  accountTimezone,
  setAccountTimezone,
} from "../../shared/account-calendar.js";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { adminEmail, dataDir } from "../../shared/config.js";
import { postgresConnection } from "../../shared/postgres.js";
import { imageType } from "../../shared/image-type.js";
import { HttpError } from "../../shared/errors.js";
import { streamParser } from "../../shared/streams.js";
import {
  guideLimit,
  guideValues,
  readGuide,
  saveGuide,
} from "../assistant-guide/service.js";
import { scopeEnabled } from "../integrations/scopes.js";
import { requireBrowser } from "./authorization.js";
import { avatarFileName, isProtectedAccount } from "./account-deletion.js";
import { modulesFor } from "./modules.js";
import {
  personalDetails,
  savePersonalDetails,
  sexes,
  type PersonalDetails,
} from "./personal-details.js";
import { avatarMime } from "./public-pages.js";

const avatarDir = path.join(dataDir, "avatars");
const avatarPath = (userId: string) =>
  path.join(avatarDir, avatarFileName(userId));
const profileSchema = {
  body: {
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: {
      name: { type: "string", minLength: 1, maxLength: 80 },
    },
  },
} as const;

interface ProfileInput {
  name: string;
}

async function profileFor(userId: string) {
  const {
    rows: [user],
  } = await postgresConnection().query<{
    id: string;
    name: string;
    email: string;
    image: string | null;
    role: string | null;
  }>('SELECT id,name,email,image,role FROM identity."user" WHERE id=$1', [
    userId,
  ]);
  if (!user) throw new HttpError(404, "Account not found.");
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.image,
    modules: await modulesFor(userId),
    canDelete: !(await isProtectedAccount(user)),
    canChangeEmail: user.email.toLowerCase() !== adminEmail,
  };
}

export async function registerAccountRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireBrowser);
  app.get("/account/access", async (request) => ({
    modules: await modulesFor(request.principal!.id),
    timezone: await accountTimezone(request.principal!.id),
  }));
  app.get("/account/workspace-devices", async (request) =>
    listWorkspaceDevices(request.principal!.id),
  );
  app.get("/account/workspace-devices/:id", async (request) => {
    const parsed = deviceId.safeParse((request.params as { id: string }).id);
    if (!parsed.success) throw new HttpError(400, "Invalid workspace device.");
    return workspaceDevice(request.principal!.id, parsed.data);
  });
  app.put("/account/workspace-devices/:id", async (request) => {
    const id = deviceId.safeParse((request.params as { id: string }).id),
      input = profileInput.safeParse(request.body);
    if (!id.success || !input.success)
      throw new HttpError(400, "Invalid workspace device or layout.");
    return saveWorkspaceDevice(request.principal!.id, id.data, input.data);
  });
  app.get("/account/calendar", async (request) => ({
    timezone: await accountTimezone(request.principal!.id),
  }));
  app.put<{ Body: { timezone: string } }>(
    "/account/calendar",
    {
      schema: {
        body: {
          type: "object",
          required: ["timezone"],
          additionalProperties: false,
          properties: {
            timezone: { type: "string", minLength: 1, maxLength: 80 },
          },
        },
      },
    },
    (request) =>
      setAccountTimezone(request.principal!.id, request.body.timezone),
  );
  app.get("/account/personal-details", (request) =>
    personalDetails(request.principal!.id),
  );
  app.put<{ Body: PersonalDetails }>(
    "/account/personal-details",
    {
      schema: {
        body: {
          type: "object",
          required: ["birthDate", "sex"],
          additionalProperties: false,
          properties: {
            birthDate: { type: ["string", "null"], maxLength: 10 },
            sex: { enum: [...sexes, null] },
          },
        },
      },
    },
    (request) => savePersonalDetails(request.principal!.id, request.body),
  );
  app.get("/account/assistant-guide", async (request) => {
    const user = request.principal!.id;
    const grants = await modulesFor(user);
    const [guide, values] = await Promise.all([
      readGuide(user),
      guideValues(user, (scope) => scopeEnabled(grants, scope)),
    ]);
    return { ...guide, limit: guideLimit, values };
  });
  app.put<{ Body: { content: string; revision: number } }>(
    "/account/assistant-guide",
    {
      schema: {
        body: {
          type: "object",
          required: ["content", "revision"],
          additionalProperties: false,
          properties: {
            content: { type: "string", maxLength: 2 * guideLimit },
            revision: { type: "integer", minimum: 0, maximum: 2147483647 },
          },
        },
      },
    },
    (request) => saveGuide(request.principal!.id, request.body),
  );
  app.addContentTypeParser(/^image\/(jpeg|png|webp)$/, streamParser);

  app.get("/account/profile", async (request) =>
    profileFor(request.principal!.id),
  );

  app.patch<{ Body: ProfileInput }>(
    "/account/profile",
    { schema: profileSchema },
    async (request) => {
      const userId = request.principal!.id;
      const input = request.body;
      const name = input.name.trim();
      if (!name) throw new HttpError(400, "Enter an account name.");
      await postgresConnection().query(
        'UPDATE identity."user" SET name=$1,"updatedAt"=CURRENT_TIMESTAMP WHERE id=$2',
        [name, userId],
      );
      return profileFor(userId);
    },
  );

  app.get("/account/avatar", async (request, reply) => {
    const {
      rows: [user],
    } = await postgresConnection().query<{ image: string | null }>(
      'SELECT image FROM identity."user" WHERE id=$1',
      [request.principal!.id],
    );
    const mime = avatarMime(user?.image ?? null);
    if (!mime) throw new HttpError(404, "Profile image not found.");
    let bytes: Buffer;
    try {
      bytes = await readFile(avatarPath(request.principal!.id));
    } catch {
      throw new HttpError(404, "Profile image not found.");
    }
    return reply
      .header("Content-Type", mime)
      .header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff")
      .send(bytes);
  });

  app.put("/account/avatar", async (request) => {
    const stream = request.body as AsyncIterable<Buffer>;
    if (!stream || typeof stream[Symbol.asyncIterator] !== "function")
      throw new HttpError(400, "Upload a JPEG, PNG, or WebP image.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > 2 * 1024 * 1024)
        throw new HttpError(413, "Profile image must be at most 2 MB.");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const mime = imageType(bytes);
    if (!mime || mime !== request.headers["content-type"])
      throw new HttpError(400, "Upload a valid JPEG, PNG, or WebP image.");
    await mkdir(avatarDir, { recursive: true });
    const temporary = path.join(avatarDir, `${randomUUID()}.part`);
    try {
      await writeFile(temporary, bytes, { mode: 0o600 });
      await rename(temporary, avatarPath(request.principal!.id));
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    await postgresConnection().query(
      'UPDATE identity."user" SET image=$1,"updatedAt"=CURRENT_TIMESTAMP WHERE id=$2',
      [`/api/account/avatar?type=${mime}`, request.principal!.id],
    );
    return { image: `/api/account/avatar?type=${mime}` };
  });

  app.delete("/account/avatar", async (request) => {
    await postgresConnection().query(
      'UPDATE identity."user" SET image=NULL,"updatedAt"=CURRENT_TIMESTAMP WHERE id=$1',
      [request.principal!.id],
    );
    await unlink(avatarPath(request.principal!.id)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      },
    );
    return { image: null };
  });
}
