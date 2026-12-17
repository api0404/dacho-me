import { accountToday } from "../../shared/account-calendar.js";
import { shift } from "../../shared/calendar.js";
import { postgresConnection } from "../../shared/postgres.js";
import { overview as occupancyOverview } from "../occupancy/storage.js";
import { currentProgramDays, type StoredPlan } from "../training/boostcamp-program.js";
import { readWeights } from "../weight/body.js";
import { dailyValues, dayNumber, rollingTrend, summary } from "../weight/trend.js";
import { effectiveWeightSettings } from "../goals/service.js";

export async function readGymWidget(user: string, admin: boolean, now = Date.now()) {
  const overview = await occupancyOverview(user,admin,now);
  const base = { schemaVersion: 1, generatedAt: new Date(now).toISOString() };
  if (!overview.studio || !("state" in overview)) return { ...base, status: "unconfigured" as const, studio: null };
  const capacity = overview.display.capacity;
  const fresh = overview.state === "valid";
  const adaptive = fresh ? overview.experimental?.estimatedPeople ?? null : null;
  const percentage = fresh ? overview.latest?.percentage ?? null : null;
  return { ...base, status: overview.state, studio: overview.studio.name, capacity,
    people: adaptive !== null ? Math.round(adaptive) : null,
    reportedPercentage: percentage,
    sampledAt: fresh && overview.latest ? new Date(overview.latest.sampledAt).toISOString() : null,
    forecasts: (overview.forecasts ?? []).filter(f=>f.start > now && f.start <= now + 3*3600000).map(f=>({
      start:new Date(f.start).toISOString(), percentage:f.baseline ?? f.provider, source:f.baseline !== null ? "model" : "provider",
    })),
    recommendation: overview.recommendation ?? null,
  };
}

export function nextWorkoutDto(plan: StoredPlan | undefined, now = new Date()) {
  const base = { schemaVersion:1, generatedAt:now.toISOString() };
  if (!plan) return { ...base, status:"empty" as const, workout:null };
  const candidates = currentProgramDays(plan).filter(day=>day.providerDay===plan.next_day);
  const next = candidates.length === 1 ? candidates[0] : null;
  return { ...base, status: next ? "ok" as const : "unconfirmed" as const,
    checkedAt:plan.checked_at.toISOString(), program:plan.snapshot.title,
    workout:next ? { name:next.name, sets:next.sets, exerciseCount:next.slots.length,
      exercises:next.slots.slice(0,6).map(slot=>({name:slot.alias||slot.name,sets:slot.sets,reps:slot.reps,perSide:slot.perSide})) } : null,
  };
}
export async function readNextWorkoutWidget(user: string) {
  const { rows:[plan] } = await postgresConnection().query<StoredPlan>(
    "SELECT * FROM training.boostcamp_program_versions WHERE user_id=$1 ORDER BY major DESC, minor DESC LIMIT 1",[user]);
  return nextWorkoutDto(plan);
}

export function weightWidgetDto(measurements: {day:string;kg:number}[], day:string, target:number|null, now=new Date()) {
  const points=dailyValues(measurements);
  const stats=summary(points,dayNumber(day));
  const recent=rollingTrend(points).filter(p=>p.x>=dayNumber(day)-13).slice(-14);
  const latest=measurements.at(-1);
  return { schemaVersion:1,generatedAt:now.toISOString(),status:latest?"ok" as const:"empty" as const,
    latest:latest?{day:latest.day,kg:latest.kg}:null,average:stats.average,weeklyRate:stats.weekly,target,
    trend:recent.map(p=>({day:new Date(Math.floor(p.x)*86400000).toISOString().slice(0,10),kg:p.kg})),
  };
}
export async function readWeightWidget(user:string) {
  const day=await accountToday(user);
  const [history,settings]=await Promise.all([readWeights(user,shift(day,-34),day),effectiveWeightSettings(user)]);
  return weightWidgetDto(history.measurements,day,settings.target);
}
