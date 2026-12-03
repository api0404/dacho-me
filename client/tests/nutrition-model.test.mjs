import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
const built=await build({entryPoints:[new URL('../src/features/nutrition/types.ts',import.meta.url).pathname],bundle:true,write:false,format:'esm',platform:'node'});
const {intakeAverages,completenessLabel,kcal}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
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
