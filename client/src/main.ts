import { createApp } from "vue";
import App from "./App.vue";
import "./styles/base.css";
import "./features/site/public-profile.css";
import "./features/site/public-site.css";
import "./styles/dashboard.css";
import "./styles/skeleton.css";
import { navigate, installNavigation } from "./shared/navigation";
import "./styles/mobile.css";
import "./styles/widgets.css";
import { registerPwa } from "./shared/mobile/pwa";
import { installDialogLifecycle } from "./shared/mobile/dialogs";
import { appSite, publicSite } from "./shared/hosts";
installNavigation();
if (appSite && location.pathname === "/")
  navigate("/home" + location.search + location.hash, { replace: true });
installDialogLifecycle();
if (publicSite) {
  document.body.classList.add("public-site");
  document.head
    .querySelector<HTMLLinkElement>('link[rel="icon"]')
    ?.setAttribute("href", "/favicon-sun.png");
}
if (!publicSite) registerPwa();
else if ("serviceWorker" in navigator)
  void navigator.serviceWorker
    .getRegistrations()
    .then((items) => Promise.all(items.map((item) => item.unregister())))
    .catch(() => {});
createApp(App).mount("#app");
