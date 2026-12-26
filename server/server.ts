import { releaseMaintenance } from "./src/shared/release-maintenance.js";
import { startJournalScheduler } from "./src/domains/journal/events.js";
import { pruneDigitalActivity } from "./src/domains/digital-activity/store.js";
import { pruneHistory } from "./src/domains/places/store.js";
import { startNotionScheduler } from "./src/domains/notion/routes.js";
import { startGoalScheduler } from "./src/domains/goals/scheduler.js";
import { startReleaseScheduler } from "./src/domains/integrations/release-tools.js";
import { startProviderSchedulers } from "./src/integrations/jobs/index.js";
import { startSchoolScheduler } from "./src/integrations/school/service.js";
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
let closing=false;
let background:Promise<(() => Promise<void>) | undefined> | undefined;
let maintenanceTimer:ReturnType<typeof setInterval> | undefined;
async function startBackground(){
  if (closing || releaseMaintenance()) return;
  await cleanup();
  await pruneHistory();
  await pruneDigitalActivity();
  const stopProviders = startProviderSchedulers();
  const stopSchool = startSchoolScheduler();
  const stopReleases = startReleaseScheduler();
  const stopGoals = startGoalScheduler();
  const stopNotion = startNotionScheduler();
  const stopJournal = startJournalScheduler();
  const timer = setInterval(() => {
    void cleanup().catch(console.error);
    void pruneHistory().catch(() => console.error("Could not prune Places history"));
    void pruneDigitalActivity().catch(() => console.error("Could not prune Digital Activity history"));
  }, 60 * 60 * 1000);
  timer.unref();

  return async()=>{
    clearInterval(timer);
    await stopReleases();
    await stopProviders();
    await stopSchool();
    await stopGoals();
    await stopNotion();
    await stopJournal();
    await cleanupAccountFiles().catch(console.error);
  };
}
if (process.env.DACHO_PAUSE_JOBS !== "true") {
  if (!releaseMaintenance()) {
    background=startBackground();
    await background;
  } else {
    maintenanceTimer=setInterval(()=>{
      if(closing || releaseMaintenance() || background)return;
      clearInterval(maintenanceTimer);
      background=startBackground();
      void background.catch(error=>{console.error("Could not start background jobs after release.",error);});
    },1000);
    maintenanceTimer.unref();
  }
}
app.addHook("onClose",async()=>{
  closing=true;
  clearInterval(maintenanceTimer);
  const stop=await background;
  await stop?.();
});
app.addHook("onClose", closePostgres);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().catch(console.error);
  });
}
await app.listen({ port, host: "127.0.0.1" });
console.log("dacho.me server listening on 127.0.0.1:" + port);
