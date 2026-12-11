import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { fromNodeHeaders } from "better-auth/node";
import type { FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { adminEmail } from "../../shared/config.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { tokenHash } from "../../shared/security.js";
import { authOptions } from "./auth-options.js";
import type { ModuleGrants } from "./modules.js";

type Reservation = {
  hash: string;
  email: string;
  at: Date;
  modules: ModuleGrants;
};
const state = new AsyncLocalStorage<{ invite?: Reservation }>();

function createAuth(pool: Pool) {
  return betterAuth({
    ...authOptions,
    database: pool,
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/change-email") {
          const session = await getSessionFromCtx(ctx);
          if (
            session &&
            adminEmail &&
            session.user.email.toLowerCase() === adminEmail
          )
            throw new APIError("FORBIDDEN", {
              message:
                "The site owner’s email is managed in the server configuration.",
            });
        }
        if (ctx.path !== "/sign-up/email") return;
        const request = state.getStore();
        const raw = ctx.headers?.get("x-invite-token") ?? "";
        const email = String(ctx.body?.email ?? "")
          .trim()
          .toLowerCase();
        if (
          !request ||
          !raw ||
          !email.includes("@") ||
          String(ctx.body?.password ?? "").length < 12
        )
          throw new APIError("BAD_REQUEST", {
            message: "A valid invite, email, and password are required.",
          });
        const hash = tokenHash(raw);
        if (
          (
            await postgresConnection(pool).query(
              'SELECT 1 FROM identity."user" WHERE email=$1',
              [email],
            )
          ).rowCount
        )
          throw new APIError("BAD_REQUEST", {
            message: "Unable to create account.",
          });
        const {
          rows: [modules],
        } = await postgresConnection(pool).query<ModuleGrants>(
          `
          UPDATE identity.invites SET use_count=use_count+1
          WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP AND use_count<max_uses
          RETURNING files,atlas,boostcamp,nutrition,weight,places,digital_activity,journal
        `,
          [hash],
        );
        if (!modules)
          throw new APIError("FORBIDDEN", {
            message: "This invite is invalid, expired, revoked, or fully used.",
          });
        request.invite = { hash, email, at: new Date(), modules };
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return;
        await settleInvite(pool);
      }),
    },
  });
}

async function settleInvite(pool: Pool) {
  const request = state.getStore();
  const reservation = request?.invite;
  if (!reservation || !request) return;
  await inTransaction(pool, async (client) => {
    const {
      rows: [created],
    } = await client.query<{ id: string }>(
      'SELECT id FROM identity."user" WHERE email=$1 AND "createdAt">=$2',
      [reservation.email, reservation.at],
    );
    if (created) {
      const grants = reservation.modules;
      await client.query(
        `
        INSERT INTO identity.user_modules (user_id,files,atlas,boostcamp,nutrition,weight,places,digital_activity,journal)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (user_id) DO NOTHING
      `,
        [
          created.id,
          grants.files,
          grants.atlas,
          grants.boostcamp,
          grants.nutrition,
          grants.weight,
          grants.places,
          grants.digital_activity,
          grants.journal,
        ],
      );
    } else {
      await client.query(
        "UPDATE identity.invites SET use_count=greatest(0,use_count-1) WHERE token_hash=$1",
        [reservation.hash],
      );
    }
  });
  request.invite = undefined;
}

let instance: { pool: Pool; auth: ReturnType<typeof createAuth> } | undefined;
export function authForApp() {
  const pool = postgresPool();
  if (instance?.pool !== pool) instance = { pool, auth: createAuth(pool) };
  return instance.auth;
}

export function handleAuthRequest(request: Request) {
  return state.run({}, async () => {
    try {
      return await authForApp().handler(request);
    } finally {
      await settleInvite(postgresPool());
    }
  });
}

export const requestHeaders = (request: FastifyRequest) =>
  fromNodeHeaders(request.headers);
export const sessionFor = (request: FastifyRequest) =>
  authForApp().api.getSession({ headers: requestHeaders(request) });
