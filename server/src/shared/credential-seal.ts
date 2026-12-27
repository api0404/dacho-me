import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import { authSecret, credentialKey } from "./config.js";

const derive = (secret: string, label: string) =>
  createHmac("sha256", secret).update(label).digest();
// Values without a prefix depend on the sign-in secret. With a separate
// credential key, new values get a prefix and the sign-in secret can change
// once every older value has been sealed again.
const legacyKey = derive(authSecret, "dacho:boostcamp:credentials:v1");
const prefix = "v2.";
const separateKey = credentialKey
  ? derive(credentialKey, "dacho:credentials:v2")
  : undefined;

export function seal(userId: string, field: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", separateKey ?? legacyKey, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([userId, field])));
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  const sealed = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  return (separateKey ? prefix : "") + sealed.toString("base64url");
}

export function unseal(userId: string, field: string, value: string) {
  const separate = value.startsWith(prefix);
  if (separate && !separateKey)
    throw new Error("DACHO_CREDENTIAL_KEY is required to read credentials.");
  const key = separate ? separateKey! : legacyKey;
  const encrypted = Buffer.from(
    separate ? value.slice(prefix.length) : value,
    "base64url",
  );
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
