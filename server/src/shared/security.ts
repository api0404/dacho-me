import type { FastifyRequest } from "fastify";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const now = () => Date.now();
export const id = () => randomBytes(12).toString("base64url");
export const inviteToken = () => `dhi_${randomBytes(32).toString("base64url")}`;
export const tokenHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const deriveKey = (value: string, salt: string, length: number) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(value, salt, length, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
export const secureEqual = (value: unknown, expected: unknown) => {
  const left = Buffer.from(String(value || ""));
  const right = Buffer.from(String(expected || ""));
  return left.length === right.length && timingSafeEqual(left, right);
};
export const hashPassword = async (value: string) => {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${Buffer.from(await deriveKey(value, salt, 32)).toString("hex")}`;
};
export const verifyPassword = async (
  value: string | null,
  encoded: string | null,
) => {
  if (!encoded?.includes(":")) return false;
  const [salt, hash] = encoded.split(":");
  return secureEqual(
    Buffer.from(await deriveKey(value || "", salt, 32)).toString("hex"),
    hash,
  );
};
export const parseCookies = (request: FastifyRequest) =>
  Object.fromEntries(
    (request.headers.cookie || "")
      .split(";")
      .map((part) => part.trim().split(/=(.*)/s).slice(0, 2))
      .filter((pair) => pair[0]),
  );
