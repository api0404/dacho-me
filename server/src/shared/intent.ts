import { createHash, createHmac } from "node:crypto";
import { authSecret } from "./config.js";

export const fingerprint = (value: unknown) =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_key, item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? Object.fromEntries(
              Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
            )
          : item,
      ),
    )
    .digest("base64url");

export const previewToken = (value: unknown) =>
  createHmac("sha256", authSecret)
    .update(fingerprint(value))
    .digest("base64url");
