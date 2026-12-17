// @dacho-widget-ui
const {theme,space,text,base,header,state,time,number,run} = WidgetUI;
const repRange = ([a,b]) => a==null?"":a===b||b==null?String(a):a+"–"+b;
function render(data,family,url,generatedAt) {
  const plan=data.plan;
  const candidates=plan?.source==="boostcamp"&&plan.nextDay!=null?(plan.days||[]).filter(d=>d.providerDay===plan.nextDay):[];
  if(candidates.length!==1)return state("Training","Next workout unconfirmed",url);
  const p=candidates[0],w=base(url);
  header(w,"Training",time(generatedAt));w.addSpacer(space.sm);
  text(w,p.name,family==="medium"?23:20,theme.fg,"semibold");w.addSpacer(space.xs);
  text(w,number(p.slots.length)+" exercises"+(p.sets==null?"":" · "+number(p.sets)+" sets"),10,theme.muted);w.addSpacer();
  const rows=p.slots.slice(0,family==="medium"?3:1);
  for(const e of rows){
    const row=w.addStack();row.centerAlignContent();
    text(row,e.alias||e.name,11,theme.fg);row.addSpacer(space.xs);
    const reps=repRange(e.reps);
    text(row,e.sets==null?"—":number(e.sets)+(reps?" × "+reps+(e.perSide?"/side":""):" sets"),10,theme.muted);
    if(e!==rows[rows.length-1])w.addSpacer(space.xs);
  }
  if(p.slots.length>rows.length&&family==="small"){
    w.addSpacer(space.xs);text(w,"+"+number(p.slots.length-rows.length)+" more",10,theme.muted);
  }
  return w;
}
await run({id:"next-workout",title:"Training",route:"/training",render});
