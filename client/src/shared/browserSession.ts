import { requestJson } from "./api";
import type { AuthSessionResponse } from "./types";

let pending: Promise<AuthSessionResponse | null> | undefined;

export function browserSession() {
  pending ??= requestJson<AuthSessionResponse | null>("/auth/get-session", { cache: "no-store" })
    .catch(error => {
      pending = undefined;
      throw error;
    });
  return pending;
}
