import { shallowRef } from "vue";
export interface Toast {
  id: number;
  message: string;
  tone: "neutral" | "error";
  action?: { label: string; run: () => void | Promise<void> };
}
export const currentToast = shallowRef<Toast>();
let timer: ReturnType<typeof setTimeout> | undefined;
let nextId = 0;
export function toast(
  message: string,
  tone: Toast["tone"] = "neutral",
  action?: Toast["action"],
) {
  clearTimeout(timer);
  currentToast.value = { id: ++nextId, message, tone, action };
  if (!action || action.label === "Undo")
    timer = setTimeout(
      () => {
        currentToast.value = undefined;
      },
      tone === "error" || action ? 10_000 : 5000,
    );
}
