import { createHash, createHmac } from "node:crypto";
import { authSecret } from "../../shared/config.js";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { serialize } from "../../shared/serialize.js";

db.exec(`CREATE TABLE IF NOT EXISTS mcp_write_receipts (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  operation TEXT NOT NULL,
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  result TEXT NOT NULL,
  PRIMARY KEY (user_id, operation, request_id)
)`);

export const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value,
  (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)).digest("base64url");

export const previewToken = (value: unknown) => createHmac("sha256", authSecret).update(fingerprint(value)).digest("base64url");

export async function writeReceipt<T>(user: string, operation: string, requestId: string, intent: unknown, save: () => T | Promise<T>): Promise<T> {
  const request = requestId.toLowerCase();
  return serialize(JSON.stringify(["mcp-receipt", user, operation, request]), async () => {
    const hash = fingerprint(intent);
    const previous = db.prepare<[string, string, string], { fingerprint: string; result: string }>(
      "SELECT fingerprint,result FROM mcp_write_receipts WHERE user_id=? AND operation=? AND request_id=?",
    ).get(user, operation, request);
    if (previous) {
      if (previous.fingerprint !== hash) throw new HttpError(409, "This request ID was already used with different details.");
      return JSON.parse(previous.result) as T;
    }
    const result = await save();
    db.prepare("INSERT INTO mcp_write_receipts VALUES (?,?,?,?,?)").run(user, operation, request, hash, JSON.stringify(result));
    return result;
  });
}
