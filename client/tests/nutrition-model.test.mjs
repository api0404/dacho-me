import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
const built=await build({entryPoints:[new URL('../src/features/nutrition/types.ts',import.meta.url).pathname],bundle:true,write:false,format:'esm',platform:'node'});
const {intakeAverages,completenessLabel,kcal,entryChange,entryAmount,mealTime}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('completed-day averages distinguish probable/partial logs and never treat missing intake as zero',()=>{
 const row=(completeness,kcal,count=1)=>({completeness,count,totals:{kcal},partial:completeness!=='Vollständig'});
 const data=[row('Vollständig',3000.4),row('Wahrscheinlich vollständig',3200.6),row('Unvollständig',500),row('',null,0),row('Vollständig',null)];
 const result=intakeAverages(data);
 assert.equal(result.completed,3100.5);assert.equal(result.completedCount,2);assert.equal(result.loggedCount,3);assert.equal(result.logged,6701/3);
 assert.equal(result.completeCount,1);assert.equal(result.probableCount,1);assert.equal(result.partialCount,1);
 assert.equal(intakeAverages([]).completed,null);
 assert.equal(completenessLabel(row('Wahrscheinlich vollständig',3000)),'Probably complete');
 assert.equal(completenessLabel(row('',null,0)),'Untracked');
 assert.equal(kcal(3000.6),new Intl.NumberFormat(undefined,{maximumFractionDigits:0}).format(3000.6));
 assert.equal(data[0].totals.kcal,3000.4,'rounding is display-only');
});
test('entry corrections send only what changed and keep a moved entry without a guessed time',()=>{
 const before={foodId:'a',amount:100,inPieces:false,day:'2026-01-03',time:'08:00',estimated:true,notes:'',refresh:false};
 assert.equal(entryChange(before,{...before}),null);
 assert.deepEqual(entryChange(before,{...before,notes:'x'}),{notes:'x'});
 assert.deepEqual(entryChange(before,{...before,amount:120}),{quantity:120,estimated:true},'a changed amount keeps the chosen estimate');
 assert.deepEqual(entryChange(before,{...before,amount:2,inPieces:true,estimated:false}),{pieces:2,estimated:false});
 assert.deepEqual(entryChange(before,{...before,day:'2026-01-02'}),{day:'2026-01-02',time:'08:00'});
 assert.deepEqual(entryChange(before,{...before,time:''}),{time:null});
 assert.deepEqual(entryChange(before,{...before,refresh:true}),{refreshMacros:true});
});
test('entry labels show pieces with their weight and the account meal time',()=>{
 const entry={quantity:120,unit:'g',loggedQuantity:{value:2,unit:'piece'}};
 assert.equal(entryAmount(entry),'2 pieces · 120 g');
 assert.equal(entryAmount({...entry,loggedQuantity:null}),'120 g');
 assert.equal(mealTime('2026-01-03T07:15:00.000Z'),'08:15');
 assert.equal(mealTime(null),'');
});
