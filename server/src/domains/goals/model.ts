import { dailyValues, rollingTrend, dayNumber, DAY_MS } from '../weight/trend.js';
import { epley } from '../training/strength.js';
export { epley } from '../training/strength.js';
import type { sessionsFrom } from '../training/model.js';
export type GoalType = 'body_weight' | 'weight_reps' | 'sets_reps';
export interface Goal {
  id: string; name: string; type: GoalType; exercise: string; target: number; targetMax: number | null;
  reps: number; sets: number; milestone: string | null; deadline: string; createdAt: string;
  baseline: { value: number; day: string; label: string } | null; achievedAt: string | null; origin: string;
}
export interface Milestone { id: string; name: string; deadline: string }
export type Session = ReturnType<typeof sessionsFrom>['sessions'][number];
export type Weight = { id: string; day: string; kg: number };
export type Point = { day: string; value: number; label: string; id: string; achieved: boolean };
const clock = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Vienna',year:'numeric',month:'2-digit',day:'2-digit'});
export const createdDay = (stamp:string) => stamp.length>10 && Number.isFinite(Date.parse(stamp)) ? clock.format(new Date(stamp)) : stamp.slice(0,10);
const perHand=(series:string)=>{try{return JSON.parse(series)[2]==='dumbbell';}catch{return false;}};
const clamp = (n: number) => Math.max(0, Math.min(100, n));
const dayOf = (n: number) => new Date(Math.floor(n) * DAY_MS).toISOString().slice(0, 10);

