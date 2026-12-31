// Shared lifecycle for existing scheduled provider jobs. The provider owns
// its due-work selection, storage, and rate-limit policy.
export function startPoller(options: {
  intervalMs: number;
  immediate?: boolean;
  poll: () => Promise<void>;
  drain?: () => Promise<void>;
  errorMessage: string;
  /** Provider errors can hold private data, so only ask for details of own jobs. */
  logError?: boolean;
}) {
  let active: Promise<void> | undefined;
  let closed = false;
  const wake = () => {
    if (closed || active) return;
    active = Promise.resolve()
      .then(options.poll)
      .catch((error) => {
        if (options.logError) console.error(options.errorMessage, error);
        else console.error(options.errorMessage);
      })
      .finally(() => {
        active = undefined;
      });
  };
  const timer = setInterval(wake, options.intervalMs);
  timer.unref();
  if (options.immediate) wake();
  return async () => {
    closed = true;
    clearInterval(timer);
    await active;
    await options.drain?.();
  };
}
