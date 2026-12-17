// @dacho-widget-ui
const {theme,space,text,base,header,hero,state,width,time,sparkline,run} = WidgetUI;
const kg = v=>v==null?"—":v.toFixed(1);
function render(data,family,url) {
  if (!data.latest) return state("Weight","No recent weight readings",url);
  const medium=family==="medium",w=base(url,60);
  header(w,"Weight",time(data.generatedAt));
  w.addSpacer(space.xs);
  hero(w,kg(data.latest.kg),"kg",true);
  text(w,data.latest.day.slice(5)+(data.average==null?"":" · 7d avg "+kg(data.average)+" kg"),10,theme.muted);
  w.addSpacer(space.sm);
  sparkline(w,data.trend.map(p=>({x:Date.parse(p.day),y:p.kg})),width(family),medium?30:24);
  w.addSpacer();
  const row=w.addStack();
  text(row,data.weeklyRate==null?"Trend unavailable":(data.weeklyRate>=0?"+":"")+kg(data.weeklyRate)+" kg/wk",10,theme.muted);
  if (medium&&data.target!=null) {
    row.addSpacer();
    text(row,"Target "+kg(data.target)+" kg",10,theme.muted);
  } else if (data.target!=null) {
    w.addSpacer(space.xs);
    text(w,"Target "+kg(data.target)+" kg",10,theme.muted);
  }
  return w;
}
await run({id:"body-weight",title:"Weight",route:"/weight",refreshMinutes:60,render});
