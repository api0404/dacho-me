import { createHash } from "node:crypto";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { scopedPage } from "../../shared/notion-data.js";
import { Notion, NotionError, type Page } from "../integrations/notion/client.js";
import { requestProperty } from "./settings.js";

db.exec(`CREATE TABLE IF NOT EXISTS nutrition_mcp_bookings (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  source TEXT NOT NULL, booking TEXT NOT NULL, fingerprint TEXT NOT NULL, page_id TEXT,
  PRIMARY KEY (user_id,source,booking)
)`);

export async function bookNutritionPage(notion: Notion, userId: string, source: string, booking: string,
  intent: object, create: () => Promise<Page>) {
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
  const uncertain = () => new HttpError(503, "The previous write is unconfirmed. Retry with the same request ID to check; do not generate a new ID for this item.");
  if (row) throw uncertain();
  db.prepare("INSERT INTO nutrition_mcp_bookings VALUES (?,?,?,?,NULL)").run(...keys, fingerprint);
  try { return confirm(await create()); }
  catch (error) {
    if (error instanceof NotionError && error.uncertain) {
      const written = await find().catch(() => undefined);
      if (written) return confirm(written);
      throw uncertain();
    }
    if (error instanceof HttpError)
      db.prepare("DELETE FROM nutrition_mcp_bookings WHERE user_id=? AND source=? AND booking=? AND page_id IS NULL").run(...keys);
    throw error;
  }
}
