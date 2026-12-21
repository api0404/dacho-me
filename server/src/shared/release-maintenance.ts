import { existsSync } from "node:fs";
// Only the root-owned release promoter can write this persistent marker.
export const releaseMaintenance = () =>
  existsSync("/var/lib/dacho-release-control/maintenance");
