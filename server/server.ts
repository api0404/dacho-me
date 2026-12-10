import { startJournalScheduler } from "./src/domains/journal/events.js";
import { pruneDigitalActivity } from "./src/domains/digital-activity/store.js";
import { pruneHistory } from "./src/domains/places/store.js";
import { startNotionScheduler } from "./src/domains/notion/routes.js";
import { startGoalScheduler } from "./src/domains/goals/scheduler.js";
import { startOccupancyScheduler } from "./src/domains/occupancy/routes.js";
import { startBoostcampScheduler } from "./src/domains/boostcamp/routes.js";
import { buildApp } from "./src/app.js";
import { cleanup } from "./src/domains/library/storage.js";
import { cleanupAccountFiles } from "./src/domains/identity/account-deletion.js";
import { port, uploadDir, tempDir } from "./src/shared/config.js";
import { mkdir } from "node:fs/promises";
import { closePostgres } from "./src/shared/postgres.js";
import { verifyDatabaseMigrations } from "./src/shared/database-readiness.js";
await verifyDatabaseMigrations();
await Promise.all([mkdir(uploadDir, { recursive: true }), mkdir(tempDir, { recursive: true })]);
const app = await buildApp();
if (process.env.DACHO_PAUSE_JOBS !== "true") {
  await cleanup();
  await pruneHistory();
  await pruneDigitalActivity();
  const stopBoostcamp = startBoostcampScheduler();
  const stopOccupancy = startOccupancyScheduler();
  const stopGoals = startGoalScheduler();
  const stopNotion = startNotionScheduler();
  const stopJournal = startJournalScheduler();
  const timer = setInterval(() => {
    void cleanup().catch(console.error);
    void pruneHistory().catch(() => console.error("Could not prune Places history"));
    void pruneDigitalActivity().catch(() => console.error("Could not prune Digital Activity history"));
  }, 60 * 60 * 1000);
  timer.unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await stopBoostcamp();
    await stopOccupancy();
    await stopGoals();
    await stopNotion();
    await stopJournal();
    await cleanupAccountFiles().catch(console.error);
  });
}
app.addHook("onClose", closePostgres);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().catch(console.error);
  });
}
await app.listen({ port, host: "127.0.0.1" });
console.log("dacho.me server listening on 127.0.0.1:" + port);