export function historyFor(goal: Pick<Goal, 'type'|'exercise'|'target'|'targetMax'|'reps'|'sets'>, weights: Weight[], sessions: Session[], today: string): Point[] {
  if (goal.type === 'body_weight') {
    const days = dailyValues(weights.filter(w => w.day <= today));
    return rollingTrend(days).map(point => ({ day: dayOf(point.x), value: point.kg,
      label: `${point.kg.toFixed(2)} kg · 7-day average`, id: '', achieved: false }));
  }
  return sessions.flatMap(session => {
    if (!session.day || session.day > today) return [];
    const exercise = session.exercises.find(exercise => exercise.series === goal.exercise);
    if (!exercise) return [];
    // Assistance, unknown load conventions and mixed exercise IDs never become weighted goals.
    if (goal.type === 'weight_reps' && !['barbell','dumbbell','equipment','weighted'].includes(exercise.mode)) return [];
    const numbered=new Map<number,typeof exercise.sets[number]>();
    for(const set of exercise.sets){if(set.order!=null&&Number.isInteger(set.order)&&set.order>0){const previous=numbered.get(set.order);if(previous&&(previous.load!==set.load||previous.reps!==set.reps))return [];numbered.set(set.order,set);}}
    const sets = exercise.sets.filter(set=>set.order==null||!numbered.has(set.order)||numbered.get(set.order)===set).filter(set => set.reps !== null && Number.isInteger(set.reps) && set.reps > 0 &&
      (goal.type === 'sets_reps' || (set.load !== null && Number.isFinite(set.load) && set.load > 0 && set.reps <= 30)));
    if (!sets.length) return [];
    const sorted = [...sets].sort((a,b) => b.reps! - a.reps!);
    const qualifying = sorted.filter(set => goal.target <= 0 ? exercise.mode !== 'assisted' : set.load != null && set.load >= goal.target);
    const chosen = goal.type === 'weight_reps' ? sets.reduce((best,set) => epley(set.load!,set.reps!) > epley(best.load!,best.reps!) ? set : best) : qualifying[Math.min(goal.sets, qualifying.length)-1];
    if (!chosen) return [{ day:session.day, value:0, label:'No qualifying sets', id:session.id, achieved:false }];
    const actual = goal.type === 'weight_reps' ? sets.some(set => set.load! >= goal.target && set.reps! >= goal.reps) : qualifying.length >= goal.sets && qualifying[goal.sets-1].reps! >= goal.reps;
    return [{ day: session.day, value: goal.type === 'weight_reps' ? epley(chosen.load!,chosen.reps!) : qualifying.slice(0,goal.sets).reduce((sum,set)=>sum+Math.min(set.reps!,goal.reps),0),
      label: goal.type === 'weight_reps' ? `${chosen.load} ${exercise.mode==='dumbbell'?'kg/hand':'kg'} × ${chosen.reps}` : qualifying.slice(0,goal.sets).map(set=>set.reps).join('/') + ` reps${goal.target ? ` · ≥${goal.target} kg` : ''}`,
      id: session.id, achieved: actual }];
  }).sort((a,b)=>a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
}

export function evaluateGoal(goal: Goal, milestone: Milestone | undefined, weights: Weight[], sessions: Session[], today: string) {
  const valid = (goal.targetMax==null || (Number.isFinite(goal.targetMax)&&goal.targetMax>=goal.target)) && Number.isFinite(goal.target) && goal.target >= (goal.type==='body_weight'?1:goal.type==='sets_reps'?0:0.1) && Number.isFinite(Date.parse(milestone?.deadline || goal.deadline)) && (goal.type==='body_weight' || (Number.isInteger(goal.reps) && goal.reps>0 && Number.isInteger(goal.sets) && goal.sets>0));
  const history = valid ? historyFor(goal, weights, sessions, today) : [];
  const current = history.at(-1) ?? null;
  const baseline = goal.baseline;
  const targetValue = goal.type === 'body_weight' ? goal.target : goal.type === 'weight_reps' ? epley(goal.target, goal.reps) : goal.sets * goal.reps;
  const direction = goal.type === 'body_weight' && baseline && baseline.value > goal.target ? -1 : 1;
  const deadline = milestone?.deadline || goal.deadline;
  const remainingDays = Number.isFinite(dayNumber(deadline)) ? Math.ceil(dayNumber(deadline) - dayNumber(today)) : 0;
  const creation = createdDay(goal.createdAt);
  const previous = history.filter(point=>point.day<creation).at(-1);
  const afterCreation = [...(previous ? [previous] : []),...history.filter(point => point.day >= creation)];
  const reached = afterCreation.find(point => goal.type === 'body_weight'
    ? (goal.targetMax != null ? point.value >= goal.target && point.value <= goal.targetMax : direction * (point.value-goal.target) >= 0)
    : point.achieved);
  const proximity = current && targetValue > 0 ? clamp(goal.type === 'body_weight' && direction < 0 ? targetValue / current.value * 100 : current.value / targetValue * 100) : null;
  const required = baseline ? direction * (targetValue-baseline.value) : null;
  const progress = current && baseline && required != null ? (required > 0 ? (direction*(current.value-baseline.value))/required*100 : (direction*(current.value-targetValue)>=0 ? 100 : 0)) : null;
  const stale = current ? dayNumber(today)-dayNumber(current.day) > (goal.type === 'body_weight' ? 7 : 21) : false;
  const achievedAt = goal.achievedAt || reached?.day || null;
  return { ...goal, deadline, history, records: goal.type === 'body_weight' ? weights.filter(w=>w.day<=today).sort((a,b)=>a.day.localeCompare(b.day)).map(w=>({day:w.day,label:`${w.kg} kg`,id:w.id,achieved:false})) : history, current, targetValue, proximity, progress, stale, achievedAt, remainingDays,
    actualChange: current && baseline ? current.value-baseline.value : null,
    requiredWeekly: achievedAt ? 0 : current && !stale && remainingDays > 0 ? (goal.type==='body_weight' ? targetValue-current.value : Math.max(0,targetValue-current.value))*7/remainingDays : null,
    status: !valid ? 'invalid' : achievedAt ? 'achieved' : !current ? 'missing' : stale ? 'outdated' : remainingDays < 0 ? 'overdue' : 'active',
    requiredLine: valid && baseline ? [{ day: baseline.day, value: baseline.value }, { day: deadline, value: targetValue }] : [],
    unit: goal.type === 'body_weight' ? 'kg' : goal.type === 'weight_reps' ? (perHand(goal.exercise)?'kg/hand e1RM':'kg e1RM') : 'reps',
  };
}
export type EvaluatedGoal = ReturnType<typeof evaluateGoal>;
