// @dacho-widget-ui
const {theme,space,text,base,header,hero,progress,width,time,state,run} = WidgetUI;
function render(data,family,url) {
  if (!data.studio) return state("Gym","Select a gym in dacho.me",url);
  const medium=family==="medium", w=base(url,15);
  header(w,"Gym",time(data.generatedAt));
  w.addSpacer(space.sm);
  if (data.status==="valid" && data.people!==null) {
    hero(w,String(data.people),"/ "+data.capacity+" people",medium);
    text(w,"Estimated headcount",10,theme.muted);
    w.addSpacer(space.xs);
    progress(w,data.people,data.capacity,width(family),5);
  } else if (data.status==="valid" && data.reportedPercentage!==null) {
    hero(w,Math.round(data.reportedPercentage)+"%","reported occupancy",medium);
    w.addSpacer(space.xs);
    progress(w,data.reportedPercentage,100,width(family),5);
  } else {
    text(w,data.status==="stale"?"Reading stale":"No live reading",16,theme.fg,"semibold");
  }
  w.addSpacer();
  const forecast=(data.forecasts||[]).filter(f=>f.percentage!==null);
  if (medium && forecast.length) {
    const row=w.addStack();
    for (const f of forecast) {
      if (f!==forecast[0]) row.addSpacer();
      const col=row.addStack();col.layoutVertically();col.spacing=space.xs;
      text(col,time(f.start),10,theme.muted);
      text(col,Math.round(f.percentage)+"%",13,theme.fg,"semibold");
      progress(col,f.percentage,100,Math.floor((width(family)-24)/3));
    }
  } else if (data.recommendation?.kind==="wait"||data.recommendation?.kind==="forecast") {
    text(w,"Quieter at "+time(data.recommendation.start),10,theme.muted);
  } else if (data.sampledAt) {
    text(w,"Reading "+time(data.sampledAt),10,theme.muted);
  }
  return w;
}
await run({id:"gym-occupancy",title:"Gym",route:"/training",refreshMinutes:15,render});
