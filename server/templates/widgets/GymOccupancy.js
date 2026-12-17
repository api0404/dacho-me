// @dacho-widget-ui
const {theme,space,text,base,header,hero,progress,width,time,state,run} = WidgetUI;
function render(data,family,url,generatedAt) {
  const g=data.gym;
  if(!g?.studio)return state("Gym","Select a gym in dacho.me",url);
  const medium=family==="medium",w=base(url);
  header(w,"Gym",time(generatedAt));w.addSpacer(space.sm);
  if(g.state==="valid"&&g.people!=null){
    hero(w,String(Math.round(g.people)),"/ "+g.capacity+" people",medium);
    text(w,"Estimated headcount",10,theme.muted);w.addSpacer(space.xs);
    progress(w,g.people,g.capacity,width(family),5);
  }else if(g.state==="valid"&&g.latest?.percentage!=null){
    hero(w,Math.round(g.latest.percentage)+"%","reported occupancy",medium);
    w.addSpacer(space.xs);progress(w,g.latest.percentage,100,width(family),5);
  }else text(w,g.state==="stale"?"Reading stale":"No live reading",16,theme.fg,"semibold");
  w.addSpacer();
  const forecast=(g.forecasts||[]).filter(f=>f.start>Date.parse(generatedAt)&&(f.baseline??f.provider)!=null).slice(0,3);
  if(medium&&forecast.length){
    const row=w.addStack();
    for(const f of forecast){
      if(f!==forecast[0])row.addSpacer();
      const col=row.addStack();col.layoutVertically();col.spacing=space.xs;
      text(col,time(f.start),10,theme.muted);
      text(col,Math.round(f.baseline??f.provider)+"%",13,theme.fg,"semibold");
      progress(col,f.baseline??f.provider,100,Math.floor((width(family)-24)/3));
    }
  }else if(["wait","forecast"].includes(g.recommendation?.kind)){
    text(w,"Quieter at "+time(g.recommendation.start),10,theme.muted);
  }else if(g.state==="valid"&&g.latest?.sampledAt)text(w,"Reading "+time(g.latest.sampledAt),10,theme.muted);
  return w;
}
await run({id:"gym-occupancy",title:"Gym",route:"/training",render});
