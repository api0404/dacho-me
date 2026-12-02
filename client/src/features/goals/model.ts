import type { EvaluatedGoal, Milestone } from '../../../../server/src/domains/goals/model.ts';
export type { EvaluatedGoal };
export interface Overview {
 connected:boolean; sources:{goals:string;milestones:string}|null; types:string[];
 goals:EvaluatedGoal[]; milestones:(Milestone&{remainingDays:number;total:number;achieved:number})[];
 exercises:{series:string;name:string;mode:string;perSide:boolean}[]; errors:string[];
}
export const number=(value:number|null|undefined,digits=1)=>value==null?'—':new Intl.NumberFormat(undefined,{maximumFractionDigits:digits}).format(value);
export const percent=(value:number|null)=>value==null?'—':number(value,0)+'%';
const loadUnit=(goal:{exercise?:string})=>{try{return JSON.parse(goal.exercise??'')[2]==='dumbbell'?'kg/hand':'kg';}catch{return 'kg';}};
export const targetLabel=(goal:Pick<EvaluatedGoal,'type'|'target'|'targetMax'|'reps'|'sets'>&{exercise?:string})=>goal.type==='body_weight'?`${number(goal.target)}${goal.targetMax?'–'+number(goal.targetMax):''} kg`:goal.type==='weight_reps'?`${number(goal.target)} ${loadUnit(goal)} × ${goal.reps}`:`${goal.sets} × ${goal.reps}${goal.target?' · ≥'+number(goal.target)+' kg':''}`;
export const dateLabel=(value:string)=>/^\d{4}-\d{2}-\d{2}/.test(value)?new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric'}).format(new Date(value.slice(0,10)+'T12:00:00Z')):'No date';
export const daysLabel=(days:number)=>!Number.isFinite(days)?'No date':days<0?`${Math.abs(days)} days overdue`:days===0?'Due today':`${days} days left`;

// Keep unknown percentages after measurable goals and preserve source order for ties.
export function goalsByProximity<T extends { proximity: number | null }>(goals: readonly T[]): T[] {
 return [...goals].sort((a,b)=>(a.proximity ?? Infinity)-(b.proximity ?? Infinity));
}
