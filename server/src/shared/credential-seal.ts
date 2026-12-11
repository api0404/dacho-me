import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import { authSecret } from "./config.js";

const key = createHmac("sha256", authSecret)
  .update("dacho:boostcamp:credentials:v1")
  .digest();

export function seal(userId: string, field: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([userId, field])));
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
    "base64url",
  );
}

export function unseal(userId: string, field: string, value: string) {
  const encrypted = Buffer.from(value, "base64url");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    key,
    encrypted.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from(JSON.stringify([userId, field])));
  cipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([
    cipher.update(encrypted.subarray(28)),
    cipher.final(),
  ]).toString("utf8");
}
