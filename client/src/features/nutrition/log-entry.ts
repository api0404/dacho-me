import { apiJson } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import { toast } from "../../shared/mobile/toast";
import { confirmBooking, pendingBooking } from "../../shared/pendingBooking";
import { undoEntry } from "../palette/undo";
import type { entryRequest } from "./log-amount";
import type { Entry } from "./types";

/**
 * Logs a food and offers to undo it. Resolves to false if the account changed
 * meanwhile, so the caller leaves its view alone.
 */
export async function logEntry(
  name: string,
  amount: string,
  values: ReturnType<typeof entryRequest>,
  owner: string,
) {
  // The same booking ID for every retry, so a lost answer cannot log twice.
  const booking = await pendingBooking("nutrition", values, owner);
  if (appUser.value?.id !== owner) return false;
  const entry = await apiJson<Entry>("/nutrition/entries", {
    method: "POST",
    body: JSON.stringify({ ...values, bookingId: booking.id }),
  });
  if (!entry?.id || !entry.macros)
    throw new Error("The save could not be confirmed.");
  await confirmBooking(booking);
  if (appUser.value?.id !== owner) return false;
  toast("Logged " + name + " · " + amount + ".", "neutral", {
    label: "Undo",
    run: () => undoEntry("/nutrition/entries", entry, name),
  });
  return true;
}
