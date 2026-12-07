import { apiKey } from "@better-auth/api-key";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { fromNodeHeaders } from "better-auth/node";
import type { FastifyRequest } from "fastify";
import { adminEmail, authSecret } from "../../shared/config.js";
import { authDb, db } from "../../shared/database.js";
import {
  hashPassword,
  now,
  tokenHash,
  verifyPassword,
} from "../../shared/security.js";
import { sendChangeEmailConfirmation, sendPasswordReset, sendVerification } from "./email.js";
import { setModules, type ModuleGrants } from "./modules.js";

const inviteReservations = new Map<string, { hash: string; at: number; modules: ModuleGrants }>();

export const auth = betterAuth({
  appName: "dacho.me",
  baseURL: "https://app.dacho.me/auth",
  basePath: "/auth",
  secret: authSecret,
  database: authDb,
  user: {
    changeEmail: { enabled: true, sendChangeEmailConfirmation, updateEmailWithoutVerification: false },
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "user",
        input: false,
      },
    },
  },
  trustedOrigins: ["https://app.dacho.me", "https://dacho.me", "https://f.dacho.me"],
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    password: {
      hash: hashPassword,
      verify: ({ hash, password }) => verifyPassword(password, hash),
    },
    sendResetPassword: sendPasswordReset,
    resetPasswordTokenExpiresIn: 3600,
    revokeSessionsOnPasswordReset: true,
  },
  emailVerification: {
    sendVerificationEmail: sendVerification,
    sendOnSignUp: true,
    sendOnSignIn: true,
    expiresIn: 3600,
  },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  advanced: {
    useSecureCookies: true,
    cookiePrefix: "dacho",
    defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: "lax" },
    crossSubDomainCookies: { enabled: true, domain: "dacho.me" },
    ipAddress: { ipAddressHeaders: ["x-real-ip"] },
  },
  plugins: [
    apiKey({
      apiKeyHeaders: "x-api-key",
      enableSessionForAPIKeys: true,
      rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 120 },
    }),
  ],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/change-email") {
        const session = await getSessionFromCtx(ctx);
        if (session && adminEmail && session.user.email.toLowerCase() === adminEmail)
          throw new APIError("FORBIDDEN", { message: "The site owner’s email is managed in the server configuration." });
      }
      if (ctx.path !== "/sign-up/email") return;
      const raw = ctx.headers?.get("x-invite-token") || "";
      const email = String(ctx.body?.email || "")
        .trim()
        .toLowerCase();
      const password = String(ctx.body?.password || "");
      if (!raw || !email.includes("@") || password.length < 12)
        throw new APIError("BAD_REQUEST", {
          message: "A valid invite, email, and password are required.",
        });
      if (
        db
          .prepare<unknown[], { id: string; name: string; email: string }>(
            "SELECT 1 FROM user WHERE email=?",
          )
          .get(email)
      )
        throw new APIError("BAD_REQUEST", {
          message: "Unable to create account.",
        });
      const hash = tokenHash(raw);
      const invite = db.prepare<unknown[], { files: number; atlas: number; boostcamp: number; nutrition: number; weight: number; places: number }>(
        "SELECT files,atlas,boostcamp,nutrition,weight,places FROM invites WHERE token_hash=? AND revoked_at IS NULL AND expires_at>? AND use_count<max_uses",
      ).get(hash, now());
      if (!invite)
        throw new APIError("FORBIDDEN", {
          message: "This invite is invalid, expired, revoked, or fully used.",
        });
      const result = db
        .prepare(
          "UPDATE invites SET use_count=use_count+1 WHERE token_hash=? AND revoked_at IS NULL AND expires_at>? AND use_count<max_uses",
        )
        .run(hash, now());
      if (!result.changes)
        throw new APIError("FORBIDDEN", {
          message: "This invite is invalid, expired, revoked, or fully used.",
        });
      inviteReservations.set(`${email}:${hash}`, {
        hash,
        at: now(),
        modules: {
          files: invite.files === 1, atlas: invite.atlas === 1,
          boostcamp: invite.boostcamp === 1, nutrition: invite.nutrition === 1, weight: invite.weight === 1, places: invite.places === 1,
        },
      });
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-up/email") return;
      const email = String(ctx.body?.email || "")
        .trim()
        .toLowerCase();
      const raw = ctx.headers?.get("x-invite-token") || "";
      if (!raw) return;
      const key = `${email}:${tokenHash(raw)}`;
      const reservation = inviteReservations.get(key);
      if (!reservation) return;
      inviteReservations.delete(key);
      const created = db.prepare<unknown[], { id: string }>(
        "SELECT id FROM user WHERE email=? AND createdAt>=?",
      ).get(email, reservation.at - 1000);
      if (created) setModules(created.id, reservation.modules);
      else
        db.prepare(
          "UPDATE invites SET use_count=MAX(0,use_count-1) WHERE token_hash=?",
        ).run(reservation.hash);
    }),
  },
});

export const requestHeaders = (request: FastifyRequest) =>
  fromNodeHeaders(request.headers);
export const sessionFor = (request: FastifyRequest) =>
  auth.api.getSession({ headers: requestHeaders(request) });
