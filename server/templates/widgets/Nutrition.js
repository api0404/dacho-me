// @dacho-widget-ui
const {theme,space,text,base,progress,refresh,header,hero,metric,state,width,time,run} = WidgetUI;
const fmt = value => value == null ? "—" : Math.round(value).toLocaleString("en-US");
function render(data,family,url,generatedAt) {
  const d=data.nutrition?.day;
  if(!d||!d.totals||!d.targetValues||!d.remaining)return state("Nutrition","Data unavailable",url);
  const w=base(url), medium=family==="medium";
  const values=Object.fromEntries(["kcal","protein","carbs","fat"].map(key=>[key,{consumed:d.status==="untracked"?0:d.totals[key],target:d.targetValues[key],remaining:d.remaining[key]}]));
  const energy=values.kcal;
  const contentWidth=width(family), macroWidth=Math.floor((contentWidth-space.md*2)/3);
  const stamp=d.status==="untracked"?"No entries · "+time(generatedAt):time(generatedAt);
  header(w,"Nutrition",medium?stamp:undefined);
  w.addSpacer(space.xs);
  hero(w,fmt(energy.remaining==null?null:Math.abs(energy.remaining)),energy.remaining!=null&&energy.remaining<0?"kcal over target":"kcal remaining",medium);
  w.addSpacer(space.xs);
  const summary=w.addStack();
  text(summary,fmt(energy.consumed)+" / "+fmt(energy.target)+" kcal",10,theme.muted);
  if(medium&&energy.consumed!=null&&energy.target>0){
    summary.addSpacer();text(summary,Math.round(energy.consumed/energy.target*100)+"%",10,theme.muted);
  }
  w.addSpacer(space.xs);
  progress(w,energy.consumed,energy.target,contentWidth,5);
  w.addSpacer();
  if(medium){
    const row=w.addStack();
    for(const [i,key] of ["protein","carbs","fat"].entries()){
      if(i)row.addSpacer();
      metric(row,key[0].toUpperCase()+key.slice(1),values[key].consumed,values[key].target,"g",macroWidth,fmt);
    }
  }else{
    text(w,"P "+fmt(values.protein.consumed)+" / "+fmt(values.protein.target)+" g",10,theme.muted);
    w.addSpacer(space.xs);refresh(w,stamp);
  }
  return w;
}
await run({id:"nutrition",title:"Nutrition",route:"/nutrition",render});
