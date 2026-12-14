import assert from "node:assert/strict";
import {test} from "node:test";
import {snapshotSchema,graphProfile} from "../dist/src/integrations/providers/skiline-model.js";
import {previewSnapshot} from "../dist/src/domains/physical-activity/skiline-ingest.js";
import {manualInput} from "../dist/src/domains/physical-activity/model.js";
const day=id=>({id,date:"2026-01-03T00:00:00Z",duration:3600,resortId:"001:2",resort:{name:"Fixture",timeZoneId:"Europe/Vienna"},liftCount:1,verticalMeters:1000,slopeDistance:2000});
const graph=id=>({detail:{skiingDayId:id,minY:1000,maxY:2000,skiingDay:{id:Number(id)},graphData:[{x:3240,y:1000,time:"09:00",lift:"Fixture lift",sectionId:1},{x:3270,y:0,time:"09:05"}]}});
const fixture=()=>({accountId:7,tickets:[],seasons:[{season:2025,days:[day("1"),day("2")],graphs:[graph("1"),graph("2")]}]});
test("Skiline IDs, exact duplicate evidence and graph scaling",()=>{
  const parsed=snapshotSchema.parse(fixture());
  assert.equal(parsed.accountId,"7");
  assert.equal(parsed.seasons[0].days[0].resortId,"001:2");
  assert.equal(previewSnapshot(parsed).duplicateProfiles,1);
  assert.deepEqual(graphProfile(parsed.seasons[0].graphs[0].detail).map(x=>[x.seconds,x.altitude]),[[32400,1000],[32700,2000]]);
  const invalid=fixture();invalid.seasons[0].graphs[0].detail.skiingDay.id=9;
  assert.equal(snapshotSchema.safeParse(invalid).success,false);
});
test("Manual activity supports date-only and rejects mismatched interval",()=>{
  const input={requestId:"95a7c3ec-0e61-4726-9aef-f1a733dcf70f",sport:"Bouldering",day:"2026-01-03"};
  assert.equal(manualInput.safeParse(input).success,true);
  assert.equal(manualInput.safeParse({...input,startedAt:"2026-01-03T10:00:00Z"}).success,false);
  assert.equal(manualInput.safeParse({...input,startedAt:"2026-01-03T10:00:00Z",completedAt:"2026-01-03T11:00:00Z",timezone:"Europe/Vienna",durationSeconds:120}).success,false);
});
