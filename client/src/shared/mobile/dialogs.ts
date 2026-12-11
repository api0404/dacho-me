// Existing QR and account dialogs keep native modal focus handling. This adds the
// same mobile back-to-dismiss and scroll lock used by the application's sheet.
import { mobile } from "./runtime";
export function installDialogLifecycle() {
  let active: HTMLDialogElement | undefined;
  let token: string | undefined;
  let overflow = "";
  const observer = new MutationObserver(() => {
    const dialog = document.querySelector<HTMLDialogElement>(
      "dialog.site-dialog[open]:not(.app-sheet)",
    );
    if (!mobile.value || !dialog || active === dialog) return;
    active = dialog;
    overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    token = crypto.randomUUID();
    history.pushState(
      { ...history.state, dachoDialog: token },
      "",
      location.href,
    );
  });
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["open"],
  });
  document.addEventListener(
    "close",
    (event) => {
      if (event.target !== active) return;
      document.body.style.overflow = overflow;
      if (token && history.state?.dachoDialog === token) history.back();
      active = undefined;
      token = undefined;
    },
    true,
  );
  window.addEventListener("popstate", () => {
    if (!active || history.state?.dachoDialog === token) return;
    if (!active.dispatchEvent(new Event("cancel", { cancelable: true }))) {
      history.pushState(
        { ...history.state, dachoDialog: token },
        "",
        location.href,
      );
      return;
    }
    token = undefined;
    active.close();
  });
}
