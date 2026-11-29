import type { ApiErrorBody } from "./types";
import { recoverBrowserSession } from "./session";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function requestJson<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has("Content-Type")
  )
    headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...options, headers });
  if (response.status === 204) return {} as T;
  const text = await response.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    if (!response.ok && await recoverBrowserSession(path, response.status))
      throw new ApiError("Sign in again to continue.", response.status);
    throw new ApiError(
      `Server unavailable (${response.status})`,
      response.status,
    );
  }
  if (!response.ok) {
    const error: ApiErrorBody = data && typeof data === "object" ? data as ApiErrorBody : {};
    if (await recoverBrowserSession(path, response.status, error.code, error.message || error.error))
      throw new ApiError("Sign in again to continue.", response.status);
    throw new ApiError(
      error.message || error.error || `Request failed (${response.status})`,
      response.status,
    );
  }
  return data as T;
}

export const apiJson = <T>(path: string, options: RequestInit = {}) =>
  requestJson<T>(`/api${path}`, options);
