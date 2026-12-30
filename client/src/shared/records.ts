export const recordDomains = [
  "nutrition",
  "weight",
  "training",
  "activity",
  "goals",
  "fitness-media",
  "journal",
  "places",
  "digital-activity",
] as const;
export type RecordDomain = (typeof recordDomains)[number];
export function recordDomain(path: string): RecordDomain | undefined {
  const name =
    /^\/api\/(nutrition|weight|training|activity|goals|fitness-media|journal|places|digital-activity)(?:\/|\?|$)/.exec(
      path,
    )?.[1];
  return name as RecordDomain | undefined;
}
export function affectedDomains(path?: string): readonly RecordDomain[] {
  if (!path) return recordDomains;
  const domain =
    recordDomain(path) ??
    (path.startsWith("/api/boostcamp/") ? "training" : undefined);
  // Nutrition derives its nutrient targets from age and sex.
  if (path === "/api/account/personal-details") return ["nutrition"];
  if (/^\/api\/(files|collections|bundles)(?:\/|\?|$)/.test(path))
    return ["fitness-media"];
  if (domain === "goals") return ["goals", "weight"];
  if (domain === "weight" || domain === "training")
    return [domain, "goals", "fitness-media"];
  return domain ? [domain] : [];
}

/** A successful old request cannot erase an invalidation that happened during the read. */
export class RecordFreshness {
  private revision = 0;
  private loadedRevision = -1;
  private loadedAt = 0;
  capture() {
    return this.revision;
  }
  invalidate() {
    this.revision++;
  }
  markFresh(revision = this.revision) {
    this.loadedRevision = revision;
    this.loadedAt = Date.now();
  }
  stale(maxAge: number) {
    return (
      this.loadedRevision !== this.revision ||
      Date.now() - this.loadedAt >= maxAge
    );
  }
}
