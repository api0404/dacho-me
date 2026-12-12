import { minute, type Event } from "./model.js";
import { crossesDeletion, observedLeg, reliable, type Interval } from "./visits.js";
import { localMunicipality, type Area, type MunicipalityLookup } from "./geography.js";

export type LocationSegment = Interval & {
  type: "movement" | "unclassified" | "uncertain";
  standalone: true;
  area?: Area;
  destination?: Area;
};
function sameArea(a?: Area, b?: Area) {
  return a?.id === b?.id && a?.country === b?.country;
}
function mergeable(a: LocationSegment, b: LocationSegment) {
  return a.type === b.type && sameArea(a.area,b.area) && sameArea(a.destination,b.destination);
}
// Adjacent fixes from one device only; never extend beyond evidence or bridge deleted history.
export function locationSegments(
  streams: Map<string, Event[]>, deleted: Interval[], lookup: MunicipalityLookup = localMunicipality,
): LocationSegment[] {
  const candidates: LocationSegment[] = [];
  for (const events of streams.values()) {
    let previous: Event | undefined;
    for (const point of events) {
      if (point.kind !== "location") continue;
      const prior = previous;
      previous = point;
      if (!prior || point.stamp <= prior.stamp || point.stamp-prior.stamp > 15*minute ||
          crossesDeletion(deleted,prior.stamp,point.stamp)) continue;
      const leg = observedLeg(prior,point);
      const a = reliable(prior), b = reliable(point);
      const type = leg === null ? "uncertain" : leg === 0 ? "unclassified" : "movement";
      // Names are approximate endpoint assignments; no route or exact crossing time is invented.
      const area = a && b && leg !== null ? lookup(a.lat,a.lon) : undefined;
      const endArea = a && b && leg !== null ? lookup(b.lat,b.lon) : undefined;
      const segment: LocationSegment = {start:prior.stamp,end:point.stamp,type,standalone:true};
      if (area && endArea && sameArea(area,endArea)) segment.area=area;
      else if (type==="movement" && area && endArea) {
        segment.area=area; segment.destination=endArea;
      }
      candidates.push(segment);
    }
  }
  // Prefer geographically supported evidence over uncertain fixes when devices overlap.
  candidates.sort((a,b)=>a.start-b.start || Number(a.type==="uncertain")-Number(b.type==="uncertain") || a.end-b.end);
  const output: LocationSegment[] = [];
  for(const candidate of candidates) {
    const last=output.at(-1);
    const start=Math.max(candidate.start,last?.end ?? candidate.start);
    if(candidate.end<=start) continue;
    const next={...candidate,start};
    if(last && last.end===start && mergeable(last,next)) last.end=next.end;
    else output.push(next);
  }
  return output;
}
