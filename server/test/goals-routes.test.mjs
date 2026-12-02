import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test,{after} from 'node:test';
import Fastify from 'fastify';
import {randomUUID} from 'node:crypto';
const root=await mkdtemp(path.join(os.tmpdir(),'dacho-goals-'));
process.env.UPLOAD_DIR=path.join(root,'uploads');process.env.BETTER_AUTH_SECRET='goal-test-secret-with-at-least-thirty-two-characters';
const build=process.env.DACHO_TEST_BUILD_DIR||'../dist';
const {db}=await import(`${build}/src/shared/database.js`);
const {saveNotionToken}=await import(`${build}/src/domains/integrations/notion/connection.js`);
const {Notion}=await import(`${build}/src/domains/integrations/notion/client.js`);
const {saveSources,sourcesFor,goalFields,milestoneFields}=await import(`${build}/src/domains/goals/store.js`);
const {registerGoalRoutes}=await import(`${build}/src/domains/goals/routes.js`);
const {saveSource,settingsFor}=await import(`${build}/src/domains/weight/settings.js`);
const {HttpError}=await import(`${build}/src/shared/errors.js`);
const {today,shift}=await import(`${build}/src/domains/nutrition/data.js`);
const sources=new Map(),pages=new Map();let writes=0;
const users=['alice','bob','blocked'];
for(const user of users){db.prepare('INSERT INTO user(id,name,email,role,createdAt,updatedAt)VALUES(?,?,?,?,?,?)').run(user,user,user+'@test.invalid','user',Date.now(),Date.now());db.prepare('INSERT INTO user_modules(user_id,files,atlas,boostcamp,nutrition,weight)VALUES(?,0,0,0,0,?)').run(user,user==='blocked'?0:1);saveNotionToken(user,'token-'+user);const goals=randomUUID(),milestones=randomUUID();saveSources(user,goals,milestones);sources.set(goals,{owner:user,fields:goalFields,milestones});sources.set(milestones,{owner:user,fields:milestoneFields});const weight=randomUUID();sources.set(weight,{owner:user,fields:{}});saveSource(user,weight);for(let i=1;i<=3;i++){const id=randomUUID();pages.set(id,{id,object:'page',parent:{type:'data_source_id',data_source_id:weight},created_time:new Date().toISOString(),last_edited_time:new Date().toISOString(),properties:{Datum:{date:{start:shift(today(),-i)}},'Gewicht (kg)':{number:76}}});}}
const original=Notion.prototype.request;
Notion.prototype.request=async function(endpoint,method='GET',body){
 if(endpoint.startsWith('/blocks/'))return {results:[{id:'intro',type:'paragraph',paragraph:{rich_text:[{plain_text:'Stichtag: '+shift(today(),70)+' · Ausgangsstand: '+shift(today(),2*-1)}]}},{id:'legacy-weight-checklist-entry',type:'to_do',to_do:{rich_text:[{plain_text:'83–84 kg Körpergewicht'}]}}],has_more:false,next_cursor:null};
 const allowed=source=>sources.get(source)?.owner===this.token.replace('token-','');
 if(endpoint.startsWith('/data_sources/')){const [id,action]=endpoint.slice(14).split('/');if(!allowed(id))throw new HttpError(409,'Not accessible');if(action==='query'){let result=[...pages.values()].filter(p=>p.parent.data_source_id===id&&!p.in_trash);const filter=body?.filter;if(filter){result=result.filter(p=>filter.relation?(p.properties[filter.property]?.relation??[]).some(r=>r.id===filter.relation.contains):(p.properties[filter.property]?.rich_text??[]).map(t=>t.plain_text??t.text?.content??'').join('')===filter.rich_text.equals);}return{results:result,has_more:false,next_cursor:null};}const config=sources.get(id);return{id,properties:Object.fromEntries(Object.entries(config.fields).map(([name,type])=>[name,{type,...(type==='relation'?{relation:{data_source_id:config.milestones}}:{})}]))};}
 if(endpoint==='/pages'&&method==='POST'){if(!allowed(body.parent.data_source_id))throw new HttpError(409,'Not accessible');const id=randomUUID(),page={id,object:'page',parent:body.parent,properties:body.properties,created_time:new Date().toISOString(),last_edited_time:new Date().toISOString()};pages.set(id,page);writes++;return page;}
 if(endpoint.startsWith('/pages/')){const page=pages.get(endpoint.slice(7));if(!page||(method==='PATCH'&&!allowed(page.parent.data_source_id)))throw new HttpError(404,'Not found');if(method==='PATCH'){Object.assign(page,body);if(body.properties)page.properties={...page.savedProperties,...body.properties};writes++;}return page;}
 throw new Error('Unexpected '+endpoint);
};
// Keep Notion's merge semantics when patching properties.
const raw=Notion.prototype.request;
Notion.prototype.request=async function(endpoint,method='GET',body){const page=pages.get(endpoint.slice(7));if(page&&method==='PATCH'&&body?.properties)body={...body,properties:{...page.properties,...body.properties}};return raw.call(this,endpoint,method,body);};
const app=Fastify();app.decorateRequest('principal',null);app.addHook('onRequest',async req=>{const user=req.headers['x-test-user'];if(user)req.principal={id:user,name:user};});app.setErrorHandler((error,req,reply)=>reply.code(error.status??error.statusCode??500).send({error:error.message}));await app.register(registerGoalRoutes);await app.ready();
const request=(user,url,method='GET',payload)=>app.inject({url,method,headers:user?{'x-test-user':user}:{},payload});
after(async()=>{Notion.prototype.request=original;await app.close();db.close();});

