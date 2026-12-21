const local = import.meta.env.DEV;
export const appOrigin: string =
  import.meta.env.DACHO_APP_ORIGIN || location.origin;
export const publicOrigin: string =
  import.meta.env.DACHO_PUBLIC_ORIGIN || location.origin;
const publicHostname = new URL(publicOrigin).hostname;
export const publicSite =
  !local &&
  [publicHostname, "www." + publicHostname].includes(location.hostname);
export const appSite =
  local || location.hostname === new URL(appOrigin).hostname;
