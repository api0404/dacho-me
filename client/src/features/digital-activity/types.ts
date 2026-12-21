export type Device = {
  id: string;
  label: string;
  browserEnabled: boolean;
  createdAt: string;
  revokedAt: string | null;
  lastContactAt: string | null;
  lastSuccessAt: string | null;
  agentVersion: string | null;
  sourceVersion: string | null;
};
export type Settings = { timezone: string; retentionDays: number };
export type Rule = {
  kind: "app" | "domain" | "domain_suffix";
  pattern: string;
  category: string;
};
export type Config = { settings: Settings; devices: Device[]; rules: Rule[] };
export type Ranked = { name: string; milliseconds: number };
export type Day = {
  day: string;
  start: number;
  end: number;
  calendarEnd: number;
  unique: number;
  deviceTime: number;
  afk: number;
  unknown: number;
  estimatedUnique?: number;
  inferredDeviceTime?: number;
  foregroundDeviceTime?: number;
  sessions: number;
  switches: number;
};
export type Span = {
  device: string;
  start: number;
  end: number;
  state: "active" | "afk" | "unknown";
  reason?:
    "afk_conflict" | "afk_missing" | "window_conflict" | "window_missing";
  inferred?: true;
  app: string | null;
  domain: string | null;
};
export type Report = Day & {
  from: string;
  to: string;
  timezone: string;
  apps: Ranked[];
  domains: Ranked[];
  categories: Ranked[];
  inferredApps?: Ranked[];
  inferredDomains?: Ranked[];
  inferredCategories?: Ranked[];
  daily: Day[];
  lanes: Span[];
  lanesTruncated: boolean;
  hasObservations: boolean;
  deviceStats: {
    id: string;
    label: string;
    active: number;
    afk: number;
    ambiguous: number;
    inferredDeviceTime?: number;
    unobserved: number;
    coverage: number;
  }[];
};
