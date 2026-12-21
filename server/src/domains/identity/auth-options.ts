import { apiKey } from "@better-auth/api-key";
import type { BetterAuthOptions } from "better-auth";
import { authSecret } from "../../shared/config.js";
import {
  appOrigin,
  browserOrigins,
  fileOrigin,
  localOrigin,
  publicHostname,
} from "../../shared/origins.js";
import { hashPassword, verifyPassword } from "../../shared/security.js";
import {
  sendChangeEmailConfirmation,
  sendPasswordReset,
  sendVerification,
} from "./email.js";

export const authOptions = {
  appName: "dacho.me",
  baseURL: appOrigin + "/auth",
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
  trustedOrigins: [...new Set([...browserOrigins, fileOrigin])],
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
    useSecureCookies: !localOrigin,
    cookiePrefix: "dacho",
    defaultCookieAttributes: {
      httpOnly: true,
      secure: !localOrigin,
      sameSite: "lax",
    },
    crossSubDomainCookies: { enabled: !localOrigin, domain: publicHostname },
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
