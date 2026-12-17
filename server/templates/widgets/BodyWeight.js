// @dacho-widget-ui
const {theme,space,text,base,header,hero,state,width,time,sparkline,run} = WidgetUI;
const kg = v=>v==null?"—":v.toFixed(1);
function render(data,family,url,generatedAt) {
  const d=data.weight, latest=d?.daily?.at(-1);
  if(!latest)return state("Weight","No recent weight readings",url);
  const medium=family==="medium",w=base(url),stats=d.summary||{};
  header(w,"Weight",time(generatedAt));w.addSpacer(space.xs);
  hero(w,kg(latest.kg),"kg",true);
  text(w,latest.day.slice(5)+(stats.average==null?"":" · 7d avg "+kg(stats.average)+" kg"),10,theme.muted);
  w.addSpacer(space.sm);
  sparkline(w,(d.trend||[]).slice(-14).map(p=>({x:Date.parse(p.day),y:p.kg})),width(family),medium?30:24);
  w.addSpacer();
  const row=w.addStack();
  text(row,stats.weekly==null?"Trend unavailable":(stats.weekly>=0?"+":"")+kg(stats.weekly)+" kg/wk",10,theme.muted);
  if(medium&&d.target!=null){
    row.addSpacer();text(row,"Target "+kg(d.target)+" kg",10,theme.muted);
  }else if(d.target!=null){
    w.addSpacer(space.xs);text(w,"Target "+kg(d.target)+" kg",10,theme.muted);
  }
  return w;
}
await run({id:"body-weight",title:"Weight",route:"/weight",render});
