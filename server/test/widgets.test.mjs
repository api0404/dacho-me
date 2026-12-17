import test from "node:test";
import assert from "node:assert/strict";
const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { nutritionWidgetDto } = await import(build + "/src/domains/widgets/nutrition.js");
const { parseWidgetBearer } = await import(build + "/src/domains/widgets/tokens.js");

const goals = {kcal:4250,protein:180,carbs:579,fat:135};
const day = {day:"2026-12-17",count:1,totals:{kcal:3240,protein:154,carbs:390,fat:118},targets:goals,remaining:{kcal:1010,protein:26,carbs:189,fat:17},partial:false};
const now = new Date("2026-12-17T10:00:00Z");
test("nutrition DTO exposes canonical totals, units and remaining values", () => {
  const dto = nutritionWidgetDto(day,"Europe/Vienna",now);
  assert.equal(dto.status,"ok");
  assert.deepEqual(dto.data.energy,{consumed:3240,target:4250,remaining:1010,unit:"kcal"});
  assert.equal(dto.data.protein.unit,"g");
  assert.equal(dto.generatedAt,now.toISOString());
  assert.equal(dto.date,day.day);
  assert.deepEqual(Object.keys(dto).sort(),["data","date","generatedAt","schemaVersion","status","timezone"]);
});
test("empty, unknown and over-target amounts stay distinct", () => {
  const empty = nutritionWidgetDto({...day,count:0,totals:{kcal:null,protein:null,carbs:null,fat:null},remaining:goals},"Europe/Vienna",now);
  assert.equal(empty.status,"empty");
  assert.equal(empty.data.energy.consumed,0);
  const partial = nutritionWidgetDto({...day,partial:true,totals:{...day.totals,kcal:5000,protein:null},remaining:{...day.remaining,kcal:-750,protein:null}},"Europe/Vienna",now);
  assert.equal(partial.status,"partial");
  assert.equal(partial.data.energy.remaining,-750);
  assert.equal(partial.data.protein.consumed,null);
  assert.equal(partial.data.protein.remaining,null);
});
test("only dedicated bearer tokens are parsed", () => {
  const token="dw1_"+"a".repeat(64);
  assert.equal(parseWidgetBearer("Bearer "+token),token);
  for(const value of [undefined,token,"Bearer other","Bearer "+token+" extra"]) assert.throws(()=>parseWidgetBearer(value));
});
