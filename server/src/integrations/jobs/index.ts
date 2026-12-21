import { startBoostcampScheduler } from "./boostcamp.js";
import { startOccupancyScheduler } from "./mysports.js";
import type { ProviderId } from "../runtime/registry.js";
import { startRenphoScheduler } from "./renpho.js";
import { startSkilineScheduler } from "./skiline.js";
// All acquisition jobs use the shared scheduler lifecycle.
const scheduledProviders = {
  boostcamp: startBoostcampScheduler,
  mysports: startOccupancyScheduler,
  skiline: startSkilineScheduler,
  renpho: startRenphoScheduler,
} satisfies Partial<Record<ProviderId, () => () => Promise<void>>>;
export function startProviderSchedulers() {
  const stops = Object.values(scheduledProviders).map((start) => start());
  return async () => {
    await Promise.all(stops.map((stop) => stop()));
  };
}
