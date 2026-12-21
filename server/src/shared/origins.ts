import { readFileSync } from "node:fs";

const defaults = JSON.parse(
  readFileSync(new URL("../../config/origins.json", import.meta.url), "utf8"),
) as Record<"app" | "public" | "file" | "short", string>;
const configuredLocalOrigin = process.env.DACHO_LOCAL_ORIGIN;
export const localOrigin = configuredLocalOrigin
  ? new URL(configuredLocalOrigin)
  : undefined;
if (
  localOrigin &&
  (process.env.NODE_ENV !== "development" ||
    !["localhost", "127.0.0.1"].includes(localOrigin.hostname) ||
    localOrigin.protocol !== "http:" ||
    localOrigin.origin !== configuredLocalOrigin)
) {
  throw new Error(
    "DACHO_LOCAL_ORIGIN requires NODE_ENV=development and an HTTP loopback origin.",
  );
}

export const appOrigin =
  localOrigin?.origin ?? process.env.DACHO_APP_ORIGIN ?? defaults.app;
export const publicOrigin =
  localOrigin?.origin ?? process.env.DACHO_PUBLIC_ORIGIN ?? defaults.public;
export const fileOrigin =
  localOrigin?.origin ?? process.env.DACHO_FILE_ORIGIN ?? defaults.file;
export const shortOrigin =
  localOrigin?.origin ?? process.env.DACHO_SHORT_ORIGIN ?? defaults.short;
export const shortPrefix = localOrigin ? "/s" : "";
export const browserOrigins = [...new Set([publicOrigin, appOrigin])];
export const appHostname = new URL(appOrigin).hostname;
export const publicHostname = new URL(publicOrigin).hostname;
export const shortHostname = new URL(shortOrigin).hostname;

export function hostConstraint(...origins: string[]) {
  if (localOrigin) return localOrigin.host;
  const hosts = [...new Set(origins.map((origin) => new URL(origin).hostname))];
  const escaped = hosts.map((host) => host.replaceAll(".", "\\."));
  return new RegExp(`^(?:${escaped.join("|")})(?::\\d+)?$`, "i");
}
