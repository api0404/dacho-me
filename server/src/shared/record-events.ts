// Composition boundary: sync producers publish changes without importing consumers.
type Listener = (user: string) => void;
const listeners = new Set<Listener>();
export function onRecordsChanged(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function recordsChanged(user: string) {
  for (const listener of listeners) listener(user);
}
