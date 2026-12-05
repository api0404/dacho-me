import { createHash } from "node:crypto";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { scopedPage } from "../../shared/notion-data.js";
import { McpToolError } from "../integrations/tool-contract.js";
import { previewToken } from "../integrations/write-receipt.js";
import { Notion, NotionError, type Page } from "../integrations/notion/client.js";
import { requestProperty } from "./settings.js";

db.exec(`CREATE TABLE IF NOT EXISTS nutrition_mcp_bookings (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  source TEXT NOT NULL, booking TEXT NOT NULL, fingerprint TEXT NOT NULL, page_id TEXT,
  PRIMARY KEY (user_id,source,booking)
);
CREATE TABLE IF NOT EXISTS nutrition_mcp_booking_attempts (
  user_id TEXT NOT NULL, source TEXT NOT NULL, booking TEXT NOT NULL, attempted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id,source,booking),
  FOREIGN KEY (user_id,source,booking) REFERENCES nutrition_mcp_bookings (user_id,source,booking) ON DELETE CASCADE
)`);

const retryGraceMs = 5 * 60_000;
const setAttempt = db.prepare("INSERT INTO nutrition_mcp_booking_attempts VALUES (?,?,?,?) " +
  "ON CONFLICT (user_id,source,booking) DO UPDATE SET attempted_at=excluded.attempted_at");

export async function bookNutritionPage(notion: Notion, userId: string, source: string, booking: string,
  intent: object, create: () => Promise<Page>, { target, token: recoveryToken }: {
    target: "food" | "entry"; token?: string;
  }) {
  const fingerprint = createHash("sha256").update(JSON.stringify(intent)).digest("hex");
  const keys = [userId, source, booking] as const;
  const row = db.prepare<unknown[], { fingerprint: string; page_id: string | null }>(
    "SELECT fingerprint,page_id FROM nutrition_mcp_bookings WHERE user_id=? AND source=? AND booking=?").get(...keys);
  if (row && row.fingerprint !== fingerprint) throw new HttpError(409, "Use a new request ID for different booking details.");
  if (row?.page_id) return scopedPage(notion, source, row.page_id);
  const find = async () => (await notion.query(source, { property: requestProperty, rich_text: { equals: booking } }))[0];
  const confirm = (page: Page) => {
    db.prepare(`INSERT INTO nutrition_mcp_bookings VALUES (?,?,?,?,?)
      ON CONFLICT (user_id,source,booking) DO UPDATE SET page_id=excluded.page_id`).run(...keys, fingerprint, page.id);
    return page;
  };
  const existing = await find();
  if (existing) {
    if (!row) throw new HttpError(409, "This request ID belongs to an existing booking. Choose a new ID.");
    return confirm(existing);
  }
  const now = Date.now();
  const waiting = (retryAfterSeconds: number) => new McpToolError(503,
    "The previous write is unconfirmed. Retry the same request ID and details to check for the original booking.",
    "booking_unconfirmed", { retryAfterSeconds, target });
  if (row) {
    const attempt = db.prepare<unknown[], { attempted_at: number }>(
      "SELECT attempted_at FROM nutrition_mcp_booking_attempts WHERE user_id=? AND source=? AND booking=?").get(...keys);
    // Older versions did not record an attempt time. Start the grace period on first observation.
    if (!attempt) setAttempt.run(...keys, now);
    const attemptedAt = attempt?.attempted_at ?? now;
    const wait = Math.ceil((attemptedAt + retryGraceMs - now) / 1000);
    if (wait > 0) throw waiting(wait);
    const token = previewToken(["nutrition-booking-recovery", keys, fingerprint, attemptedAt]);
    if (recoveryToken !== token) throw new McpToolError(409,
      "The original booking is still missing after rechecking Notion. Ask the user to verify it is absent and confirm one reattempt with the same request ID and the recovery token.",
      "booking_recovery_confirmation_required", { token, target });
    // The lookup above runs again on confirmation. Record the new attempt before making the remote call.
    setAttempt.run(...keys, now);
  } else {
    if (recoveryToken) throw new McpToolError(409, "This booking has no pending attempt for that recovery token.", "booking_recovery_not_pending");
    db.transaction(() => {
      db.prepare("INSERT INTO nutrition_mcp_bookings VALUES (?,?,?,?,NULL)").run(...keys, fingerprint);
      setAttempt.run(...keys, now);
    })();
  }
  try { return confirm(await create()); }
  catch (error) {
    if (error instanceof NotionError && error.uncertain) {
      const written = await find().catch(() => undefined);
      if (written) return confirm(written);
      throw waiting(Math.ceil(retryGraceMs / 1000));
    }
    if (!row && error instanceof HttpError)
      db.prepare("DELETE FROM nutrition_mcp_bookings WHERE user_id=? AND source=? AND booking=? AND page_id IS NULL").run(...keys);
    throw error;
  }
}
