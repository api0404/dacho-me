export class HttpError extends Error {
  readonly expose = true;
  current?: unknown;
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, message);
export const conflict = (message: string) => new HttpError(409, message);

// Report conflicts from database-enforced sharing rules.
export function fitnessSharingConflict(error: unknown) {
  if (
    error instanceof Error &&
    "code" in error &&
    error.code === "23514" &&
    "constraint" in error &&
    typeof error.constraint === "string" &&
    error.constraint.startsWith("fitness_media_guard_")
  )
    return conflict(error.message);
  return error;
}
