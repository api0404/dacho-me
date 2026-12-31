/** What a failed request says, or a fallback for values that are not errors. */
export const errorMessage = (error: unknown, fallback = "Request failed.") =>
  error instanceof Error ? error.message : fallback;
