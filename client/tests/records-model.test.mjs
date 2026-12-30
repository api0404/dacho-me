import assert from "node:assert/strict";
import test from "node:test";
import { affectedDomains, recordDomain, RecordFreshness } from "../src/shared/records.ts";
import { routes, isWorkspace, pageForPath, routeForPath, sectionFor } from "../src/shared/page.ts";

test("all workspace routes share navigation and session metadata, including legacy aliases", () => {
 for (const route of routes.filter(route=>route.workspace)) for (const path of route.paths) {
  assert.equal(isWorkspace(path),true);
  assert.equal(isWorkspace(path+"/"),true);
  assert.equal(pageForPath(path),route.page);
  assert.equal(routeForPath(path+"/").module,route.module);
 }
 assert.equal(isWorkspace('/goals/'),true);
 assert.equal(sectionFor('/account/'),'more');
 assert.equal(sectionFor('/training/settings/'),'boostcamp');
 for (const path of ['/','/nikolas','/sign-in','/privacy','/not/a/route']) assert.equal(isWorkspace(path),false);
 assert.equal(pageForPath('/nikolas'),'profile');
});
test("one dependency map covers mutation invalidation for cache and retained views", () => {
 assert.equal(recordDomain('/api/goals?day=today'),'goals');
 assert.deepEqual(affectedDomains('/api/weight/measurements'),['weight','goals','fitness-media']);
 assert.deepEqual(affectedDomains('/api/goals/abc'),['goals','weight']);
 assert.deepEqual(affectedDomains('/api/boostcamp/sync'),['training','goals','fitness-media']);
 assert.deepEqual(affectedDomains('/api/nutrition/entries'),['nutrition']);
 assert.deepEqual(affectedDomains('/api/account/profile'),[]);
 assert.deepEqual(affectedDomains('/api/account/personal-details'),['nutrition']);
 assert.deepEqual(affectedDomains('/api/files/id'),['fitness-media']);
 assert.deepEqual(affectedDomains('/api/fitness-media/body'),['fitness-media']);
 assert.deepEqual(affectedDomains('/api/journal/entries'),['journal']);
 assert.deepEqual(affectedDomains('/api/places/zones'),['places']);
 assert.deepEqual(affectedDomains('/api/digital-activity/rules'),['digital-activity']);
 assert.deepEqual(affectedDomains(),['nutrition','weight','training','activity','goals','fitness-media','journal','places','digital-activity']);
});
test("refreshes cannot swallow invalidations that arrive while a request is in flight", () => {
 const freshness=new RecordFreshness();
 const before=freshness.capture();
 freshness.invalidate();
 freshness.markFresh(before);
 assert.equal(freshness.stale(30_000),true);
 freshness.markFresh(freshness.capture());
 assert.equal(freshness.stale(30_000),false);
 freshness.invalidate();
 assert.equal(freshness.stale(30_000),true);
});
