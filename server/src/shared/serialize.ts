const queues = new Map<string, Promise<unknown>>();

export async function serialize<T>(
  key: string,
  action: () => Promise<T>,
): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(action);
  queues.set(key, next);
  try {
    return await next;
  } finally {
    if (queues.get(key) === next) queues.delete(key);
  }
}
