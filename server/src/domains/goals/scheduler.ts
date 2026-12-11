import { postgresPool } from "../../shared/postgres.js";
import { onRecordsChanged } from "../../shared/record-events.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import { reconcileGoals } from "./service.js";

/** Persisted goal definitions provide the durable work list. */
export class GoalSyncSchedule {
  private readonly due = new Map<string, number>();
  constructor(
    private readonly users: () => string[] | Promise<string[]>,
    private readonly sync: (user: string) => Promise<void>,
    private readonly now = Date.now,
  ) {}
  changed(user: string) {
    this.due.set(user, 0);
  }
  async tick() {
    const users = await this.users();
    const configured = new Set(users);
    for (const user of this.due.keys())
      if (!configured.has(user)) this.due.delete(user);
    for (const user of users) {
      if ((this.due.get(user) ?? 0) > this.now()) continue;
      // A mutation arriving during sync can mark the user due again.
      this.due.set(user, this.now() + 5 * 60_000);
      try {
        await this.sync(user);
      } catch {
        if (this.due.get(user) !== 0) this.due.set(user, this.now() + 60_000);
      }
    }
  }
}

export function startGoalScheduler() {
  const schedule = new GoalSyncSchedule(
    async () =>
      (
        await postgresPool().query<{ user_id: string }>(
          "SELECT DISTINCT user_id FROM goals.goals WHERE baseline_value IS NULL OR achieved_day IS NULL",
        )
      ).rows.map((row) => row.user_id),
    (user) => withAccountWrite(user, () => reconcileGoals(user)),
  );
  let running: Promise<void> | undefined;
  let stopped = false;
  const unsubscribe = onRecordsChanged((user) => schedule.changed(user));
  const tick = () => {
    if (stopped || running) return;
    running = schedule
      .tick()
      .catch((error) => console.error("Goal synchronization failed", error))
      .finally(() => {
        running = undefined;
      });
  };
  const timer = setInterval(tick, 10_000);
  timer.unref();
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    unsubscribe();
    await running;
  };
}
