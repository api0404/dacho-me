import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { evaluateGoal,epley } from '../../server/dist/src/domains/goals/model.js';
const base=process.env.FRONTEND_TEST_URL;
const screenshots='/tmp/dacho-goals-review';await mkdir(screenshots,{recursive:true});
const mile={id:'11111111-1111-4111-8111-111111111111',name:'Winter milestone',deadline:'2027-02-13'};
const later={id:'55555555-5555-4555-8555-555555555555',name:'Spring milestone',deadline:'2027-04-01'};
const series=JSON.stringify(['bench press','bench-id','barbell',false]);
const sessions=[{id:'workout:test',day:'2026-12-01',exercises:[{series,name:'Bench press',mode:'barbell',perSide:false,sets:[{load:50,reps:10,id:'set-1'}]}]}];
const weights=['2026-11-29','2026-11-30','2026-12-01'].map((day,index)=>({id:day,day,kg:76+index}));
let goals=[{id:'22222222-2222-4222-8222-222222222222',name:'Body weight',type:'body_weight',exercise:'',target:82,targetMax:null,sets:1,reps:0,milestone:mile.id,deadline:'',createdAt:'2026-11-29T12:00:00Z',baseline:{value:76.67,day:'2026-11-28',label:'76.67 kg'},achievedAt:null,origin:''},{id:'33333333-3333-4333-8333-333333333333',name:'Bench press',type:'weight_reps',exercise:series,target:60,targetMax:null,sets:1,reps:8,milestone:mile.id,deadline:'',createdAt:'2026-11-29T12:00:00Z',baseline:{value:epley(45,9),day:'2026-11-28',label:'45 kg × 9'},achievedAt:null,origin:''}];
goals[1].milestone=later.id;
const overview=()=>({connected:true,sources:{goals:'goals-source',milestones:'mile-source'},types:['body_weight','weight_reps','sets_reps'],exercises:[{series,name:'Bench press',mode:'barbell',perSide:false}],milestones:[mile,later].map(m=>({...m,remainingDays:m===mile?74:121,total:goals.filter(g=>g.milestone===m.id).length,achieved:goals.filter(g=>g.milestone===m.id&&g.achievedAt).length})),goals:goals.map(goal=>evaluateGoal(goal,goal.milestone===later.id?later:mile,weights,sessions,'2026-12-01')),errors:[]});
const browser=await chromium.launch();
const errors=[],unexpected=[];
try{
 const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
 await page.clock.setFixedTime(new Date('2026-12-02T12:00:00Z'));
 page.on('pageerror',error=>errors.push(error.message));
 page.on('dialog',dialog=>dialog.accept());
 let requests=[],imports=0,weightFailure=false;
 const workspaceDevices = new Map();
 let deviceWrites = 0;
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname;
  if(path==='/auth/get-session')return route.fulfill({json:{user:{id:'owner',name:'Nikolas Dacho',role:'admin',image:'/broken-avatar.png'}}});
  if(path.startsWith('/api/account/workspace-devices/')){
    const id=path.split('/').at(-1), prior=workspaceDevices.get(id);
    if(request.method()==='GET')return route.fulfill({json:{device:prior??null}});
    const input=request.postDataJSON();
    if((prior?.revision??null)!==input.expectedRevision)return route.fulfill({status:409,json:{error:'Device profile changed'}});
    const device={...prior,...input,id,revision:crypto.randomUUID()};
    delete device.expectedRevision;workspaceDevices.set(id,device);deviceWrites++;
    return route.fulfill({json:{device}});
  }
  if(path==='/api/account/access')return route.fulfill({json:{modules:{files:true,nutrition:true,weight:true,boostcamp:true}}});
  if(path==='/api/account/notion')return route.fulfill({json:{connected:true}});
  if(path==='/api/account/notion/setup')return route.fulfill({json:{areas:[]}});
  if(path==='/api/boostcamp/status')return route.fulfill({json:{notionConnected:true,boostcampConnected:false,running:false}});
  if(path==='/api/activity/settings')return route.fulfill({json:{connected:false,source:null}});
  if(path==='/api/goals/settings')return route.fulfill({json:{connected:true,sources:{goals:'goals-source',milestones:'mile-source'}}});
  if(path==='/api/goals/import'){imports++;return route.fulfill({json:{imported:0}});}
  if(path==='/api/goals/overview')return route.fulfill({json:overview()});
  if(/^\/api\/goals\/[^/]+\/history$/.test(path))return route.fulfill({json:{items:[{changedAt:'2026-12-02T10:00:00Z',definition:{name:'Bench press',type:'weight_reps',exercise:series,target:60,targetMax:null,reps:8,sets:1,deadline:'2027-01-15'}}],nextOffset:null}});
  if(path==='/api/goals/milestones/'+mile.id&&request.method()==='PUT'){const input=request.postDataJSON();Object.assign(mile,input);return route.fulfill({json:{id:mile.id}});}
  if(path==='/api/goals'&&request.method()==='POST'){const input=request.postDataJSON();requests.push(input);const id='44444444-4444-4444-8444-444444444444';goals.push({...goals[0],...input,id});return route.fulfill({json:{id}});}
  if(path.startsWith('/api/goals/')&&request.method()==='PUT'){const id=path.split('/').at(-1),input=request.postDataJSON();requests.push(input);goals=goals.map(goal=>goal.id===id?{...goal,...input}:goal);return route.fulfill({json:{id}});}
  if(path.startsWith('/api/goals/')&&request.method()==='DELETE'){goals=goals.filter(goal=>goal.id!==path.split('/').at(-1));return route.fulfill({json:{}});}
  if(path==='/api/weight/settings')return route.fulfill({json:{connected:true,source:'w',target:82,goalsManaged:true,activeGoal:{id:goals[0].id,name:'Body weight',target:82,targetMax:null,deadline:mile.deadline,milestone:mile.name,achievedAt:null}}});
  if(path==='/api/weight/measurements'&&weightFailure)return route.fulfill({status:503,json:{error:'Weight unavailable'}});
  if(path==='/api/weight/measurements')return route.fulfill({json:{measurements:weights.map(row=>({...row,stamp:row.day,time:'',recordedAt:row.day,source:'Manual'}))}});
  if(path==='/api/nutrition/settings')return route.fulfill({json:{connected:true,sources:{catalog:'foods',entries:'entries',daily:'daily',goals:'nutrition-goals'}}});
  if(path==='/api/nutrition/day')return route.fulfill({json:{day:'2026-12-02',count:3,totals:{kcal:2750.5,protein:180,carbs:300,fat:90},completeness:'Wahrscheinlich vollständig',partial:true,entries:[]}});
  if(path==='/api/nutrition/goals')return route.fulfill({json:{kcal:3500,protein:200,carbs:450,fat:100}});
  if(path==='/api/nutrition/history')return route.fulfill({json:{days:[]}});
  if(path==='/api/training/occupancy'&&request.method()==='GET')return route.fulfill({json:{studios:[],studio:null,bedtime:null}});
  if(path==='/api/training/sports/place-suggestions'&&request.method()==='GET')return route.fulfill({json:{items:[]}});
  if(path==='/api/training/analytics')return route.fulfill({json:{connected:false,program:{days:[]},sessions:[]}});
  if(path==='/api/journal/prompts'&&request.method()==='GET')return route.fulfill({json:{prompts:[]}});
  if(path==='/api/activity/sleep')return route.fulfill({json:{timezone:'Europe/Vienna',day:'2026-12-02',check:false,lastSignal:null,nights:[]}});
  if(path==='/api/activity/history')return route.fulfill({json:{connected:false,days:[]}});
  if(path.startsWith('/api/')){unexpected.push(request.method()+' '+path);return route.fulfill({status:501,json:{error:'Unexpected fixture request: '+path}});}
  if(path==='/broken-avatar.png')return route.fulfill({status:404,body:''});
  return route.continue();
 });
 await page.goto(base+'/goals');
 const tabs=page.getByRole('navigation',{name:'Application tabs'});
 await tabs.getByRole('link',{name:'Goals',exact:true}).waitFor({state:'visible'});
 assert.deepEqual(await tabs.getByRole('link').allTextContents(),['Home','Nutrition','Body','Activity','Goals']);
 await page.getByRole('heading',{name:'Winter milestone',exact:true}).waitFor();
 assert.equal(await tabs.getByRole('link',{name:'Goals',exact:true}).getAttribute('aria-current'),'page');
 assert.equal(await page.getByText('Goals in Notion',{exact:true}).count(),0);
 assert.equal(await page.getByText('Import existing goals',{exact:true}).count(),0);
 assert.equal(await page.locator('.goal-group.dashboard-panel').count(),2);
 assert.ok(await page.locator('.goal-group').first().evaluate(el=>parseFloat(getComputedStyle(el).paddingTop)>=14));
 assert.ok(await page.locator('.goal-row progress').first().evaluate(el=>el.getBoundingClientRect().height)>=12);
 // The page leads with the same progress as Home, not with the share of the target.
 const weightRow=page.locator('.goal-row').filter({has:page.getByRole('heading',{name:'Body weight',exact:true})});
 assert.equal(await weightRow.locator('.goal-progress-line > strong').textContent(),'6%');
 assert.match(await weightRow.getByRole('progressbar').getAttribute('aria-label'),/^Body weight progress since the start, \d+% expected today$/);
 assert.equal(await weightRow.getByText('5 kg to go',{exact:true}).isVisible(),true);
 assert.equal(await weightRow.getByText('94%').count(),0);
 assert.equal(await weightRow.evaluate(el=>{
  const mark=el.querySelector('.goal-progress-expected').getBoundingClientRect(),bar=el.querySelector('progress').getBoundingClientRect();
  return Math.round((mark.left+mark.width/2-bar.left)/bar.width*100)+'% expected today';
 }),(await weightRow.getByText(/expected today/).textContent()).match(/\d+% expected today/)[0],'the mark stands where the text says');
 assert.equal(imports,0);
 const origin=await page.evaluate(()=>performance.timeOrigin);
 for(const width of [320,375,390,430,1280]){
  await page.setViewportSize({width,height:900});
  for(const theme of ['dark','light']){
   await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no overflow '+width);
   const toolbar = await page.getByRole('button', { name: 'New goal', exact: true }).evaluate(button => {
     const group = button.closest('.page-toolbar-controls').getBoundingClientRect();
     const bar = button.closest('.page-toolbar').getBoundingClientRect();
     const action = button.getBoundingClientRect();
     return [Math.round(bar.height), Math.round(action.height), Math.round(bar.right - group.right)];
   });
   assert.deepEqual(toolbar, [59, 44, 0], 'Goals actions align with the shared toolbar at '+width+'px');

   await page.screenshot({path:`${screenshots}/overview-${width}-${theme}.png`,fullPage:true});
  }
 }
 await page.setViewportSize({width:390,height:844});
 await page.locator('.mobile-app-header').waitFor({state:'visible'});
 await page.locator('.mobile-app-header').getByRole('button',{name:'Account menu',exact:true}).click();
 const account=page.getByRole('dialog',{name:'More',exact:true});
 for(const label of ['Settings','Files','Pages','Admin'])assert.equal(await account.getByRole('link',{name:label,exact:true}).isVisible(),true);
 for(const label of ['Account','Integrations'])assert.equal(await account.getByRole('link',{name:label,exact:true}).count(),0);
 assert.equal(await account.getByRole('button',{name:'Sign out',exact:true}).isVisible(),true);
 await account.getByRole('button',{name:'Close',exact:true}).click();
 await page.locator('.goal-row').filter({has:page.getByRole('heading',{name:'Bench press',exact:true})}).click();
 await page.getByRole('heading',{name:'Underlying sessions',exact:true}).waitFor();
 const goalImage=page.getByRole('img',{name:'Bench press history and required progression',exact:true});
 await goalImage.waitFor({state:'visible'});
 const inspector=page.locator('.goal-chart .chart-inspection');
 await inspector.focus();
 await inspector.press('Home');
 await inspector.locator('.chart-inspection-tooltip').waitFor({state:'visible'});
 assert.ok((await inspector.locator('.chart-inspection-tooltip').textContent()).trim().length>0);
 await inspector.press('Escape');
 await inspector.locator('.chart-inspection-tooltip').waitFor({state:'hidden'});
 assert.equal(await page.getByRole('link',{name:/Dec 1, 2026.*50 kg/}).getAttribute('href'),'/training?session=workout%3Atest#sessions');
 await page.screenshot({path:`${screenshots}/detail-mobile.png`,fullPage:true});
 await page.getByRole('button',{name:'Edit goal',exact:true}).click();
 const editor=page.getByRole('dialog',{name:'Edit goal',exact:true});
 await editor.getByLabel('Weight (kg)',{exact:true}).fill('62,5');
 await editor.getByLabel('Starting point',{exact:true}).selectOption('own');
 await editor.getByLabel('Lifted (kg)',{exact:true}).fill('45');
 await editor.getByLabel('For repetitions',{exact:true}).fill('10');
 await editor.getByLabel('On',{exact:true}).fill('2026-11-20');
 await editor.getByRole('button',{name:'Save goal',exact:true}).click();
 await editor.waitFor({state:'hidden'});
 assert.equal(requests.at(-1).target,62.5);
 assert.deepEqual(requests.at(-1).baseline,{value:60,day:'2026-11-20',label:'45 kg × 10'});
 await page.getByText('Earlier versions',{exact:true}).click();
 await page.getByText('Until Dec 2, 2026: 60 kg × 8 by Jan 15, 2027',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Edit goal',exact:true}).click();
 assert.equal(await editor.getByLabel('Starting point',{exact:true}).inputValue(),'keep');
 await editor.getByLabel('Starting point',{exact:true}).selectOption('records');
 await editor.getByRole('button',{name:'Save goal',exact:true}).click();
 await editor.waitFor({state:'hidden'});
 assert.equal(requests.at(-1).baseline,null);
 const lead=page.locator('.goal-detail-lead');
 await lead.getByText('No starting point recorded, so progress cannot be measured yet.',{exact:true}).waitFor();
 assert.equal(await lead.getByRole('progressbar').count(),0,'no 0% without a starting point');
 assert.match(await lead.locator('.goal-schedule').textContent(),/kg estimated strength to go/);
 await page.getByRole('link',{name:'All goals',exact:true}).click();
 await page.getByRole('button',{name:'New goal',exact:true}).click();
 const create=page.getByRole('dialog',{name:'New goal',exact:true});
 await create.getByLabel('Name',{exact:true}).fill('Next weight');
 await create.getByLabel('Target weight (kg)',{exact:true}).fill('83,5');
 await create.getByLabel('Milestone',{exact:true}).selectOption(mile.id);
 assert.equal(await create.getByLabel('Starting point',{exact:true}).inputValue(),'records');
 await create.getByRole('button',{name:'Save goal',exact:true}).click();
 await create.waitFor({state:'hidden'});assert.equal(requests.at(-1).target,83.5);assert.equal('baseline' in requests.at(-1),false);
 await page.getByRole('region',{name:'Winter milestone',exact:true}).getByRole('button',{name:'Edit milestone',exact:true}).click();
 const editMile=page.getByRole('dialog',{name:'Edit milestone',exact:true});
 await editMile.getByLabel('Target date',{exact:true}).fill('2027-03-01');
 await editMile.getByRole('button',{name:'Save milestone',exact:true}).click();await editMile.waitFor({state:'hidden'});assert.equal(mile.deadline,'2027-03-01');
 await page.locator('.goal-row').filter({has:page.getByRole('heading',{name:'Next weight',exact:true})}).click();
 await page.getByRole('button',{name:'Delete',exact:true}).click();await page.waitForURL('**/goals');assert.equal(goals.length,2);
 // Review the Home summary with four real-shaped rows, including a long exercise name.
 goals=[...goals,{...goals[0],id:'66666666-6666-4666-8666-666666666666',name:'Neutral-Grip Pull-Ups',type:'sets_reps',exercise:series,target:0,sets:3,reps:12},
  {...goals[1],id:'77777777-7777-4777-8777-777777777777',name:'Romanian Deadlift'}].map(goal=>({...goal,milestone:mile.id}));
 goals.push({...goals[0],id:'88888888-8888-4888-8888-888888888888',name:'Achieved goal',achievedAt:'2026-12-01'});
 await tabs.getByRole('link',{name:'Home',exact:true}).click();
 await page.getByRole('region',{name:'Goals overview',exact:true}).getByText('Winter milestone',{exact:true}).waitFor();
 await page.locator('.home-nutrition .daily-intake-left').getByText('750',{exact:true}).waitFor();
 assert.match(await page.locator('.home-weight .home-number').textContent(),/77/);
 assert.equal(await page.locator('.home-weight').getByText('7-day average',{exact:true}).isVisible(),true);
 assert.equal(await page.locator('.home-weight').getByText('5.0 kg to 82 kg',{exact:true}).isVisible(),true);
 assert.equal(await page.locator('.home-weight').getByText('Winter milestone',{exact:true}).count(),0);
 const weightInspector=page.locator('.home-weight .chart-inspection');
 await weightInspector.focus();
 await weightInspector.press('End');
 const weightTooltip=weightInspector.locator('.chart-inspection-tooltip');
 await weightTooltip.waitFor({state:'visible'});
 assert.match(await weightTooltip.textContent(),/Dec 1|1 Dec/);
 assert.match(await weightTooltip.textContent(),/78(?:[.,]0+)? kg/);
 await weightInspector.press('Escape');
 await weightTooltip.waitFor({state:'hidden'});
 const summary=page.getByRole('region',{name:'Goals overview',exact:true});
 const dismiss=page.getByRole('button',{name:'Dismiss notification'});
 if(await dismiss.isVisible())await dismiss.click();
 await page.waitForFunction(()=>document.querySelectorAll('.home-goal-link').length===4);
 assert.match(await summary.locator('.home-goal-link').first().textContent(),/Neutral-Grip Pull-Ups/);
 assert.match(await summary.locator('.home-goal-link').last().textContent(),/Body weight/);
 assert.match(await summary.locator('.home-goal-value').last().textContent(),/kg/);
 assert.equal(await summary.getByRole('link',{name:'Winter milestone',exact:true}).getAttribute('href'),'/goals');
 assert.equal(await summary.locator('.widget-title').evaluate(el=>getComputedStyle(el).textDecorationLine),'none');
 assert.equal(await summary.locator('.home-goal-link').first().evaluate(el=>getComputedStyle(el).textDecorationLine),'none');
 // A taller neighboring widget must not pull each goal's target away from its metric.
 const goalGaps=await summary.evaluate(el=>{
  const previous=el.style.minHeight;
  el.style.minHeight='480px';
  try { return [...el.querySelectorAll('.home-goal-link')].map(link=>(link.querySelector('.home-goal-progress')??link.querySelector('.home-goal-value')).getBoundingClientRect().top-link.querySelector('.home-goal-name').getBoundingClientRect().bottom); }
  finally { el.style.minHeight=previous; }
 });
 assert.ok(goalGaps.every(gap=>gap>=-24&&gap<=24),'Goals remain compact even in a stretched card: '+goalGaps.join(', '));
 for(const width of [320,375,390,430,1280]){
  await page.setViewportSize({width,height:1200});
  for(const theme of ['dark','light']){
   await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Home has no overflow at '+width);
   assert.equal(await summary.evaluate(el=>getComputedStyle(el).marginTop),'0px');
   const spacing=await page.evaluate(()=>{
    const cards=[...document.querySelectorAll('.home-card-content > :is(.home-training,.home-goals,.home-weekly)')].map(el=>el.getBoundingClientRect());
    return {inner:getComputedStyle(document.querySelector('.home-cards')).gap,
     gaps:cards.slice(1).map((card,index)=>Math.round((card.top-cards[index].bottom)*100)/100)};
   });
   assert.equal(spacing.inner,'12px','primary cards use the shared Home gap');
   assert.deepEqual(spacing.gaps,[12,12],'Training, goals and trends keep their own card spacing');
   if(width===390&&theme==='dark'){
    await page.evaluate(()=>scrollTo(0,0));
    await page.waitForTimeout(100);
    await page.screenshot({path:screenshots+'/home-refined.png',fullPage:true});
    await page.screenshot({path:screenshots+'/home-viewport.png'});
   }
   if(width===1280&&theme==='dark')await page.screenshot({path:screenshots+'/home-desktop.png',fullPage:true});
   await summary.screenshot({path:`${screenshots}/home-goals-${width}-${theme}.png`});
  }
 }
 // Failed background refresh keeps the average visible and exposes a compact retry.
 weightFailure=true;
 await page.setViewportSize({width:320,height:844});
 await page.evaluate(()=>window.dispatchEvent(new Event('dacho:clear-records')));
 const weightStatus=page.locator('.home-weight .widget-refresh-notice');
 await weightStatus.getByText('Could not refresh weight. Showing saved data.',{exact:true}).waitFor();
 assert.match(await page.locator('.home-weight .home-number').textContent(),/77/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.equal(await page.getByRole('button',{name:'Retry summaries',exact:true}).count(),0);
 weightFailure=false;
 await weightStatus.getByRole('button',{name:'Retry Weight',exact:true}).click();
 await weightStatus.waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>performance.timeOrigin),origin);
 await page.setViewportSize({width:390,height:844});
 await page.evaluate(()=>window.dispatchEvent(new Event('dacho:clear-records')));
 await tabs.getByRole('link',{name:'Goals',exact:true}).click();
 const achieved=page.locator('.goals-achieved');
 await achieved.locator('summary').waitFor();
 assert.equal(await achieved.getByRole('heading',{name:'Achieved goal',exact:true}).isVisible(),false);
 assert.equal(await page.getByText('Active',{exact:true}).count(),0);
 await achieved.locator('summary').click();
 assert.equal(await achieved.getByRole('heading',{name:'Achieved goal',exact:true}).isVisible(),true);
 await page.goto(base+'/home');
 const customize=page.getByRole('button',{name:'Customize Home',exact:true});
 const gallery=page.getByRole('dialog',{name:'Add cards',exact:true});
 const done=page.getByRole('button',{name:'Done',exact:true});
 const cards=page.locator('.home-card-content > .home-card:visible');
 await customize.click();
 await page.getByRole('button',{name:'Remove Movement',exact:true}).click();
 await page.evaluate(()=>scrollTo(0,0));
 const weightHandle=await page.getByRole('button',{name:'Move Weight',exact:true}).boundingBox();
 const nutritionHandle=await page.getByRole('button',{name:'Move Nutrition',exact:true}).boundingBox();
 await page.mouse.move(weightHandle.x+22,weightHandle.y+22);
 await page.mouse.down();
 await page.mouse.move(nutritionHandle.x+22,nutritionHandle.y+29,{steps:8});
 await page.locator('[data-home-card="nutrition"].home-drop-target').waitFor();
 await page.mouse.up();
 assert.equal(await cards.first().locator('h3').textContent(),'Weight');
 const resizeWeight=page.getByRole('button',{name:'Weight · Make full width',exact:true});
 await resizeWeight.scrollIntoViewIfNeeded();
 const resize=await resizeWeight.boundingBox();
 await page.mouse.move(resize.x+22,resize.y+22);
 await page.mouse.down();
 await page.mouse.move(resize.x+64,resize.y+22,{steps:6});
 await page.mouse.up();
 assert.equal(await cards.first().getAttribute('data-width'),'full');
 await page.getByRole('button',{name:'Nutrition · Make half width',exact:true}).press('Space');
 await page.getByRole('button',{name:'Weekly history · Make half width',exact:true}).click();
 await done.click();
 await page.waitForFunction(()=>!document.querySelector('.home-is-editing'));
 // Wait for the serialized server write, not just the synchronous local cache.
 for(let retry=0;retry<100;retry++){
   const current=[...workspaceDevices.values()][0];
   if(current?.layout.find(card=>card.id==='weeks')?.width==='half' && current?.layout.find(card=>card.id==='nutrition')?.width==='half')break;
   await new Promise(resolve=>setTimeout(resolve,25));
 }
 assert.ok(deviceWrites>=2);
 assert.equal([...workspaceDevices.values()][0].layout.find(card=>card.id==='weeks').width,'half');
 await page.reload();
 await cards.first().waitFor();
 const layout=await cards.evaluateAll(items=>items.map(card=>[card.closest('[data-home-card]').dataset.homeCard,card.dataset.width]));
 assert.deepEqual(layout,[
  ['weight','full'],['nutrition','half'],['training','full'],
  ['goals','full'],['weeks','half'],
  ['journal-prompts','half'],
 ]);
 for(const width of [320,390,1280]){
  await page.setViewportSize({width,height:844});
  const [full,half]=await Promise.all([cards.nth(0).boundingBox(),cards.nth(1).boundingBox()]);
  assert.ok(Math.abs(full.width-2*half.width-12)<1,'card widths match the two-column grid');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'custom Home fits at '+width);
  if(width===390)await page.screenshot({path:screenshots+'/home-custom-layout.png',fullPage:true});
 }
 await page.setViewportSize({width:320,height:844});
 await customize.click();
 assert.equal(await page.locator('.home-activity').isVisible(),false);
 await page.screenshot({path:screenshots+'/home-layout-editor.png'});
 await page.getByRole('button',{name:'Add card',exact:true}).click();
 await gallery.getByRole('button',{name:'Movement',exact:true}).click();
 await gallery.getByRole('button',{name:'Close',exact:true}).click();
 for(const button of await page.getByRole('button',{name:/Make half width$/}).all().then(items=>items.reverse()))await button.click();
 await done.click();
 assert.deepEqual(await cards.evaluateAll(items=>items.filter(card=>card.scrollWidth>card.clientWidth+1).map(card=>card.className)),[]);
 assert.equal(await page.locator('.weekly-trend dt').first().isVisible(),true,'weekly metrics keep their labels on narrow cards');
 for(const theme of ['dark','light']){
  await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
  const unbroken=await page.locator('.home-goals').evaluate(card=>{
   const oneLine=element=>{
    const nodes=[...element.childNodes].filter(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim());
    return nodes.length>0&&nodes.every(node=>{const range=document.createRange();range.selectNodeContents(node);return range.getClientRects().length===1;});
   };
   const percentages=[...card.querySelectorAll('.home-goal-progress > span')];
   return percentages.length>0&&percentages.every(oneLine);
  });
  assert.equal(unbroken,true,'Goal percentages stay on one line in narrow '+theme+' cards');
 }
 await page.screenshot({path:screenshots+'/home-all-half.png',fullPage:true});
 await customize.click();
 await page.getByRole('button',{name:'Add card',exact:true}).click();
 await gallery.getByRole('button',{name:'Restore default layout',exact:true}).click();
 await gallery.getByRole('button',{name:'Close',exact:true}).click();
 await done.click();
 assert.equal(await cards.first().getAttribute('data-width'),'full');
 assert.equal(await (await cards.first().locator('h3').textContent()).trim(),'Nutrition');
 assert.equal(await page.locator('.home-activity').getAttribute('data-width'),'half');
 for(const width of [320,390,1448]){
  await page.setViewportSize({width,height:920});
  const matchingEdges=await page.evaluate(()=>{
   const weight=document.querySelector('.home-weight').getBoundingClientRect();
   const movement=document.querySelector('.home-activity').getBoundingClientRect();
   return Math.abs(weight.top-movement.top)<1&&Math.abs(weight.bottom-movement.bottom)<1;
  });
  assert.equal(matchingEdges,true,'half-width cards align at '+width+'px');
  if(width===390)await page.screenshot({path:screenshots+'/home-mobile-aligned.png',fullPage:true});
 }
 await page.locator('.home-nutrition .daily-intake-macros').waitFor();
 const wideMacros=await page.evaluate(()=>{
  const rect=selector=>document.querySelector(selector).getBoundingClientRect();
  const nutrition=rect('.home-nutrition .widget-intake'), totals=rect('.home-nutrition .daily-intake-total'), macros=rect('.home-nutrition .daily-intake-macros');
  const columns=[...document.querySelectorAll('.home-nutrition .daily-intake-macros > div')].map(el=>el.getBoundingClientRect());
  return macros.top>=totals.bottom&&macros.width>=nutrition.width*.95&&columns.length===3&&
    columns.every(c=>Math.abs(c.width-columns[0].width)<1&&Math.abs(c.top-columns[0].top)<1)&&
    Math.abs(columns[0].left-macros.left)<1&&Math.abs(columns[2].right-macros.right)<1;
 });
 assert.equal(wideMacros,true,'full-width Home macros use three aligned, equal-width columns below the calorie summary');
 await page.screenshot({path:screenshots+'/home-desktop-aligned.png',fullPage:true});
 assert.equal(workspaceDevices.size,1,'viewport changes do not create new device profiles');
 const [mobile]=workspaceDevices.values();
 assert.equal(mobile.kind,'mobile');
 assert.deepEqual(errors,[]);
 assert.deepEqual(unexpected,[],'all Goals API requests have an explicit contract fixture');
 console.log('Goals overview/details, five tabs, separate global/page menus, forms, localized decimals, milestone edits, deletion, Home summary and responsive themes passed. Screenshots: '+screenshots);
}finally{await browser.close();}
