export const publicSite = ["dacho.me", "www.dacho.me"].includes(
  location.hostname,
);
export const appSite = location.hostname === "app.dacho.me";
