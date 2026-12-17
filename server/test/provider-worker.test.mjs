import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";

const build=process.env.DACHO_TEST_BUILD_DIR||"../dist";
const {runJsonWorkerDetailed}=await import(build+"/src/integrations/runtime/subprocess.js");
const schema=z.object({ok:z.literal(true)});
const run=(script,timeout=5000)=>runJsonWorkerDetailed(process.execPath,["-e",script],process.cwd(),{},timeout,schema);

test("worker diagnostics distinguish safe failure classes without returning raw output",async()=>{
  assert.deepEqual(await run('process.stdout.write(JSON.stringify({ok:true}))'),{ok:true,value:{ok:true}});
  assert.deepEqual(await run('process.exit(3)'),{ok:false,reason:"nonzero_exit"});
  assert.deepEqual(await run('process.stdout.write("private malformed data")'),{ok:false,reason:"invalid_json"});
  assert.deepEqual(await run('process.stdout.write(JSON.stringify({private:"secret"}))'),{ok:false,reason:"invalid_schema"});
  assert.deepEqual(await run('setTimeout(()=>{},10000)',100),{ok:false,reason:"timeout"});
  assert.deepEqual(await runJsonWorkerDetailed(process.execPath+"/missing",[],process.cwd(),{},5000,schema),{ok:false,reason:"spawn_error"});
  assert.deepEqual(await runJsonWorkerDetailed(process.execPath+"-missing",[],process.cwd(),{},5000,schema),{ok:false,reason:"spawn_error"});
});
