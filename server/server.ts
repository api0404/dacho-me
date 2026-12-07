import { pruneHistory } from "./src/domains/places/store.js";
import { startGoalScheduler } from "./src/domains/goals/scheduler.js";
import { startOccupancyScheduler } from "./src/domains/occupancy/routes.js";
import { startBoostcampScheduler } from "./src/domains/boostcamp/routes.js";
import { buildApp } from "./src/app.js";
import { cleanup } from "./src/domains/library/storage.js";
import { cleanupAccountFiles } from "./src/domains/identity/account-deletion.js";
import { port } from "./src/shared/config.js";
import { db } from "./src/shared/database.js";
const app = await buildApp();
const stopBoostcamp = startBoostcampScheduler();
const stopOccupancy = startOccupancyScheduler();
const stopGoals = startGoalScheduler();
await cleanup();
pruneHistory();
void cleanupAccountFiles().catch(console.error);
const timer = setInterval(() => {
  void cleanup().catch(console.error);
  try { pruneHistory(); } catch { console.error("Could not prune Places history"); }
  void cleanupAccountFiles().catch(console.error);
}, 60 * 60 * 1000);
timer.unref();
app.addHook("onClose", async () => {
  clearInterval(timer);
  await stopBoostcamp();
  await stopOccupancy();
  await stopGoals();
  await cleanupAccountFiles().catch(console.error);
  db.close();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().catch(console.error);
  });
}
await app.listen({ port, host: "127.0.0.1" });
console.log("dacho.me server listening on 127.0.0.1:" + port);
