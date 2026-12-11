import { apiKey } from "@better-auth/api-key";
import type { BetterAuthOptions } from "better-auth";
import { authSecret } from "../../shared/config.js";
import { hashPassword, verifyPassword } from "../../shared/security.js";
import {
  sendChangeEmailConfirmation,
  sendPasswordReset,
  sendVerification,
} from "./email.js";

export const authOptions = {
  appName: "dacho.me",
  baseURL: "https://app.dacho.me/auth",
  basePath: "/auth",
  secret: authSecret,
  user: {
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation,
      updateEmailWithoutVerification: false,
    },
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "user",
        input: false,
      },
    },
  },
  trustedOrigins: [
    "https://app.dacho.me",
    "https://dacho.me",
    "https://f.dacho.me",
  ],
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
} satisfies BetterAuthOptions;