test('Notion goals CRUD is isolated, idempotent and keeps immutable baselines and achievement dates',async()=>{
 assert.equal((await request(null,'/goals/overview')).statusCode,401);
 const milestone=(await request('alice','/goals/milestones','POST',{booking:randomUUID(),name:'Winter',deadline:shift(today(),70)})).json();assert.ok(milestone.id);
 const draft={booking:randomUUID(),name:'Weight',type:'body_weight',target:82,reps:0,sets:1,milestone:milestone.id};
 const created=await request('alice','/goals','POST',draft);assert.equal(created.statusCode,200,created.body);const id=created.json().id;
 assert.equal((await request('alice','/goals','POST',draft)).json().id,id);
 let result=(await request('alice','/goals/overview')).json();assert.equal(result.goals.length,1);assert.equal(result.goals[0].baseline.value,76);assert.equal(result.goals[0].progress,0);assert.equal(settingsFor("alice").target,82);assert.equal(settingsFor("alice").goalsManaged,true);assert.equal(result.milestones[0].total,1);
 assert.equal((await request('bob','/goals/'+id,'PUT',{...draft,target:83})).statusCode,404);
 assert.equal((await request('bob','/goals/'+id,'DELETE')).statusCode,404);
 assert.equal((await request('bob','/goals/overview')).json().goals.length,0);
 assert.equal((await request('blocked','/goals','POST',draft)).statusCode,403);
 assert.equal((await request('alice','/goals','POST',{...draft,type:'weight_reps'})).statusCode,403);
 assert.equal((await request('bob','/goals','POST',{...draft,booking:randomUUID()})).statusCode,404);
 assert.deepEqual((await request('blocked','/goals/overview')).json().goals,[]);
 assert.equal((await request('alice','/goals/milestones/'+milestone.id,'DELETE')).statusCode,409);
 assert.equal((await request('alice','/goals/'+id,'PUT',{...draft,target:83})).statusCode,200);
 result=(await request('alice','/goals/overview')).json();assert.equal(result.goals[0].baseline.value,76);assert.equal(result.goals[0].target,83);
 const other=sourcesFor('bob');assert.throws(()=>saveSources('alice',other.goals,other.milestones),/already linked/);
 assert.equal((await request('alice','/goals/'+id,'DELETE')).statusCode,200);
 assert.equal((await request('alice','/goals/milestones/'+milestone.id,'DELETE')).statusCode,200);
 assert.equal((await request('alice','/goals/overview')).json().goals.length,0);
 const legacy=randomUUID();pages.set(legacy,{id:legacy,object:'page',parent:{type:'page_id',page_id:randomUUID()},created_time:new Date().toISOString(),properties:{title:{title:[{plain_text:'Existing goals'}]}}});
 const importBody={page:'https://www.notion.so/'+legacy};
 const imported=await request('alice','/goals/import','POST',importBody);assert.equal(imported.statusCode,200,imported.body);assert.equal(imported.json().imported,1);
 assert.equal((await request('alice','/goals/import','POST',importBody)).json().imported,0);
 const importedOverview=(await request('alice','/goals/overview')).json();assert.equal(importedOverview.goals.length,1);assert.equal(importedOverview.milestones.length,1);assert.equal(importedOverview.goals[0].targetMax,84);assert.equal(pages.get(legacy).in_trash,undefined);

});
