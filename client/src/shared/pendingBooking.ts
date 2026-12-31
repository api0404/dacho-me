import { ApiError } from "./api";

export interface PendingBooking {
  id: string;
  storageKey?: string;
}
const memory = new Map<string, Promise<PendingBooking>>();
const prefix = "dacho-pending:";
const lifetime = 48 * 60 * 60 * 1000;

// Persist only an opaque request hash, UUID and expiry. Nothing is queued or
// automatically sent; the existing API verifies an explicit retry with this ID.
export function pendingBooking(
  scope: string,
  values: unknown,
  owner?: string,
): Promise<PendingBooking> {
  const identity = JSON.stringify([owner, scope, values]);
  let request = memory.get(identity);
  if (!request) {
    request = (async () => {
      let storageKey: string | undefined;
      try {
        if (owner) {
          const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(identity),
          );
          storageKey =
            prefix +
            [...new Uint8Array(digest)]
              .map((value) => value.toString(16).padStart(2, "0"))
              .join("");
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const key = localStorage.key(i);
            if (!key?.startsWith(prefix)) continue;
            try {
              if (
                Date.now() - JSON.parse(localStorage.getItem(key) || "{}").at >
                lifetime
              )
                localStorage.removeItem(key);
            } catch {
              localStorage.removeItem(key);
            }
          }
          const stored = JSON.parse(localStorage.getItem(storageKey) || "null");
          if (
            stored &&
            /^[0-9a-f-]{36}$/.test(stored.id) &&
            Number.isFinite(stored.at) &&
            Math.abs(Date.now() - stored.at) < lifetime
          )
            return { id: stored.id, storageKey };
        }
      } catch {
        storageKey = undefined;
      }
      const booking = { id: crypto.randomUUID(), storageKey };
      if (storageKey)
        try {
          localStorage.setItem(
            storageKey,
            JSON.stringify({ id: booking.id, at: Date.now() }),
          );
        } catch {}
      return booking;
    })();
    memory.set(identity, request);
  }
  return request;
}
export async function confirmBooking(booking: PendingBooking) {
  if (booking.storageKey)
    try {
      if (
        JSON.parse(localStorage.getItem(booking.storageKey) || "null")?.id ===
        booking.id
      )
        localStorage.removeItem(booking.storageKey);
    } catch {}
  for (const [key, value] of memory)
    if ((await value).id === booking.id) memory.delete(key);
}
/** What to show when a booking failed. Its ID stays the same for a retry. */
export const bookingFailure = (cause: unknown) =>
  (cause instanceof ApiError ? cause.message : "Could not confirm the save.") +
  " Trying again will not log it twice.";
