import { pendingMutations } from "../api";
import { toast } from "./toast";

export function registerPwa() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  let requested = false;
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    toast(
      "This view has been updated. Reload after saving your work.",
      "neutral",
      {
        label: "Reload",
        run: () => {
          if (pendingMutations.value)
            throw new Error("Wait for your current save to finish.");
          location.reload();
        },
      },
    );
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (requested) location.reload();
  });
  void navigator.serviceWorker
    .register(
      "/sw.js?release=" +
        encodeURIComponent(
          new URL(import.meta.url).pathname +
            ":" +
            import.meta.env.DACHO_WORKER_VERSION,
        ),
      { scope: "/", updateViaCache: "none" },
    )
    .then((registration) => {
      function available() {
        if (!registration.waiting || !navigator.serviceWorker.controller)
          return;
        toast(
          "An app update is ready. Reload when you’re ready to leave your current view.",
          "neutral",
          {
            label: "Update",
            run: () => {
              if (pendingMutations.value > 0) {
                available();
                throw new Error(
                  "Wait for your current save to finish before updating.",
                );
              }
              requested = true;
              if (registration.waiting)
                registration.waiting.postMessage({ type: "ACTIVATE_UPDATE" });
              else location.reload();
            },
          },
        );
      }
      available();
      registration.addEventListener("updatefound", () => {
        registration.installing?.addEventListener("statechange", available);
      });
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && navigator.onLine)
          void registration.update().catch(() => {});
      });
    })
    .catch(() => {
      /* Browser navigation works without service worker support. */
    });
}
