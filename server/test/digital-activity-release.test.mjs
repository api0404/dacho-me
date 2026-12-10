import assert from "node:assert/strict";
import {test} from "node:test";
const {selectWindowsRelease,windowsReleaseUrl}=await import("../dist/src/domains/digital-activity/releases.js");
const release=(build,overrides={})=>{
  const tag="digital-activity-v1.2.1-build."+build;
  const url="https://github.com/api0404/dacho-me/releases/download/"+tag+"/";
  return {tag_name:tag,draft:false,prerelease:false,assets:["DachoActivitySetup.exe","SHA256SUMS.txt"].map(name=>({name,state:"uploaded",size:100,browser_download_url:url+name})),...overrides};
};
test("Select the highest completed Windows build, independent of global latest and publication order",()=>{
  const latest=release(42);
  assert.deepEqual(selectWindowsRelease([release(11),release(99,{draft:true}),release(90,{prerelease:true}),release(88,{tag_name:"v2.0.0"}),latest,release(41)]),{build:42,url:latest.assets[0].browser_download_url});
});
test("Ignore incomplete, foreign and malformed release assets",()=>{
  const wrong=release(100);
  wrong.assets[0].browser_download_url="https://example.test/installer.exe";
  assert.equal(selectWindowsRelease([wrong,release(99,{assets:[]}),release(98,{assets:[release(98).assets[0]]}),null,{},release("999999999999999999")]),undefined);
});
test("Unavailable GitHub API never redirects to a stale local installer",async t=>{
  const stub=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:503}));
  await assert.rejects(windowsReleaseUrl(),error=>error.status===503);
  assert.equal(stub.mock.callCount(),1);
});
