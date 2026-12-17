// @dacho-widget-ui
const {theme,space,text,base,header,state,time,run} = WidgetUI;
const repRange = ([a,b]) => a==null?"":a===b||b==null?String(a):a+"–"+b;
function render(data,family,url) {
  if (!data.workout) return state("Training",data.status==="empty"?"No imported program":"Next workout unconfirmed",url);
  const w=base(url,60), p=data.workout;
  header(w,"Training",time(data.generatedAt));
  w.addSpacer(space.sm);
  text(w,p.name,family==="medium"?23:20,theme.fg,"semibold");
  w.addSpacer(space.xs);
  text(w,p.exerciseCount+" exercises"+(p.sets==null?"":" · "+p.sets+" sets"),10,theme.muted);
  w.addSpacer();
  const rows=p.exercises.slice(0,family==="medium"?3:1);
  for (const e of rows) {
    const row=w.addStack();row.centerAlignContent();
    text(row,e.name,11,theme.fg);
    row.addSpacer(space.xs);
    const reps=repRange(e.reps);
    text(row,e.sets==null?"—":e.sets+(reps?" × "+reps+(e.perSide?"/side":""):" sets"),10,theme.muted);
    if (e!==rows[rows.length-1]) w.addSpacer(space.xs);
  }
  if (p.exerciseCount>rows.length && family==="small") {
    w.addSpacer(space.xs);
    text(w,"+"+(p.exerciseCount-rows.length)+" more",10,theme.muted);
  }
  return w;
}
await run({id:"next-workout",title:"Training",route:"/training",refreshMinutes:60,render});
