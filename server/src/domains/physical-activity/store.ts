import { randomUUID } from "node:crypto";
import { postgresConnection } from "../../shared/postgres.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { HttpError } from "../../shared/errors.js";
import type { ManualInput } from "./model.js";
export async function saveManual(user:string,input:ManualInput) {
  return postgresWriteReceipt(user,"physical_activity.create",input.requestId,input,async()=>{
    const id=randomUUID();
    const seconds=input.startedAt&&input.completedAt?(Date.parse(input.completedAt)-Date.parse(input.startedAt))/1000:input.durationSeconds??null;
    await postgresConnection().query(
      "INSERT INTO physical_activity.sessions(user_id,id,sport,day,timezone,started_at,completed_at,duration_seconds,duration_kind,title,location,notes,rpe,origin) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'manual')",
      [user,id,input.sport,input.day,input.timezone??null,input.startedAt??null,input.completedAt??null,seconds,input.startedAt?"elapsed":seconds===null?"unknown":"manual",input.title,input.location,input.notes,input.rpe??null]);
    return {id};
  });
}
export async function deleteManual(user:string,id:string) {
  const result=await postgresConnection().query("DELETE FROM physical_activity.sessions WHERE user_id=$1 AND id=$2 AND origin='manual'",[user,id]);
  if(!result.rowCount) throw new HttpError(404,"Manual activity not found.");
  return {deleted:true};
}
export async function listSessions(user:string,limit=50,offset=0) {
  // Read-only projection of training: preserve workout IDs and do not duplicate training records.
  const {rows}=await postgresConnection().query(`
    SELECT * FROM (
      SELECT s.id::text, s.sport, s.day::text, s.started_at AS "startedAt", s.completed_at AS "completedAt", s.duration_seconds AS "durationSeconds", s.duration_kind AS "durationKind",s.title,s.location,s.notes,s.rpe,s.origin,
        (SELECT count(*)::int FROM skiline.days d WHERE d.user_id=s.user_id AND d.session_id=s.id) AS "sourceCount",
        EXISTS(SELECT 1 FROM skiline.days d JOIN skiline.days other ON other.user_id=d.user_id AND other.account_id=d.account_id AND other.local_day=d.local_day AND other.resort_id=d.resort_id AND other.session_id<>d.session_id WHERE d.user_id=s.user_id AND d.session_id=s.id) AS "reviewRequired"
      FROM physical_activity.sessions s WHERE s.user_id=$1
      UNION ALL
      SELECT id,'Strength training',day::text, CASE WHEN started_at<completed_at THEN started_at ELSE NULL END,completed_at,duration_seconds,'provider',title,'','',NULL,'training',1,false FROM training.sessions WHERE user_id=$1 AND day IS NOT NULL
    ) AS sessions ORDER BY day DESC,id LIMIT $2 OFFSET $3`,[user,limit+1,offset]);
  return {items:rows.slice(0,limit),nextOffset:rows.length>limit?offset+limit:null};
}
export async function skiDetail(user:string,id:string){
  const {rows}=await postgresConnection().query("SELECT day_id AS id,season,local_day::text AS day,resort_id AS \"resortId\",summary,graph FROM skiline.days WHERE user_id=$1 AND session_id=$2 ORDER BY day_id",[user,id]);
  if(!rows.length)throw new HttpError(404,"Ski activity not found.");
  return {records:rows};
}
