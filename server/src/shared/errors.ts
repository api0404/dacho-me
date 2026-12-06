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

// SQLite also enforces these rules for older releases and concurrent Library writes.
export function fitnessSharingConflict(error: unknown) {
  if (error instanceof Error && "code" in error && error.code === "SQLITE_CONSTRAINT_TRIGGER" &&
      /^(Fitness media |A collection with fitness media )/.test(error.message))
    return conflict(error.message);
  return error;
}
