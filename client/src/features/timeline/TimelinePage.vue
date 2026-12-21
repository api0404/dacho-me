<script setup lang="ts">
import {computed,ref,watch,onMounted,onUnmounted} from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageToolbar from "../../shared/PageToolbar.vue";
import DatePicker from "../../shared/DatePicker.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import {apiJson} from "../../shared/api";
import {calendarDay,accountTimezone} from "../../shared/calendar";
import {locationUrl,navigate} from "../../shared/navigation";
import {useRecordRefresh} from "../../shared/useRecordRefresh";
import {appUser} from "../../shared/mobile/access";
import {labels,shift,weekStart,tracks,duration,type Source,type TimelineEvent,type Report,type Day} from "./model";
import "./timeline.css";
const root="/more?view=timeline";
const desktop=ref(false);const viewport=window.matchMedia("(min-width: 1000px)");const updateViewport=()=>{desktop.value=viewport.matches;};onMounted(()=>{updateViewport();viewport.addEventListener("change",updateViewport);});onUnmounted(()=>viewport.removeEventListener("change",updateViewport));
const day=computed(()=>{const v=locationUrl.value.searchParams.get("day");return v&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))?v:calendarDay();});
const mode=computed(()=>locationUrl.value.searchParams.get("mode")==="week"?"week":"day");
const from=computed(()=>mode.value==="week"?weekStart(day.value):day.value);
const to=computed(()=>mode.value==="week"?shift(from.value,6):from.value);
const report=ref<Report>(),loading=ref(false),error=ref(""),selected=ref<TimelineEvent>(),hidden=ref<Source[]>([]);
const timedLimit=ref(80),untimedLimit=ref(80),showEmpty=ref(false),overviewOpen=ref(false);
function toggleEmpty(){showEmpty.value=!showEmpty.value;if(showEmpty.value)overviewOpen.value=true;}
let generation=0;
function go(date:string,view=mode.value){if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date)))return;navigate(root+"&day="+date+(view==="week"?"&mode=week":""));}
async function load(){
  const token=++generation,owner=appUser.value?.id;
  if(!owner){report.value=undefined;loading.value=false;return;}
  loading.value=true;error.value="";
  const revision=refresh.freshness.capture();
  try{
    const result=await apiJson<Report>("/timeline?from="+from.value+"&to="+to.value+(mode.value==="week"?"&mode=summary":""),{cache:"no-store"});
    if(token===generation&&owner===appUser.value?.id){report.value=result;refresh.freshness.markFresh(revision);}
  }catch(e){if(token===generation){report.value=undefined;error.value=e instanceof Error?e.message:"Could not load timeline.";}}
  finally{if(token===generation)loading.value=false;}
}
const refresh=useRecordRefresh({domains:["nutrition","training","activity","journal","places","digital-activity"],isActive:()=>locationUrl.value.searchParams.get("view")==="timeline",load,maxAge:30_000});
watch([from,to,accountTimezone,()=>appUser.value?.id],()=>{selected.value=undefined;report.value=undefined;timedLimit.value=80;untimedLimit.value=80;void load();},{immediate:true});
const current=computed(()=>report.value?.days[0]);
const sources=computed(()=>report.value?.availableSources.filter(s=>!hidden.value.includes(s))??[]);
const events=computed(()=>current.value?.events.filter(e=>sources.value.includes(e.source))??[]);
const timed=computed(()=>events.value.filter(e=>e.time.kind!=="date"));
const significant=computed(()=>timed.value.filter(e=>e.source!=="places"||e.evidence!=="unknown"));
const laneSources=computed(()=>sources.value.filter(s=>showEmpty.value||significant.value.some(e=>e.source===s)));
const emptyLaneCount=computed(()=>sources.value.filter(s=>!significant.value.some(e=>e.source===s)).length);
const placeStops=computed(()=>timed.value.filter(e=>e.source==="places"&&e.evidence!=="unknown"));
const icons:Record<Source,string>={places:"places",digital:"digitalActivity",activity:"activity",nutrition:"nutrition",journal:"journal"};
const untimed=computed(()=>events.value.filter(e=>e.time.kind==="date"));
function toggle(s:Source){selected.value=undefined;timedLimit.value=80;untimedLimit.value=80;hidden.value=hidden.value.includes(s)?hidden.value.filter(v=>v!==s):[...hidden.value,s];}
const time=(at:string|number)=>new Intl.DateTimeFormat(undefined,{timeZone:report.value?.timezone??accountTimezone.value,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(at));
function eventLabel(e:TimelineEvent){const t=e.time;return t.kind==="date"?"Time unknown":t.kind==="instant"?time(t.at)+(t.basis==="created"?" · Logged":t.boundary?" · "+t.boundary:""):time(t.start)+"–"+time(t.end);}
function elapsed(e:TimelineEvent){return e.time.kind==='interval'?duration((Date.parse(e.time.end)-Date.parse(e.time.start))/1000):'';}
function description(e:TimelineEvent){if(e.source==='digital')return duration(e.metrics.estimatedSeconds)+' active · '+(e.detail??'Computer activity window');return [elapsed(e),e.time.kind==="instant"&&e.time.basis==="created"?(e.source==="journal"?"Written at this time":"Logging time, not confirmed meal time"):"",e.evidence==='reported'||e.evidence==='observed'?'':e.evidence,e.detail].filter(Boolean).join(' · ');}
function dateLabel(d:string){return new Intl.DateTimeFormat(undefined,{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"}).format(new Date(d+"T12:00:00Z"));}
function value(d:Day,s:Source,key:string){return d.summaries[s]?.[key]??null;}
function number(v:number|null,suffix=""){return v==null?"—":Math.round(v).toLocaleString()+suffix;}
function metricLabel(key:string){return ({durationSeconds:"Recorded duration (s)",activeSeconds:"Observed activity (s)",estimatedSeconds:"Estimated activity (s)",windowSeconds:"Window duration (s)",gapSeconds:"Uncounted gaps (s)",reconstructedSeconds:"Reconstructed time (s)",kcal:"Energy (kcal)",protein:"Protein (g)",carbs:"Carbohydrates (g)",fat:"Fat (g)"} as Record<string,string>)[key]??key;}
const summaryFields=[{source:"digital" as const,label:"Estimated computer activity",key:"estimatedSeconds",format:duration},{source:"nutrition" as const,label:"Energy intake",key:"kcal",format:(n:number|null)=>number(n," kcal")},{source:"activity" as const,label:"Timed activity",key:"elapsedSeconds",format:duration},{source:"places" as const,label:"Time in known zones",key:"trackedSeconds",format:duration}];
const dailySummaryFields=computed(()=>summaryFields.filter(f=>sources.value.includes(f.source)&&(showEmpty.value||current.value!=null&&value(current.value,f.source,f.key)!=null)));
const weeklySummaryFields=computed(()=>summaryFields.filter(f=>sources.value.includes(f.source)&&(showEmpty.value||report.value?.days.some(d=>value(d,f.source,f.key)!=null))));
</script>
<template>
  <main class="account-page dashboard-page page-grid site-frame timeline-page">
    <PageHeader title="Timeline" />
    <div class="page-body dashboard-stack">
      <PageToolbar title="History" class="timeline-toolbar">
        <button type="button" aria-label="Previous period" @click="go(shift(day,mode==='week'?-7:-1))">‹</button>
        <DatePicker :model-value="day" label="Timeline date" toolbar @update:model-value="go" />
        <button type="button" aria-label="Next period" @click="go(shift(day,mode==='week'?7:1))">›</button>
        <button type="button" @click="go(calendarDay())">Today</button>
        <button type="button" :aria-pressed="mode==='day'" @click="go(day,'day')">Day</button>
        <button type="button" :aria-pressed="mode==='week'" @click="go(day,'week')">Week</button>
      </PageToolbar>
      <p v-if="error" role="alert">{{error}} <button type="button" @click="load">Retry</button></p>
      <p v-else-if="loading&&!report" class="muted" role="status">Loading timeline…</p>
      <template v-if="report">
        <div class="timeline-filters" aria-label="Timeline sources">
          <button v-for="s in report.availableSources" :key="s" type="button" :aria-pressed="sources.includes(s)" @click="toggle(s)" :data-source="s"><AppIcon :name="icons[s]" :size="16"/>{{labels[s]}}</button>
          <button type="button" class="timeline-empty-toggle" :aria-pressed="showEmpty" @click="toggleEmpty">{{showEmpty?"Hide empty rows":"Show empty rows"}}</button>
        </div>
        <p v-for="s in report.sources.filter(s=>s.status==='error')" :key="s.source" role="status" class="muted">{{labels[s.source]}} unavailable for this range. <button type="button" @click="load">Retry</button></p>
        <template v-if="mode==='day'&&current">
          <section v-if="dailySummaryFields.length" class="dashboard-panel dashboard-inset timeline-summary" aria-label="Daily summary">
            <div v-for="f in dailySummaryFields" :key="f.source"><small class="muted">{{f.label}}</small><strong>{{f.format(value(current,f.source,f.key))}}</strong></div>
          </section>
          <section class="dashboard-panel dashboard-inset timeline-axis" aria-label="Daily timeline">
            <div class="timeline-axis-heading"><div><small class="muted">Day overview</small><h2>{{dateLabel(current.day)}}</h2></div><small class="muted timeline-axis-zone">{{report.timezone}}</small><button type="button" class="timeline-overview-toggle" :aria-expanded="overviewOpen" aria-controls="timeline-overview-body" @click="overviewOpen=!overviewOpen">{{overviewOpen?"Hide overview":"Show overview"}}</button></div>
            <div id="timeline-overview-body" class="timeline-axis-body" :class="{ 'is-expanded': overviewOpen }">
            <p v-if="!laneSources.length" class="muted" role="status">No timed records for the selected sources.</p>
            <div v-if="laneSources.length" class="timeline-ticks" aria-hidden="true"><span v-for="fraction in [0,.25,.5,.75,1]" :key="fraction">{{fraction===1?'24:00':time(current.start+(current.end-current.start)*fraction)}}</span></div>
            <div v-for="source in laneSources" :key="source" class="timeline-lane" :data-source="source">
              <div class="timeline-lane-header"><strong><AppIcon :name="icons[source]" :size="16"/>{{labels[source]}}</strong><small class="muted" v-if="current.coverage?.[source]==='partial'">Partial data</small><small class="muted" v-else-if="source==='digital'">Activity windows</small></div>
              <div v-if="!timed.some(e=>e.source===source)" class="timeline-track timeline-empty muted">{{current.future?"Future":current.coverage?.[source]==="unavailable"?"Source unavailable":"No timed records"}}</div>
              <div v-for="(row,i) in tracks(timed.filter(e=>e.source===source),current)" :key="i" class="timeline-track">
                <span v-if="current.observedUntil!=null&&current.observedUntil<current.end" class="timeline-future" :style="{left:100*(current.observedUntil-current.start)/(current.end-current.start)+'%'}" title="Future time"></span>
                <button v-for="item in row" :key="item.event.id" type="button" :class="['timeline-segment','evidence-'+item.event.evidence,{'timeline-point':item.event.time.kind==='instant','timeline-logged':item.event.time.kind==='instant'&&item.event.time.basis==='created'}]" :style="{left:item.left+'%','--timeline-segment-width':item.width+'%','--lane-color':item.event.color}" :title="item.event.title+' · '+eventLabel(item.event)" :aria-label="item.event.title+' · '+eventLabel(item.event)+' · '+item.event.evidence" @click="selected=item.event"><span v-if="item.width>4">{{item.event.title}}</span></button>
              </div>
              <div v-if="source==='places'&&placeStops.length" class="timeline-stops" aria-label="Places and journeys"><button v-for="e in placeStops" :key="e.id" type="button" @click="selected=e" :style="{'--stop-color':e.color}"><strong>{{e.title}}</strong><small class="muted">{{eventLabel(e)}} · {{elapsed(e)}}</small></button></div>
            </div>
            <small v-if="!showEmpty&&emptyLaneCount" class="muted">{{emptyLaneCount}} empty {{emptyLaneCount===1?"row":"rows"}} hidden</small>
            <small v-if="laneSources.length" class="muted timeline-note">Hatched areas are estimated or reconstructed; empty areas do not imply inactivity. Computer activity windows group short interruptions (up to 5 min); gaps are not counted as active time.</small>
            </div>
          </section>
            <aside class="dashboard-panel dashboard-inset timeline-desktop-detail" v-if="selected">
              <h2>{{selected.title}}</h2><p>{{eventLabel(selected)}}</p><p class="muted">{{selected.evidence}} · {{labels[selected.source]}}</p><p v-if="selected.detail">{{selected.detail}}</p>
              <dl><template v-for="(v,k) in selected.metrics" :key="k"><dt>{{metricLabel(k)}}</dt><dd>{{v??'—'}}</dd></template></dl>
              <a :href="selected.href">Open source →</a><button type="button" @click="selected=undefined">Close</button>
            </aside>
          <div class="timeline-detail-grid">
            <section class="dashboard-panel dashboard-inset">
              <div class="timeline-section-heading"><h2>Day history</h2><small class="muted">{{significant.length}} timed events</small></div>
              <p v-if="!significant.length" class="muted">No timed events recorded.</p>
              <div class="timeline-list">
                <button v-for="e in significant.slice(0,timedLimit)" :key="e.id" type="button" :data-source="e.source" @click="selected=e"><small class="muted timeline-event-time">{{eventLabel(e)}}</small><span class="timeline-event-content"><strong><AppIcon :name="icons[e.source]" :size="16"/>{{e.title}}</strong><small class="muted">{{description(e)||labels[e.source]}}</small></span><span aria-hidden="true">›</span></button>
              </div>
              <button v-if="significant.length>timedLimit" type="button" @click="timedLimit+=80">Show more ({{significant.length-timedLimit}} remaining)</button>
              <div v-if="untimed.length" class="timeline-section-heading timeline-untimed-heading"><h2>Without recorded time</h2><small class="muted">{{untimed.length}} records</small></div>
              <div class="timeline-list">
                <button v-for="e in untimed.slice(0,untimedLimit)" :key="e.id" type="button" :data-source="e.source" @click="selected=e"><small class="muted timeline-event-time">—</small><span class="timeline-event-content"><strong><AppIcon :name="icons[e.source]" :size="16"/>{{e.title}}</strong><small class="muted">{{labels[e.source]}}{{e.source==='nutrition'&&e.metrics.kcal!=null?' · '+number(e.metrics.kcal,' kcal'):''}}</small></span><span aria-hidden="true">›</span></button>
              </div>
              <button v-if="untimed.length>untimedLimit" type="button" @click="untimedLimit+=80">Show more ({{untimed.length-untimedLimit}} remaining)</button>
            </section>

          </div>
          <AppSheet :open="!!selected&&!desktop" :title="selected?.title??'Event details'" class="timeline-mobile-detail" @close="selected=undefined">
            <template v-if="selected"><p>{{eventLabel(selected)}}</p><p class="muted">{{labels[selected.source]}} · {{selected.evidence}}</p><p v-if="selected.detail">{{selected.detail}}</p><dl><template v-for="(v,k) in selected.metrics" :key="k"><dt>{{metricLabel(k)}}</dt><dd>{{v??'—'}}</dd></template></dl><a :href="selected.href">Open source →</a></template>
          </AppSheet>
        </template>
        <section v-else class="dashboard-panel dashboard-inset timeline-week">
          <h2>Week overview</h2>
          <button v-for="d in report.days" :key="d.day" type="button" class="timeline-week-row" @click="go(d.day,'day')">
            <strong>{{dateLabel(d.day)}}</strong>
            <span v-for="f in weeklySummaryFields" :key="f.source"><small class="muted">{{f.label}}</small>{{f.format(value(d,f.source,f.key))}}</span>
            <small v-if="d.future" class="muted">Future</small><span aria-hidden="true">›</span>
          </button>
        </section>
      </template>
    </div>
  </main>
</template>
