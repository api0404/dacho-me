import { ref } from "vue";
import { errorMessage } from "./errorMessage";

/**
 * State of a view that runs one request at a time. A second action is ignored
 * while the first one runs, and each action clears the previous messages.
 */
export function useAction(
  fallback?: string,
  onError?: () => void | Promise<void>,
) {
  const busy = ref(false),
    error = ref(""),
    notice = ref("");
  async function run(action: () => Promise<void>) {
    if (busy.value) return;
    busy.value = true;
    error.value = "";
    notice.value = "";
    try {
      await action();
    } catch (cause) {
      error.value = errorMessage(cause, fallback);
      await onError?.();
    } finally {
      busy.value = false;
    }
  }
  return { busy, error, notice, run };
}
