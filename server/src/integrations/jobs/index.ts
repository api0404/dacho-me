import { startBoostcampScheduler } from "./boostcamp.js";
import { startOccupancyScheduler } from "./mysports.js";
import type { ProviderId } from "../runtime/registry.js";
// Providers that support unattended scheduling. Skiline is intentionally manual.
const scheduledProviders={boostcamp:startBoostcampScheduler,mysports:startOccupancyScheduler} satisfies Partial<Record<ProviderId,()=>()=>Promise<void>>>;
export function startProviderSchedulers(){
  const stops=Object.values(scheduledProviders).map(start=>start());
  return async()=>{await Promise.all(stops.map(stop=>stop()));};
}
