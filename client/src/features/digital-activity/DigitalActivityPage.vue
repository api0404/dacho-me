<script setup lang="ts">
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue";
import PageHeader from "../../shared/PageHeader.vue";
import PageTabs from "../../shared/PageTabs.vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import AppSheet from "../../shared/mobile/AppSheet.vue";
import DateRangePicker from "../../shared/DateRangePicker.vue";
import InlineNotice from "../../shared/InlineNotice.vue";
import "../places/places.css";
import LoadingSkeleton from "../../shared/LoadingSkeleton.vue";
import { apiJson } from "../../shared/api";
import { appUser, appGrants, loadAccess } from "../../shared/mobile/access";
import { signInUrl } from "../../shared/session";
import { locationUrl, navigate } from "../../shared/navigation";
const props = defineProps<{ settingsSection?: "devices" | "rules" | "privacy" }>();
const showSettingsSection = (section: "devices" | "rules" | "privacy") => !props.settingsSection || props.settingsSection === section;
type Device = {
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
type Settings = { timezone: string; retentionDays: number };
type Rule = {
  kind: "app" | "domain" | "domain_suffix";
  pattern: string;
  category: string;
};
type Config = { settings: Settings; devices: Device[]; rules: Rule[] };
type Ranked = { name: string; milliseconds: number };
type Day = {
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
type Span = {
  device: string;
  start: number;
  end: number;
  state: "active" | "afk" | "unknown";
  reason?: "afk_conflict" | "afk_missing" | "window_conflict" | "window_missing";
  inferred?: true;
  app: string | null;
  domain: string | null;
};
type Report = Day & {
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
const config = ref<Config>(),
  report = ref<Report>(),
  busy = ref(false),
  loading = ref(false),
  error = ref(""),
  notice = ref("");
const access = ref(false),
  checkingAccess = ref(true);
const root = "/more?view=digital-activity";
const tabs = ["Overview", "History", "Settings"] as const;
const tab = computed(() =>
  props.settingsSection || locationUrl.value.hash.startsWith("#pair:")
    ? "Settings"
    : (tabs.find(
        (item) => "#" + item.toLowerCase() === locationUrl.value.hash,
      ) ?? "Overview"),
);
const weekReport = ref<Report>();
const zone = ref("Europe/Vienna"),
  retention = ref(365),
  device = ref(""),
  period = ref<"day" | "week" | "month" | "custom">("day");
const nowDay = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone.value,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const today = ref(nowDay()),
  selectedDay = ref((() => {const day=locationUrl.value.searchParams.get("day");return day&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day))&&day<=today.value?day:today.value;})()),
  customFrom = ref(today.value),
  customTo = ref(today.value);
const shift = (day: string, n: number) =>
  new Date(Date.parse(day + "T00:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
const historyFrom = computed(() =>
  period.value === "custom"
    ? customFrom.value
    : period.value === "month"
      ? selectedDay.value.slice(0, 7) + "-01"
      : period.value === "week"
        ? shift(
            selectedDay.value,
            -((new Date(selectedDay.value + "T00:00:00Z").getUTCDay() + 6) % 7),
          )
        : selectedDay.value,
);
const historyTo = computed(() => {
  if (period.value === "custom") return customTo.value;
  const end =
    period.value === "month"
      ? new Date(
          Date.UTC(
            +selectedDay.value.slice(0, 4),
            +selectedDay.value.slice(5, 7),
            0,
          ),
        )
          .toISOString()
          .slice(0, 10)
      : period.value === "week"
        ? shift(historyFrom.value, 6)
        : selectedDay.value;
  return end > today.value ? today.value : end;
});
const from = computed(() =>
  tab.value === "Overview" ? today.value : historyFrom.value,
);
const to = computed(() =>
  tab.value === "Overview" ? today.value : historyTo.value,
);
const singleDay = computed(() => from.value === to.value);
const query = computed(() =>
  new URLSearchParams({
    from: from.value,
    to: to.value,
    ...(tab.value === "History" && device.value
      ? { device: device.value }
      : {}),
    ...(tab.value === "History" && includeRevoked.value
      ? { includeRevoked: "true" }
      : {}),
  }).toString(),
);
const exportHref = computed(
  () =>
    "/api/digital-activity/export?" +
    new URLSearchParams({ from: from.value, to: to.value }),
);
const filtersOpen = ref(false),
  filterSheet = ref<InstanceType<typeof AppSheet>>();
const includeRevoked = ref(false),
  showRevoked = ref(false);
const pendingFilters = ref({
  from: nowDay(),
  to: nowDay(),
  device: "",
  includeRevoked: false,
});
const filterError = ref("");
const displayDay = (
  day: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" },
) =>
  new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" }).format(
    new Date(day + "T00:00:00Z"),
  );
const rangeLabel = computed(() =>
  period.value === "month"
    ? displayDay(historyFrom.value, { month: "long", year: "numeric" })
    : historyFrom.value === historyTo.value
      ? displayDay(historyFrom.value, {
          weekday: "long",
          day: "numeric",
          month: "short",
        })
      : displayDay(historyFrom.value) + " – " + displayDay(historyTo.value),
);
const canAdvance = computed(() => historyTo.value < today.value);
function chooseRange(mode: "day" | "week" | "month") {
  if (period.value === "custom") selectedDay.value = customTo.value;
  period.value = mode;
}
function moveRange(direction: number) {
  if (period.value === "custom" || (direction > 0 && !canAdvance.value)) return;
  const day = historyFrom.value;
  const next =
    period.value === "month"
      ? new Date(
          Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1 + direction, 1),
        )
          .toISOString()
          .slice(0, 10)
      : shift(day, direction * (period.value === "week" ? 7 : 1));
  selectedDay.value = next > today.value ? today.value : next;
}
function openFilters() {
  pendingFilters.value = {
    from: historyFrom.value,
    to: historyTo.value,
    device: device.value,
    includeRevoked: includeRevoked.value,
  };
  filterError.value = "";
  filtersOpen.value = true;
}
function applyFilters() {
  const p = pendingFilters.value;
  if (
    !p.from ||
    !p.to ||
    p.from > p.to ||
    p.to > today.value ||
    p.to > shift(p.from, 30)
  ) {
    filterError.value = "Choose a range of at most 31 days.";
    return;
  }
  if (p.from !== historyFrom.value || p.to !== historyTo.value) {
    customFrom.value = p.from;
    customTo.value = p.to;
    period.value = "custom";
  }
  includeRevoked.value = p.includeRevoked;
  device.value = p.device;
  filterSheet.value?.dismiss();
  filtersOpen.value = false;
}
const group = ref<"Category" | "App" | "Domain">("Category");
const basis = ref<"estimated" | "confirmed">("estimated");
const inferredTime = (d: Day) => d.inferredDeviceTime ?? 0;
const unresolvedTime = (d: Day) => Math.max(0, d.unknown - inferredTime(d));
const uniqueTime = (d: Day) =>
  basis.value === "estimated" ? d.estimatedUnique ?? d.unique : d.unique;
const summedTime = (d: Day) =>
  d.deviceTime + (basis.value === "estimated" ? inferredTime(d) : 0);
const ranks = computed(() => {
  const r = report.value;
  if (!r) return [];
  const confirmed = group.value === "Category" ? r.categories : group.value === "App" ? r.apps : r.domains;
  if (basis.value === "confirmed") return confirmed;
  const inferred = group.value === "Category" ? r.inferredCategories : group.value === "App" ? r.inferredApps : r.inferredDomains;
  const totals = new Map<string, number>();
  for (const item of [...confirmed, ...(inferred ?? [])])
    totals.set(item.name, (totals.get(item.name) ?? 0) + item.milliseconds);
  return [...totals].map(([name, milliseconds]) => ({ name, milliseconds }))
    .sort((a, b) => b.milliseconds - a.milliseconds || a.name.localeCompare(b.name));
});
type DeviceStat = Report["deviceStats"][number];
const deviceInferred = (d: DeviceStat) => d.inferredDeviceTime ?? 0;
const deviceUnresolved = (d: DeviceStat) => Math.max(0, d.ambiguous - deviceInferred(d));
const deviceActive = (d: DeviceStat) =>
  d.active + (basis.value === "estimated" ? deviceInferred(d) : 0);
const palette = [
  "#769bc9",
  "#79a98f",
  "#b69156",
  "#a58abf",
  "#c88383",
  "#779ca6",
];
const rankColor = (name: string) =>
  palette[
    Array.from(name).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0) %
      palette.length
  ];
const dailyRows = computed(() =>
  tab.value === "Overview"
    ? (weekReport.value?.daily ?? [])
    : (report.value?.daily ?? []),
);
const normalizeApp = (name: string) => name.toLowerCase().replace(/\.exe$/, "");
function categoryFor(app: string | null, domain: string | null) {
  const rules = config.value?.rules ?? [];
  const exact = rules.find((rule) =>
    rule.kind === "app"
      ? app === normalizeApp(rule.pattern)
      : rule.kind === "domain" && domain === rule.pattern,
  );
  const match =
    exact ??
    rules.find(
      (rule) =>
        rule.kind === "domain_suffix" &&
        !!domain &&
        (domain === rule.pattern || domain.endsWith("." + rule.pattern)),
    );
  return (
    match?.category ??
    (/^(code|devenv|idea64|pycharm64|webstorm64)$/.test(app ?? "")
      ? "Development"
      : /^(chrome|msedge|firefox|brave|opera)$/.test(app ?? "")
        ? "Browser"
        : "Uncategorized")
  );
}
const mergedSpans = computed(() => {
  const ordered = [...(report.value?.lanes ?? [])].sort(
    (a, b) =>
      a.device.localeCompare(b.device) || a.start - b.start || a.end - b.end,
  );
  const merged: Span[] = [];
  for (const span of ordered) {
    const previous = merged.at(-1);
    if (
      previous &&
      previous.device === span.device &&
      previous.end === span.start &&
      previous.state === span.state &&
      previous.reason === span.reason &&
      previous.inferred === span.inferred &&
      previous.app === span.app &&
      previous.domain === span.domain
    )
      previous.end = span.end;
    else merged.push({ ...span });
  }
  return merged.sort(
    (a, b) =>
      b.start - a.start || b.end - a.end || a.device.localeCompare(b.device),
  );
});
const recent = computed(() =>
  mergedSpans.value
    .filter((s) => s.state === "active" || (basis.value === "estimated" && s.inferred))
    .slice()
    .sort((a, b) => b.end - a.end)
    .slice(0, 6),
);
const historyApp = ref(""),
  historyDomain = ref(""),
  historyCategory = ref(""),
  showShortAmbiguous = ref(false);
const uniqueNames = (names: (string | null)[]) =>
  [...new Set(names.filter((name): name is string => !!name))].sort((a, b) =>
    a.localeCompare(b),
  );
const observedIdentity = (s: Span) => s.state !== "afk" && !!s.app;
const historyApps = computed(() =>
  uniqueNames(
    mergedSpans.value.filter(observedIdentity).map((s) => s.app),
  ),
);
const historyDomains = computed(() =>
  uniqueNames(
    mergedSpans.value.filter(observedIdentity).map((s) => s.domain),
  ),
);
const historyCategories = computed(() =>
  uniqueNames(
    mergedSpans.value
      .filter(observedIdentity)
      .map((s) => categoryFor(s.app, s.domain)),
  ),
);
const historyRows = computed(() =>
  mergedSpans.value.filter(
    (s) =>
      (showShortAmbiguous.value ||
        s.state !== "unknown" || s.inferred ||
        s.end - s.start >= 60000) &&
      (!historyApp.value ||
        (observedIdentity(s) && s.app === historyApp.value)) &&
      (!historyDomain.value ||
        (observedIdentity(s) && s.domain === historyDomain.value)) &&
      (!historyCategory.value ||
        (observedIdentity(s) && categoryFor(s.app, s.domain) === historyCategory.value)),
  ),
);
const historyLimit = ref(80);
const hourFormatter = computed(
  () =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone.value,
      hour: "2-digit",
      hourCycle: "h23",
      timeZoneName: "shortOffset",
    }),
);
const historyGroups = computed(() => {
  const groups = new Map<
    string,
    { key: string; label: string; active: number; inferred: number; spans: Span[] }
  >();
  for (const span of historyRows.value) {
    const parts = hourFormatter.value.formatToParts(span.start);
    const hour = parts.find((p) => p.type === "hour")?.value ?? "00",
      offset = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
    const key = hour + " " + offset;
    let group = groups.get(key);
    if (!group) {
      group = { key, label: hour + ":00 · " + offset, active: 0, inferred: 0, spans: [] };
      groups.set(key, group);
    }
    group.spans.push(span);
    if (span.state === "active") group.active += span.end - span.start;
    if (span.inferred) group.inferred += span.end - span.start;
  }
  let remaining = historyLimit.value;
  return [...groups.values()].flatMap((group) => {
    if (remaining <= 0) return [];
    const spans = group.spans.slice(0, remaining);
    remaining -= spans.length;
    return [{ ...group, spans }];
  });
});
watch([historyApp, historyDomain, historyCategory, showShortAmbiguous], () => {
  historyLimit.value = 80;
});
const deviceName = (id: string) =>
  config.value?.devices.find((d) => d.id === id)?.label ?? "Device";
const latestSync = computed(
  () =>
    config.value?.devices
      .filter((d) => !d.revokedAt && d.lastSuccessAt)
      .map((d) => d.lastSuccessAt!)
      .sort()
      .at(-1) ?? null,
);
const ruleDraft = ref<Rule[]>([]);
const categorySheet = ref<InstanceType<typeof AppSheet>>();
const categoryTarget = ref<{ kind: "app" | "domain"; pattern: string }>();
const categoryOpen = ref(false),
  categoryChoice = ref(""),
  customCategory = ref(""),
  categoryError = ref("");
const categoryOptions = computed(() =>
  uniqueNames([
    "Development",
    "Education",
    "Communication",
    "Entertainment",
    "Gaming",
    "Administration",
    "Productivity",
    "Browser",
    "Uncategorized",
    ...(config.value?.rules ?? []).map((r) => r.category),
    ...(report.value?.categories ?? []).map((r) => r.name),
  ]),
);
function openCategory(kind: "app" | "domain", pattern: string) {
  categoryTarget.value = { kind, pattern };
  categoryChoice.value =
    kind === "app" ? categoryFor(pattern, null) : categoryFor(null, pattern);
  if (!categoryOptions.value.includes(categoryChoice.value))
    categoryChoice.value = "";
  customCategory.value = "";
  categoryError.value = "";
  categoryOpen.value = true;
}
function categorizeSpan(span: Span) {
  if (span.domain) openCategory("domain", span.domain);
  else if (span.app) openCategory("app", span.app);
}
async function saveCategory() {
  const target = categoryTarget.value,
    category = (
      categoryChoice.value === "__custom__"
        ? customCategory.value
        : categoryChoice.value
    ).trim();
  if (!target || !category || category.length > 50) return;
  await action(async () => {
    categoryError.value = "";
    try {
      const latest = await apiJson<Config>("/digital-activity/config", {
        cache: "no-store",
      });
      const pattern =
        target.kind === "app" ? normalizeApp(target.pattern) : target.pattern;
      const updated: Rule[] = [
        { ...target, pattern, category },
        ...(latest.rules ?? []).filter(
          (rule) =>
            !(
              rule.kind === target.kind &&
              (rule.kind === "app"
                ? normalizeApp(rule.pattern)
                : rule.pattern) === pattern
            ),
        ),
      ];
      if (updated.length > 100) {
        categoryError.value =
          "The rule limit has been reached. Remove an existing rule first.";
        return;
      }
      await apiJson("/digital-activity/rules", {
        method: "PUT",
        body: JSON.stringify(updated),
      });
      config.value = { ...latest, rules: updated };
      ruleDraft.value = updated.map((r) => ({ ...r }));
      categorySheet.value?.dismiss();
      categoryOpen.value = false;
      await loadReport();
      notice.value = "Category saved for past and future activity.";
    } catch (e) {
      categoryError.value =
        e instanceof Error ? e.message : "Could not save category.";
    }
  });
}
const pairCode = ref("");
const pairRequest = ref<{ browserEnabled: boolean }>();
const pairLabel = ref(""),
  pairConsent = ref(false);
const downloadHref = "/api/digital-activity/download";
const issued = ref<{ id: string; token: string }>(),
  selectedSpan = ref<Span>();
let requestVersion = 0,
  controller: AbortController | undefined;
const activeDevices = computed(
  () => config.value?.devices.filter((d) => !d.revokedAt) ?? [],
);
const revokedDevices = computed(
  () => config.value?.devices.filter((d) => d.revokedAt) ?? [],
);
const settingsDevices = computed(() =>
  showRevoked.value
    ? [...activeDevices.value, ...revokedDevices.value]
    : activeDevices.value,
);
const filterDevices = computed(() =>
  pendingFilters.value.includeRevoked
    ? [...activeDevices.value, ...revokedDevices.value]
    : activeDevices.value,
);
const visibleDevices = computed(() =>
  (tab.value === "History" && includeRevoked.value
    ? [...activeDevices.value, ...revokedDevices.value]
    : activeDevices.value
  ).filter(
    (d) => tab.value !== "History" || !device.value || d.id === device.value,
  ),
);
watch(
  () => pendingFilters.value.includeRevoked,
  () => {
    if (!filterDevices.value.some((d) => d.id === pendingFilters.value.device))
      pendingFilters.value.device = "";
  },
);
const lanes = computed(() =>
  visibleDevices.value.map((d) => ({
    device: d,
    spans: report.value?.lanes.filter((s) => s.device === d.id) ?? [],
  })),
);
const duration = (ms: number) => {
  if (ms > 0 && ms < 60000)
    return ms < 1000 ? "<1 s" : Math.floor(ms / 1000) + " s";
  const minutes = Math.round(ms / 60000);
  return minutes >= 60
    ? Math.floor(minutes / 60) + " h " + (minutes % 60) + " min"
    : minutes + " min";
};
const compactDuration = (ms: number) =>
  duration(ms)
    .replace(/(\d+) h/g, "$1h")
    .replace(/(\d+) min/g, "$1m")
    .replace(/(\d+) s/g, "$1s");
const date = (v: string | null) =>
  v
    ? new Date(v).toLocaleString(undefined, {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "Never";
const clock = (value: number) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone: zone.value,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(value);
const uncertaintyLabel = (s: Span) => {
  const reason = { afk_conflict: "Conflicting AFK status", afk_missing: "AFK status missing",
    window_conflict: "Conflicting foreground windows", window_missing: "Foreground window missing" };
  return s.inferred ? "Inferred active · conflicting AFK status" :
    s.reason ? reason[s.reason] : "Uncertain";
};
const spanLabel = (s: Span) =>
  [clock(s.start) + "–" + clock(s.end), s.state === "unknown" ? uncertaintyLabel(s) : s.state, s.app, s.domain]
    .filter(Boolean)
    .join(" · ");
const percent = (n: number, d: number) =>
  d > 0 ? Math.max(0, Math.min(100, (n / d) * 100)) : 0;
function position(s: Span) {
  const r = report.value;
  if (!r) return {};
  const full = r.calendarEnd - r.start || 1;
  return {
    left: percent(s.start - r.start, full) + "%",
    width: percent(s.end - s.start, full) + "%",
  };
}
async function loadConfig() {
  const data = await apiJson<Config>("/digital-activity/config", {
    cache: "no-store",
  });
  config.value = data;
  if (
    device.value &&
    !data.devices.some(
      (d) => d.id === device.value && (includeRevoked.value || !d.revokedAt),
    )
  )
    device.value = "";
  zone.value = data.settings.timezone;
  today.value = nowDay();
  retention.value = data.settings.retentionDays;
  ruleDraft.value = (data.rules ?? []).map((r) => ({ ...r }));
}
async function loadReport() {
  if (!access.value || !config.value || tab.value === "Settings" || !active)
    return;
  if (!visibleDevices.value.length) {
    requestVersion++;
    controller?.abort();
    report.value = undefined;
    weekReport.value = undefined;
    loading.value = false;
    return;
  }
  controller?.abort();
  controller = new AbortController();
  const version = ++requestVersion;
  loading.value = true;
  error.value = "";
  selectedSpan.value = undefined;
  report.value = undefined;
  weekReport.value = undefined;
  historyLimit.value = 80;
  try {
    const signal = controller.signal;
    const weekly = new URLSearchParams({
      from: shift(today.value, -6),
      to: today.value,
    });
    const [data, week] = await Promise.all([
      apiJson<Report>("/digital-activity/overview?" + query.value, {
        cache: "no-store",
        signal,
      }),
      tab.value === "Overview"
        ? apiJson<Report>("/digital-activity/overview?" + weekly, {
            cache: "no-store",
            signal,
          }).catch(() => undefined)
        : Promise.resolve(undefined),
    ]);
    if (version === requestVersion) {
      report.value = data;
      weekReport.value = week;
    }
  } catch (e) {
    if (version === requestVersion)
      error.value = e instanceof Error ? e.message : "Could not load activity.";
  } finally {
    if (version === requestVersion) loading.value = false;
  }
}
async function initialize() {
  checkingAccess.value = true;
  error.value = "";
  try {
    await loadAccess();
    if (!active) return;
    if (!appUser.value) {
      location.replace(signInUrl(true));
      return;
    }
    access.value =
      appUser.value.role === "admin" ||
      appGrants.value?.digital_activity === true;
    if (!access.value) return;
    await loadConfig();
    selectedDay.value = nowDay();
    if (!props.settingsSection) await loadPairing();
    await loadReport();
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : "Could not open Digital Activity.";
  } finally {
    checkingAccess.value = false;
  }
}
async function action(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await work();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Request failed.";
  } finally {
    busy.value = false;
  }
}
async function loadPairing() {
  const match = /^#pair:([A-Za-z0-9_-]{43})$/.exec(location.hash);
  if (!match) return;
  pairCode.value = match[1];
  pairConsent.value = false;
  pairRequest.value = undefined;
  try {
    const details = await apiJson<{ browserEnabled: boolean }>(
      "/digital-activity/pairing/details",
      {
        method: "POST",
        body: JSON.stringify({ code: match[1] }),
      },
    );
    if (active && location.hash === "#pair:" + match[1])
      pairRequest.value = details;
  } catch (e) {
    notice.value =
      e instanceof Error ? e.message : "Could not load the pairing request.";
  }
}
function clearPairing() {
  pairCode.value = "";
  pairRequest.value = undefined;
  pairConsent.value = false;
  pairLabel.value = "";
}
function closePairing() {
  clearPairing();
  navigate(root + "#settings", { replace: true });
}
async function approvePairing() {
  await action(async () => {
    await apiJson("/digital-activity/pairing/approve", {
      method: "POST",
      body: JSON.stringify({
        code: pairCode.value,
        label: pairLabel.value,
        consent: pairConsent.value,
      }),
    });
    closePairing();
    await loadConfig();
    notice.value =
      "Device paired. Return to the Windows client to finish setup.";
  });
}
async function rotate(d: Device) {
  if (
    !confirm(
      "Pause the bridge first. Replace this credential using Rotate token in the Windows client, then resume. If local revision state is lost, create a new device instead.",
    )
  )
    return;
  await action(async () => {
    issued.value = await apiJson(
      "/digital-activity/devices/" + d.id + "/rotate",
      { method: "POST" },
    );
    await loadConfig();
  });
}
async function revoke(d: Device) {
  if (!confirm("Revoke this device? Existing history is retained.")) return;
  await action(async () => {
    await apiJson("/digital-activity/devices/" + d.id, { method: "DELETE" });
    await loadConfig();
    notice.value = "Device revoked.";
  });
}
async function browserPolicy(d: Device) {
  if (
    !d.browserEnabled &&
    !confirm(
      "Allow public hostname uploads from this device? The local bridge must also opt in.",
    )
  )
    return;
  await action(async () => {
    await apiJson("/digital-activity/devices/" + d.id + "/privacy", {
      method: "PUT",
      body: JSON.stringify({ browserEnabled: !d.browserEnabled }),
    });
    await loadConfig();
    notice.value = "Browser policy saved; existing history is unchanged.";
  });
}
function addRule() {
  if (ruleDraft.value.length < 100)
    ruleDraft.value.push({ kind: "app", pattern: "", category: "" });
}
function moveRule(i: number, step: number) {
  const j = i + step;
  if (j < 0 || j >= ruleDraft.value.length) return;
  const next = [...ruleDraft.value];
  [next[i], next[j]] = [next[j], next[i]];
  ruleDraft.value = next;
}
async function saveRules() {
  await action(async () => {
    await apiJson("/digital-activity/rules", {
      method: "PUT",
      body: JSON.stringify(ruleDraft.value),
    });
    await loadConfig();
    await loadReport();
    notice.value = "Category rules saved.";
  });
}
async function save() {
  await action(async () => {
    if (
      retention.value < (config.value?.settings.retentionDays ?? 365) &&
      !confirm("Shorten retention and permanently delete older remote history?")
    )
      return;
    await apiJson("/digital-activity/settings", {
      method: "PUT",
      body: JSON.stringify({
        retentionDays: retention.value,
      }),
    });
    await loadConfig();
    selectedDay.value = nowDay();
    await loadReport();
    notice.value = "Settings saved.";
  });
}
async function erase() {
  if (
    !confirm(
      "Permanently delete remote activity for all devices in the selected date range? Intersecting UTC-hour partitions are removed, and future retries of those hours are rejected. Local ActivityWatch data remains.",
    )
  )
    return;
  await action(async () => {
    await apiJson("/digital-activity/history", {
      method: "DELETE",
      body: JSON.stringify({ from: from.value, to: to.value, confirm: true }),
    });
    await loadReport();
    notice.value = "Remote history deleted.";
  });
}
async function copy() {
  if (!issued.value) return;
  try {
    await navigator.clipboard.writeText(issued.value.token);
    notice.value = "Token copied.";
  } catch {
    notice.value = "Select and copy the token manually.";
  }
}
let active = false;
function refresh() {
  if (active) {
    void loadConfig()
      .then(loadReport)
      .catch((e) => {
        error.value =
          e instanceof Error ? e.message : "Could not refresh activity.";
      });
  }
}
function start() {
  if (active) return;
  active = true;
  window.addEventListener("dacho:resume", refresh);
  if (config.value) refresh();
  else void initialize();
}
function stop() {
  if (!active) return;
  active = false;
  requestVersion++;
  controller?.abort();
  issued.value = undefined;
  window.removeEventListener("dacho:resume", refresh);
}
watch([tab, query], () => {
  if (config.value && !checkingAccess.value && tab.value !== "Settings")
    void loadReport();
});
watch(tab, (next, previous) => {
  if (next !== "Settings") showRevoked.value = false;
  filtersOpen.value = false;
  categoryOpen.value = false;
  selectedSpan.value = undefined;
  if (next === "Settings") {
    requestVersion++;
    controller?.abort();
    loading.value = false;
  } else if (previous === "Settings") {
    issued.value = undefined;
  }
});
watch(() => locationUrl.value.searchParams.get("day"), day => {if(tab.value==="History"&&day&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day))&&day<=today.value){selectedDay.value=day;period.value="day";}});
watch(locationUrl, () => {
  if (props.settingsSection) return;
  if (locationUrl.value.searchParams.get("view") !== "digital-activity") {
    issued.value = undefined;
    clearPairing();
    requestVersion++;
    controller?.abort();
  } else if (
    config.value &&
    /^#pair:[A-Za-z0-9_-]{43}$/.test(locationUrl.value.hash)
  ) {
    if (locationUrl.value.hash !== "#pair:" + pairCode.value)
      void loadPairing();
  } else if (pairCode.value) clearPairing();
});
onMounted(start);
onActivated(start);
onDeactivated(stop);
onUnmounted(stop);
</script>
<template>
  <component :is="settingsSection ? 'div' : 'main'" class="digital-page dashboard-page page-grid site-frame" :class="{ 'settings-embedded': settingsSection }">
    <PageHeader v-if="!settingsSection" title="Digital Activity" />
    <PageTabs v-if="!settingsSection" label="Digital Activity">
      <a
        v-for="item in tabs"
        :key="item"
        :href="root + '#' + item.toLowerCase()"
        :aria-current="tab === item ? 'page' : undefined"
        >{{ item }}</a
      >
    </PageTabs>
    <div
      class="page-body dashboard-stack tracker-content"
      :class="{ 'digital-history-content': tab === 'History' }"
    >
      <InlineNotice v-if="error" tone="error" role="alert"
        >{{ error }}
        <button type="button" @click="initialize">Retry</button></InlineNotice
      >
      <InlineNotice v-if="notice" role="status">{{ notice }}</InlineNotice>
      <LoadingSkeleton
        v-if="checkingAccess || (access && !config && !error)"
        layout="list"
        label="Loading Digital Activity…"
      />
      <p v-else-if="!access && !error">
        Digital Activity is available to enabled accounts only.
      </p>
      <template v-if="config && access">
        <AppSheet
          ref="categorySheet"
          :open="categoryOpen"
          title="Assign category"
          close-text="Cancel"
          @close="categoryOpen = false"
        >
          <form
            v-if="categoryTarget"
            class="tracker-form"
            @submit.prevent="saveCategory"
          >
            <p>
              <strong>{{ categoryTarget.pattern }}</strong> ·
              {{ categoryTarget.kind === "app" ? "Application" : "Domain" }}
            </p>
            <label
              >Category<select
                v-model="categoryChoice"
                aria-label="Category"
                required
              >
                <option disabled value="">Choose a category</option>
                <option
                  v-for="name in categoryOptions"
                  :key="name"
                  :value="name"
                >
                  {{ name }}
                </option>
                <option value="__custom__">Create new category…</option>
              </select></label
            >
            <label v-if="categoryChoice === '__custom__'"
              >New category<input
                v-model.trim="customCategory"
                maxlength="50"
                required
            /></label>
            <small
              >Applies to past and future matching activity. This exact rule
              takes priority over other matching rules.</small
            >
            <p v-if="categoryError" role="alert">{{ categoryError }}</p>
            <button
              type="submit"
              :disabled="
                busy ||
                !categoryChoice ||
                (categoryChoice === '__custom__' && !customCategory.trim())
              "
            >
              Save category
            </button>
          </form>
        </AppSheet>
        <section
          v-if="pairCode"
          class="tracker-section tracker-panel dashboard-panel dashboard-inset"
        >
          <h2>Pair Windows client</h2>
          <form
            v-if="pairRequest"
            class="tracker-form"
            @submit.prevent="approvePairing"
          >
            <p>
              Check that
              <strong class="pair-code">{{ pairCode.slice(-8) }}</strong>
              matches the code on your Windows client. Only approve a client you
              started on your own computer.
            </p>
            <p>
              Uploads: applications and AFK status{{
                pairRequest.browserEnabled
                  ? ", plus eligible browser hostnames."
                  : "."
              }}
            </p>
            <label
              >Device name<input
                v-model.trim="pairLabel"
                maxlength="80"
                placeholder="Desktop"
                required
            /></label>
            <label class="tracker-check"
              ><input v-model="pairConsent" type="checkbox" required />The code
              matches and I authorize these uploads.</label
            >
            <div class="tracker-actions">
              <button
                type="submit"
                :disabled="busy || !pairConsent || !pairLabel"
              >
                Pair this device
              </button>
              <button type="button" :disabled="busy" @click="closePairing">
                Cancel
              </button>
            </div>
          </form>
          <button v-else type="button" @click="closePairing">
            Close pairing
          </button>
        </section>

        <template v-if="tab !== 'Settings'">
          <section
            v-if="!visibleDevices.length"
            class="tracker-section tracker-panel dashboard-panel dashboard-inset"
          >
            <h2>
              {{
                revokedDevices.length
                  ? "No active devices"
                  : "No enrolled devices"
              }}
            </h2>
            <p v-if="revokedDevices.length">
              Disconnected devices are excluded. Include them in History filters
              to view their saved data.
            </p>
            <p v-else>
              Connect an ActivityWatch bridge on a computer to start collecting
              usage.
            </p>
            <div class="tracker-actions">
              <a :href="root + '#settings'">Set up a device</a
              ><a :href="downloadHref" download="DachoActivitySetup.exe"
                >Download Client for this Device</a
              >
            </div>
          </section>
          <section
            v-if="tab === 'History'"
            class="tracker-section tracker-panel dashboard-panel dashboard-inset digital-history-controls"
          >
            <div class="tracker-date-nav">
              <button
                type="button"
                aria-label="Previous period"
                :disabled="period === 'custom'"
                @click="moveRange(-1)"
              >
                <AppIcon name="back" :size="19" /></button
              ><strong aria-live="polite">{{ rangeLabel }}</strong
              ><button
                type="button"
                aria-label="Next period"
                :disabled="period === 'custom' || !canAdvance"
                @click="moveRange(1)"
              >
                <AppIcon name="right" :size="19" />
              </button>
            </div>
            <div class="tracker-period" role="group" aria-label="History range">
              <button
                v-for="mode in ['day', 'week', 'month'] as const"
                :key="mode"
                type="button"
                :aria-pressed="period === mode"
                @click="chooseRange(mode)"
              >
                {{ mode[0].toUpperCase() + mode.slice(1) }}</button
              ><button
                type="button"
                aria-label="History filters"
                aria-haspopup="dialog"
                :aria-expanded="filtersOpen"
                @click="openFilters"
              >
                <AppIcon name="filter" :size="19" />
              </button>
            </div>
            <small v-if="device || period === 'custom' || includeRevoked"
              >Filters:
              {{
                [
                  device ? deviceName(device) : "",
                  period === "custom" ? "Custom range" : "",
                  includeRevoked ? "Disconnected devices included" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")
              }}</small
            >
            <AppSheet
              ref="filterSheet"
              :open="filtersOpen"
              title="History filters"
              close-text="Cancel"
              @close="filtersOpen = false"
              ><form class="tracker-form" @submit.prevent="applyFilters">
                <div class="tracker-grid two">
                  <DateRangePicker
                    v-model:from="pendingFilters.from"
                    v-model:to="pendingFilters.to"
                    :max="today"
                    required
                  /><label
                    >Device<select
                      v-model="pendingFilters.device"
                      aria-label="Device"
                    >
                      <option value="">
                        {{
                          pendingFilters.includeRevoked
                            ? "All devices"
                            : "Active devices"
                        }}
                      </option>
                      <option
                        v-for="d in filterDevices"
                        :key="d.id"
                        :value="d.id"
                      >
                        {{ d.label }}{{ d.revokedAt ? " (Disconnected)" : "" }}
                      </option>
                    </select></label
                  >
                </div>
                <label v-if="revokedDevices.length" class="tracker-check"
                  ><input
                    v-model="pendingFilters.includeRevoked"
                    type="checkbox"
                  />Include disconnected devices</label
                >
                <p v-if="filterError" role="alert">{{ filterError }}</p>
                <button type="submit">Apply filters</button>
              </form></AppSheet
            >
          </section>
          <LoadingSkeleton
            v-if="loading && visibleDevices.length"
            layout="list"
            label="Loading activity…"
          />
          <template v-else-if="report && visibleDevices.length">
            <div
              v-if="tab === 'Overview'"
              class="dashboard-panels tracker-columns digital-overview-layout"
            >
              <div class="dashboard-stack tracker-column">
                <section
                  class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                >
                  <div class="tracker-entry">
                    <div>
                      <h2>Today</h2>
                      <small
                        >{{
                          displayDay(today, { day: "numeric", month: "long" })
                        }}
                        ·
                        {{
                          latestSync
                            ? "Last sync " + date(latestSync)
                            : "Awaiting first sync"
                        }}</small
                      >
                    </div>
                    <button
                      type="button"
                      class="tracker-icon-button"
                      :disabled="loading"
                      aria-label="Refresh"
                      @click="refresh"
                    >
                      <AppIcon name="sync" :size="19" />
                    </button>
                  </div>
                  <div class="digital-basis-row">
                    <div class="tracker-segment" role="group" aria-label="Activity basis">
                      <button type="button" :aria-pressed="basis === 'estimated'" @click="basis = 'estimated'">Estimated</button>
                      <button type="button" :aria-pressed="basis === 'confirmed'" @click="basis = 'confirmed'">Confirmed</button>
                    </div>
                  </div>
                  <dl class="tracker-history-stats tracker-today-stats digital-stats">
                    <div>
                      <dt>{{ basis === 'estimated' ? 'Estimated active time' : 'Confirmed active time' }}</dt>
                      <dd :title="duration(uniqueTime(report))">{{ report.hasObservations ? compactDuration(uniqueTime(report)) : "—" }}</dd>
                    </div>
                    <div>
                      <dt>{{ basis === 'estimated' ? 'Estimated device time' : 'Confirmed device time' }}</dt>
                      <dd :title="duration(summedTime(report))">{{ report.hasObservations ? compactDuration(summedTime(report)) : "—" }}</dd>
                    </div>
                    <div>
                      <dt>Confirmed context switches</dt>
                      <dd>{{ report.hasObservations ? report.switches : "—" }}</dd>
                    </div>
                  </dl>
                  <div v-if="report.hasObservations" class="digital-evidence">
                    <div class="tracker-distribution-track digital-evidence-track" aria-hidden="true">
                      <span class="digital-confirmed-fill" :style="{ width: percent(report.deviceTime, report.deviceTime + report.unknown) + '%' }" />
                      <span class="digital-inferred-fill" :style="{ width: percent(inferredTime(report), report.deviceTime + report.unknown) + '%' }" />
                      <span class="digital-unresolved-fill" :style="{ width: percent(unresolvedTime(report), report.deviceTime + report.unknown) + '%' }" />
                    </div>
                    <dl class="digital-evidence-values" aria-label="Activity evidence (device sum)">
                      <div><dt><i class="active-dot" />Confirmed</dt><dd>{{ duration(report.deviceTime) }}</dd></div>
                      <div><dt><i class="inferred-dot" />Inferred</dt><dd>{{ duration(inferredTime(report)) }}</dd></div>
                      <div><dt><i class="ambiguous-dot" />Unresolved</dt><dd>{{ duration(unresolvedTime(report)) }}</dd></div>
                    </dl>
                    <small>Evidence breakdown sums devices; active time counts overlapping devices only once.</small>
                  </div>
                  <p v-if="!report.hasObservations" class="muted">
                    No observed intervals. Usage is unknown, not zero.
                  </p>
                  <div class="digital-timeline">
                    <div class="tracker-entry">
                      <h2>Device timeline</h2>
                      <small>{{ report.timezone }}</small>
                    </div>
                    <div class="digital-axis">
                      <span>{{ clock(report.start) }}</span
                      ><span>{{
                        clock(
                          report.start +
                            (report.calendarEnd - report.start) / 2,
                        )
                      }}</span
                      ><span>{{ clock(report.calendarEnd) }}</span>
                    </div>
                    <div
                      v-for="lane in lanes"
                      :key="lane.device.id"
                      class="digital-lane"
                    >
                      <small>{{ lane.device.label }}</small>
                      <div class="digital-track">
                        <div
                          class="digital-future"
                          :style="{
                            left:
                              percent(
                                report.end - report.start,
                                report.calendarEnd - report.start,
                              ) + '%',
                          }"
                          aria-hidden="true"
                        ></div>
                        <button
                          v-for="(span, i) in lane.spans"
                          :key="i"
                          type="button"
                          class="digital-segment"
                          :data-state="span.inferred ? 'inferred' : span.state"
                          :style="position(span)"
                          :title="spanLabel(span)"
                          :aria-label="spanLabel(span)"
                          @click="selectedSpan = span"
                        ></button>
                      </div>
                      <small v-if="!lane.spans.length">No observations</small>
                    </div>
                    <div class="digital-legend">
                      <small><i class="active-dot" />Active</small
                      ><small><i class="afk-dot" />AFK</small
                      ><small><i class="inferred-dot" />Inferred active</small
                      ><small><i class="ambiguous-dot" />Uncertain</small
                      ><small><i class="unknown-dot" />Unobserved</small>
                    </div>
                    <small v-if="report.lanesTruncated"
                      >Timeline display is capped; totals use the full bounded
                      result.</small
                    >
                    <p v-if="selectedSpan" class="digital-detail">
                      {{ deviceName(selectedSpan.device) }} ·
                      {{ spanLabel(selectedSpan) }} ·
                      {{ duration(selectedSpan.end - selectedSpan.start) }}
                    </p>
                  </div>
                  <div
                    class="tracker-analysis-block"
                    role="region"
                    aria-label="Time distribution"
                  >
                    <div class="tracker-entry">
                      <h2>Time distribution</h2>
                      <div
                        class="tracker-segment"
                        role="group"
                        aria-label="Group time by"
                      >
                        <button
                          v-for="mode in ['Category', 'App', 'Domain'] as const"
                          :key="mode"
                          :aria-pressed="group === mode"
                          type="button"
                          @click="group = mode"
                        >
                          {{ mode }}
                        </button>
                      </div>
                    </div>
                    <p v-if="!ranks.length" class="muted">
                      {{ basis === "confirmed" ? "No confirmed active data." : "No estimated active data." }}
                    </p>
                    <ul v-else class="tracker-distribution-list">
                      <li v-for="item in ranks.slice(0, 15)" :key="item.name">
                        <div class="tracker-entry">
                          <button
                            v-if="group !== 'Category'"
                            type="button"
                            class="digital-category-trigger tracker-distribution-label"
                            :aria-label="'Categorize ' + item.name"
                            aria-haspopup="dialog"
                            @click="
                              openCategory(
                                group === 'App' ? 'app' : 'domain',
                                item.name,
                              )
                            "
                          >
                            <i
                              class="digital-rank-dot"
                              :style="{ background: rankColor(item.name) }"
                            />{{ item.name }} <small>· Category</small></button
                          ><span v-else class="tracker-distribution-label"
                            ><i
                              class="digital-rank-dot"
                              :style="{ background: rankColor(item.name) }"
                            />{{ item.name }}</span
                          ><strong>{{ duration(item.milliseconds) }}</strong>
                        </div>
                        <div
                          class="tracker-distribution-track"
                          aria-hidden="true"
                        >
                          <span
                            :style="{
                              width:
                                percent(item.milliseconds, summedTime(report)) +
                                '%',
                              background: rankColor(item.name),
                            }"
                          />
                        </div>
                      </li>
                    </ul>
                    <small
                      >Share of {{ basis }} active device time. Domains enrich application time rather than adding to it. Select App or Domain to assign a category.</small
                    >
                  </div>
                </section>
              </div>
              <div class="dashboard-stack tracker-column">
                <section
                  class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                >
                  <div class="tracker-entry">
                    <h2>Recent activity</h2>
                    <a :href="root + '#history'">History</a>
                  </div>
                  <ul v-if="recent.length" class="tracker-list">
                    <li
                      v-for="(span, i) in recent"
                      :key="i"
                      class="tracker-entry"
                    >
                      <div class="tracker-spotted">
                        <AppIcon name="digitalActivity" :size="19" />
                        <div>
                          <button
                            v-if="span.domain || span.app"
                            type="button"
                            class="digital-category-trigger"
                            :aria-label="
                              'Categorize ' + (span.domain || span.app)
                            "
                            aria-haspopup="dialog"
                            @click="categorizeSpan(span)"
                          >
                            <strong>{{
                              span.domain || span.app
                            }}</strong></button
                          ><strong v-else>Activity</strong
                          ><small
                            >{{ deviceName(span.device) }} ·
                            {{ clock(span.start) }} –
                            {{ clock(span.end) }}<template v-if="span.inferred"> · Inferred</template></small
                          >
                        </div>
                      </div>
                      <small>{{
                        compactDuration(span.end - span.start)
                      }}</small>
                    </li>
                  </ul>
                  <p v-else class="muted">No recent active intervals.</p>
                </section>
                <section
                  class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                >
                  <div class="tracker-entry">
                    <h2>{{ basis === "estimated" ? "Estimated active time" : "Confirmed active time" }}</h2>
                    <small>Last 7 days</small>
                  </div>
                  <template v-if="dailyRows.length"
                    ><div class="tracker-period-chart">
                      <div
                        v-for="d in dailyRows"
                        :key="d.day"
                        class="tracker-period-chart-row"
                      >
                        <small>{{
                          displayDay(d.day, {
                            weekday: "short",
                            day: "numeric",
                            month: "short",
                          })
                        }}</small>
                        <div class="tracker-distribution-track">
                          <span class="digital-confirmed-fill" :style="{ width: percent(d.unique, d.calendarEnd - d.start) + '%' }" />
                          <span v-if="basis === 'estimated'" class="digital-inferred-fill" :style="{ width: percent(Math.max(0, uniqueTime(d) - d.unique), d.calendarEnd - d.start) + '%' }" />
                        </div>
                        <strong>{{
                          d.deviceTime || d.afk || d.unknown
                            ? compactDuration(uniqueTime(d))
                            : "—"
                        }}</strong>
                      </div>
                    </div></template
                  >
                  <p v-else class="muted">Weekly data unavailable.</p>
                </section>
                <section
                  class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                >
                  <h2>Device comparison &amp; coverage</h2>
                  <p v-if="!report.deviceStats?.length" class="muted">
                    No devices in this selection.
                  </p>
                  <ul v-else class="tracker-distribution-list">
                    <li v-for="d in report.deviceStats" :key="d.id">
                      <div class="tracker-entry">
                        <strong>{{ d.label }}</strong
                        ><strong>{{ duration(deviceActive(d)) }}</strong>
                      </div>
                      <div
                        class="tracker-distribution-track"
                        aria-hidden="true"
                      >
                        <span
                          :style="{
                            width:
                              percent(
                                d.active,
                                d.active + d.afk + d.ambiguous + d.unobserved,
                              ) + '%',
                            background: '#79a98f',
                          }"
                        /><span
                          :style="{
                            width:
                              percent(
                                d.afk,
                                d.active + d.afk + d.ambiguous + d.unobserved,
                              ) + '%',
                            background: '#88919f',
                          }"
                        /><span class="digital-inferred-fill" :style="{ width: percent(deviceInferred(d), d.active + d.afk + d.ambiguous + d.unobserved) + '%' }" />
                        <span class="digital-unresolved-fill" :style="{ width: percent(deviceUnresolved(d), d.active + d.afk + d.ambiguous + d.unobserved) + '%' }" />
                      </div>
                      <small
                        >{{ Math.round(d.coverage * 100) }}% observed ·
                        {{ duration(d.afk) }} AFK ·
                        {{ duration(deviceInferred(d)) }} inferred ·
                        {{ duration(deviceUnresolved(d)) }} unresolved ·
                        {{ duration(d.unobserved) }} unobserved</small
                      >
                    </li>
                  </ul>
                  <small
                    >Unobserved time is unknown, not zero. Coverage is relative
                    to elapsed selected calendar time.</small
                  >
                </section>
              </div>
            </div>
            <template v-else>
              <section
                class="tracker-section tracker-panel dashboard-panel dashboard-inset"
              >
                <div class="digital-basis-row">
                    <div class="tracker-segment" role="group" aria-label="Activity basis">
                      <button type="button" :aria-pressed="basis === 'estimated'" @click="basis = 'estimated'">Estimated</button>
                      <button type="button" :aria-pressed="basis === 'confirmed'" @click="basis = 'confirmed'">Confirmed</button>
                    </div>
                  </div>
                  <dl class="tracker-history-stats tracker-today-stats digital-stats">
                    <div>
                      <dt>{{ basis === 'estimated' ? 'Estimated active time' : 'Confirmed active time' }}</dt>
                      <dd :title="duration(uniqueTime(report))">{{ report.hasObservations ? compactDuration(uniqueTime(report)) : "—" }}</dd>
                    </div>
                    <div>
                      <dt>{{ basis === 'estimated' ? 'Estimated device time' : 'Confirmed device time' }}</dt>
                      <dd :title="duration(summedTime(report))">{{ report.hasObservations ? compactDuration(summedTime(report)) : "—" }}</dd>
                    </div>
                    <div>
                      <dt>Confirmed context switches</dt>
                      <dd>{{ report.hasObservations ? report.switches : "—" }}</dd>
                    </div>
                  </dl>
                  <div v-if="report.hasObservations" class="digital-evidence">
                    <div class="tracker-distribution-track digital-evidence-track" aria-hidden="true">
                      <span class="digital-confirmed-fill" :style="{ width: percent(report.deviceTime, report.deviceTime + report.unknown) + '%' }" />
                      <span class="digital-inferred-fill" :style="{ width: percent(inferredTime(report), report.deviceTime + report.unknown) + '%' }" />
                      <span class="digital-unresolved-fill" :style="{ width: percent(unresolvedTime(report), report.deviceTime + report.unknown) + '%' }" />
                    </div>
                    <dl class="digital-evidence-values" aria-label="Activity evidence (device sum)">
                      <div><dt><i class="active-dot" />Confirmed</dt><dd>{{ duration(report.deviceTime) }}</dd></div>
                      <div><dt><i class="inferred-dot" />Inferred</dt><dd>{{ duration(inferredTime(report)) }}</dd></div>
                      <div><dt><i class="ambiguous-dot" />Unresolved</dt><dd>{{ duration(unresolvedTime(report)) }}</dd></div>
                    </dl>
                    <small>Evidence breakdown sums devices; active time counts overlapping devices only once.</small>
                  </div>
                <template v-if="singleDay"
                  ><div class="digital-timeline">
                    <div class="tracker-entry">
                      <h2>Device timeline</h2>
                      <small>{{ report.timezone }}</small>
                    </div>
                    <div class="digital-axis">
                      <span>{{ clock(report.start) }}</span
                      ><span>{{
                        clock(
                          report.start +
                            (report.calendarEnd - report.start) / 2,
                        )
                      }}</span
                      ><span>{{ clock(report.calendarEnd) }}</span>
                    </div>
                    <div
                      v-for="lane in lanes"
                      :key="lane.device.id"
                      class="digital-lane"
                    >
                      <small>{{ lane.device.label }}</small>
                      <div class="digital-track">
                        <div
                          class="digital-future"
                          :style="{
                            left:
                              percent(
                                report.end - report.start,
                                report.calendarEnd - report.start,
                              ) + '%',
                          }"
                          aria-hidden="true"
                        ></div>
                        <button
                          v-for="(span, i) in lane.spans"
                          :key="i"
                          type="button"
                          class="digital-segment"
                          :data-state="span.inferred ? 'inferred' : span.state"
                          :style="position(span)"
                          :title="spanLabel(span)"
                          :aria-label="spanLabel(span)"
                          @click="selectedSpan = span"
                        ></button>
                      </div>
                      <small v-if="!lane.spans.length">No observations</small>
                    </div>
                    <div class="digital-legend">
                      <small><i class="active-dot" />Active</small
                      ><small><i class="afk-dot" />AFK</small
                      ><small><i class="inferred-dot" />Inferred active</small
                      ><small><i class="ambiguous-dot" />Uncertain</small
                      ><small><i class="unknown-dot" />Unobserved</small>
                    </div>
                    <small v-if="report.lanesTruncated"
                      >Timeline display is capped; totals use the full bounded
                      result.</small
                    >
                    <p v-if="selectedSpan" class="digital-detail">
                      {{ deviceName(selectedSpan.device) }} ·
                      {{ spanLabel(selectedSpan) }} ·
                      {{ duration(selectedSpan.end - selectedSpan.start) }}
                    </p>
                  </div></template
                ><template v-else
                  ><h2>Daily active time</h2>
                  <div class="tracker-period-chart">
                    <div
                      v-for="d in dailyRows"
                      :key="d.day"
                      class="tracker-period-chart-row"
                    >
                      <small>{{
                        displayDay(d.day, {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                        })
                      }}</small>
                      <div class="tracker-distribution-track">
                        <span class="digital-confirmed-fill" :style="{ width: percent(d.unique, d.calendarEnd - d.start) + '%' }" />
                          <span v-if="basis === 'estimated'" class="digital-inferred-fill" :style="{ width: percent(Math.max(0, uniqueTime(d) - d.unique), d.calendarEnd - d.start) + '%' }" />
                      </div>
                      <strong>{{
                        d.deviceTime || d.afk || d.unknown
                          ? compactDuration(uniqueTime(d))
                          : "—"
                      }}</strong>
                    </div>
                  </div></template
                ><small
                  >Confirmed activity requires observed not-AFK time and foreground evidence. Estimated activity also includes reconstructed intervals; overlapping devices count only once.</small
                >
              </section>
              <div
                class="dashboard-panels tracker-columns digital-history-layout"
              >
                <section
                  v-if="singleDay"
                  class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                >
                  <div class="tracker-entry">
                    <h2>Timeline</h2>
                    <small>Newest first</small>
                  </div>
                  <details class="digital-timeline-filters">
                    <summary>Timeline filters</summary>
                    <div class="tracker-form">
                      <label
                        >Application<select
                          v-model="historyApp"
                          aria-label="Application"
                        >
                          <option value="">All applications</option>
                          <option
                            v-for="name in historyApps"
                            :key="name"
                            :value="name"
                          >
                            {{ name }}
                          </option>
                        </select></label
                      >
                      <label
                        >Domain<select
                          v-model="historyDomain"
                          aria-label="Domain"
                        >
                          <option value="">All domains</option>
                          <option
                            v-for="name in historyDomains"
                            :key="name"
                            :value="name"
                          >
                            {{ name }}
                          </option>
                        </select></label
                      >
                      <label
                        >Category<select
                          v-model="historyCategory"
                          aria-label="Category"
                        >
                          <option value="">All categories</option>
                          <option
                            v-for="name in historyCategories"
                            :key="name"
                            :value="name"
                          >
                            {{ name }}
                          </option>
                        </select></label
                      >
                      <label class="tracker-check"
                        ><input
                          v-model="showShortAmbiguous"
                          type="checkbox"
                        />Show short uncertain intervals</label
                      >
                      <button
                        type="button"
                        @click="
                          historyApp = '';
                          historyDomain = '';
                          historyCategory = '';
                          showShortAmbiguous = false;
                        "
                      >
                        Reset timeline filters
                      </button>
                    </div>
                  </details>
                  <small v-if="!showShortAmbiguous"
                    >Uncertain intervals under 1 min (except inferred) are hidden from this list
                    only.</small
                  >
                  <p v-if="!historyRows.length" class="muted">
                    No matching observations in this range.
                  </p>
                  <div
                    v-for="hour in historyGroups"
                    :key="hour.key"
                    class="digital-hour"
                  >
                    <div class="tracker-entry">
                      <strong>{{ hour.label }}</strong
                      ><small
                        >{{ duration(hour.active) }} confirmed<template v-if="hour.inferred"> · {{ duration(hour.inferred) }} inferred</template> · entries starting
                        this hour</small
                      >
                    </div>
                    <ol class="tracker-history-timeline">
                      <li
                        v-for="span in hour.spans"
                        :key="span.device + ':' + span.start"
                      >
                        <small class="tracker-history-time">{{
                          clock(span.start)
                        }}</small
                        ><span class="tracker-history-icon"
                          ><AppIcon
                            :name="
                              span.state === 'active'
                                ? 'activity'
                                : span.state === 'afk'
                                  ? 'clock'
                                  : 'history'
                            "
                            :size="19"
                        /></span>
                        <div class="tracker-history-event">
                          <button
                            v-if="
                              span.state !== 'afk' && (span.domain || span.app)
                            "
                            type="button"
                            class="digital-category-trigger"
                            :aria-label="
                              'Categorize ' + (span.domain || span.app)
                            "
                            aria-haspopup="dialog"
                            @click="categorizeSpan(span)"
                          >
                            <strong>{{
                              span.domain || span.app
                            }}</strong></button
                          ><strong v-else>{{
                            span.state === "active"
                              ? "Activity"
                              : span.state === "afk"
                                ? "AFK"
                                : uncertaintyLabel(span)
                           }}</strong
                          ><small
                            >{{ deviceName(span.device) }} ·
                            {{ duration(span.end - span.start) }} ·
                            {{ clock(span.end) }}</small
                          ><small v-if="span.state === 'unknown' && span.app">{{ uncertaintyLabel(span) }}</small>
                           <small v-if="observedIdentity(span)">{{ categoryFor(span.app, span.domain) }}</small>
                        </div>
                      </li>
                    </ol>
                  </div>
                  <button
                    v-if="historyRows.length > historyLimit"
                    type="button"
                    @click="historyLimit += 80"
                  >
                    Load more timeline entries
                  </button>
                </section>
                <div class="dashboard-stack tracker-column">
                  <section
                    class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                  >
                    <div
                      class="tracker-analysis-block"
                      role="region"
                      aria-label="Time distribution"
                    >
                      <div class="tracker-entry">
                        <h2>Time distribution</h2>
                        <div
                          class="tracker-segment"
                          role="group"
                          aria-label="Group time by"
                        >
                          <button
                            v-for="mode in [
                              'Category',
                              'App',
                              'Domain',
                            ] as const"
                            :key="mode"
                            :aria-pressed="group === mode"
                            type="button"
                            @click="group = mode"
                          >
                            {{ mode }}
                          </button>
                        </div>
                      </div>
                      <p v-if="!ranks.length" class="muted">
                        {{ basis === "confirmed" ? "No confirmed active data." : "No estimated active data." }}
                      </p>
                      <ul v-else class="tracker-distribution-list">
                        <li v-for="item in ranks.slice(0, 15)" :key="item.name">
                          <div class="tracker-entry">
                            <button
                              v-if="group !== 'Category'"
                              type="button"
                              class="digital-category-trigger tracker-distribution-label"
                              :aria-label="'Categorize ' + item.name"
                              aria-haspopup="dialog"
                              @click="
                                openCategory(
                                  group === 'App' ? 'app' : 'domain',
                                  item.name,
                                )
                              "
                            >
                              <i
                                class="digital-rank-dot"
                                :style="{ background: rankColor(item.name) }"
                              />{{ item.name }}
                              <small>· Category</small></button
                            ><span v-else class="tracker-distribution-label"
                              ><i
                                class="digital-rank-dot"
                                :style="{ background: rankColor(item.name) }"
                              />{{ item.name }}</span
                            ><strong>{{ duration(item.milliseconds) }}</strong>
                          </div>
                          <div
                            class="tracker-distribution-track"
                            aria-hidden="true"
                          >
                            <span
                              :style="{
                                width:
                                  percent(
                                    item.milliseconds,
                                    summedTime(report),
                                  ) + '%',
                                background: rankColor(item.name),
                              }"
                            />
                          </div>
                        </li>
                      </ul>
                      <small
                        >Share of {{ basis }} active device time. Domains enrich application time rather than adding to it. Select App or Domain to assign a category.</small
                      >
                    </div>
                    <dl class="tracker-metrics">
                      <div>
                        <dt>AFK (device sum)</dt>
                        <dd>{{ duration(report.afk) }}</dd>
                      </div>
                      <div v-if="report.foregroundDeviceTime !== undefined">
                         <dt>Observed foreground (includes AFK)</dt>
                         <dd>{{ duration(report.foregroundDeviceTime) }}</dd>
                      </div>
                      <div>
                        <dt>Confirmed active stretches</dt>
                        <dd>{{ report.sessions }}</dd>
                      </div>
                    </dl>
                  </section>
                  <section
                    class="tracker-section tracker-panel dashboard-panel dashboard-inset"
                  >
                    <h2>Device comparison &amp; coverage</h2>
                    <p v-if="!report.deviceStats?.length" class="muted">
                      No devices in this selection.
                    </p>
                    <ul v-else class="tracker-distribution-list">
                      <li v-for="d in report.deviceStats" :key="d.id">
                        <div class="tracker-entry">
                          <strong>{{ d.label }}</strong
                          ><strong>{{ duration(deviceActive(d)) }}</strong>
                        </div>
                        <div
                          class="tracker-distribution-track"
                          aria-hidden="true"
                        >
                          <span
                            :style="{
                              width:
                                percent(
                                  d.active,
                                  d.active + d.afk + d.ambiguous + d.unobserved,
                                ) + '%',
                              background: '#79a98f',
                            }"
                          /><span
                            :style="{
                              width:
                                percent(
                                  d.afk,
                                  d.active + d.afk + d.ambiguous + d.unobserved,
                                ) + '%',
                              background: '#88919f',
                            }"
                          /><span class="digital-inferred-fill" :style="{ width: percent(deviceInferred(d), d.active + d.afk + d.ambiguous + d.unobserved) + '%' }" />
                        <span class="digital-unresolved-fill" :style="{ width: percent(deviceUnresolved(d), d.active + d.afk + d.ambiguous + d.unobserved) + '%' }" />
                        </div>
                        <small
                          >{{ Math.round(d.coverage * 100) }}% observed ·
                          {{ duration(d.afk) }} AFK ·
                          {{ duration(deviceInferred(d)) }} inferred ·
                        {{ duration(deviceUnresolved(d)) }} unresolved ·
                          {{ duration(d.unobserved) }} unobserved</small
                        >
                      </li>
                    </ul>
                    <small
                      >Unobserved time is unknown, not zero. Coverage is
                      relative to elapsed selected calendar time.</small
                    >
                  </section>
                </div>
              </div>
              <div class="tracker-actions digital-data-actions">
                <a :href="exportHref" download
                  >Export selected range (all devices)</a
                ><button
                  type="button"
                  class="danger"
                  :disabled="busy"
                  @click="erase"
                >
                  Delete selected range
                </button>
              </div>
            </template>
          </template>
        </template>
        <template v-else-if="!pairCode">
          <div :class="settingsSection ? 'dashboard-stack' : 'dashboard-panels tracker-columns digital-settings-layout'">
            <div v-if="showSettingsSection('devices')" class="dashboard-stack tracker-column">
              <section
                class="tracker-section tracker-panel dashboard-panel dashboard-inset"
              >
                <div class="tracker-entry">
                  <h2>Connect a computer</h2>
                  <AppIcon name="integrations" :size="19" />
                </div>
                <p>
                  Install the Windows client to select local ActivityWatch
                  sources and review a sanitized preview before pairing.
                </p>
                <a
                  class="digital-download"
                  :href="downloadHref"
                  download="DachoActivitySetup.exe"
                  >Download Client for this Device</a
                >
              </section>
              <section
                class="tracker-section tracker-panel dashboard-panel dashboard-inset"
              >
                <h2>Devices</h2>
                <div v-if="issued" class="digital-issued">
                  <strong>One-time replacement token</strong>
                  <p>
                    Use Rotate token in the Windows client to apply it to the
                    existing device.
                  </p>
                  <input
                    :value="issued.token"
                    readonly
                    aria-label="Device token"
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <div class="tracker-actions">
                    <button @click="copy">Copy token</button
                    ><button @click="issued = undefined">Hide token</button>
                  </div>
                </div>
                <p v-if="!activeDevices.length" class="muted">
                  No active devices.
                </p>
                <div
                  v-for="d in settingsDevices"
                  :key="d.id"
                  class="digital-device"
                  :class="{ 'digital-disconnected': d.revokedAt }"
                >
                  <div class="tracker-spotted">
                    <AppIcon
                      name="digitalActivity"
                      :size="24"
                      class="tracker-place-icon"
                    />
                    <div>
                      <strong>{{ d.label }}</strong
                      ><small
                        >{{
                          d.revokedAt
                            ? "Disconnected"
                            : d.lastSuccessAt
                              ? "Last sync · " + date(d.lastSuccessAt)
                              : "Awaiting first sync"
                        }}
                        ·
                        {{
                          d.browserEnabled ? "Domains allowed" : "Apps only"
                        }}</small
                      ><small>Last contact · {{ date(d.lastContactAt) }}</small
                      ><small v-if="d.agentVersion"
                        >Bridge {{ d.agentVersion
                        }}<template v-if="d.sourceVersion">
                          · ActivityWatch {{ d.sourceVersion }}</template
                        ></small
                      >
                    </div>
                  </div>
                  <div v-if="!d.revokedAt" class="tracker-actions">
                    <button :disabled="busy" @click="browserPolicy(d)">
                      {{
                        d.browserEnabled ? "Disable domains" : "Allow domains"
                      }}</button
                    ><button :disabled="busy" @click="rotate(d)">Rotate</button
                    ><button :disabled="busy" class="danger" @click="revoke(d)">
                      Revoke
                    </button>
                  </div>
                </div>
                <button
                  v-if="revokedDevices.length"
                  type="button"
                  class="tracker-row digital-disconnected-toggle"
                  :aria-expanded="showRevoked"
                  @click="showRevoked = !showRevoked"
                >
                  <AppIcon
                    name="history"
                    :size="18"
                    class="tracker-row-icon"
                  /><span class="tracker-row-label"
                    >{{ showRevoked ? "Hide" : "Show" }} disconnected devices
                    ({{ revokedDevices.length }})</span
                  ><AppIcon name="right" :size="16" class="tracker-chevron" />
                </button>
              </section>
            </div>
            <div v-if="showSettingsSection('rules') || showSettingsSection('privacy')" class="dashboard-stack tracker-column">
              <section
                v-if="showSettingsSection('rules')"
                class="tracker-section tracker-panel dashboard-panel dashboard-inset"
              >
                <h2>Category rules</h2>
                <p class="muted">
                  Assign categories directly from activity or the App and Domain
                  rankings. Use these advanced rules for exceptions. Exact rules
                  take priority over suffix rules; first matching rule within
                  each group wins. Original sanitized events are unchanged.
                </p>
                <form
                  class="tracker-form digital-rules"
                  @submit.prevent="saveRules"
                >
                  <div
                    v-for="(rule, i) in ruleDraft"
                    :key="i"
                    class="digital-rule"
                  >
                    <label
                      >Match<select v-model="rule.kind">
                        <option value="app">Application</option>
                        <option value="domain">Exact domain</option>
                        <option value="domain_suffix">
                          Domain and subdomains
                        </option>
                      </select></label
                    >
                    <label
                      >Pattern<input
                        v-model.trim="rule.pattern"
                        maxlength="253"
                        required
                    /></label>
                    <label
                      >Category<input
                        v-model.trim="rule.category"
                        maxlength="50"
                        required
                    /></label>
                    <div class="tracker-actions">
                      <button
                        type="button"
                        :disabled="i === 0"
                        @click="moveRule(i, -1)"
                        :aria-label="'Move rule ' + (i + 1) + ' up'"
                      >
                        Up</button
                      ><button
                        type="button"
                        :disabled="i === ruleDraft.length - 1"
                        @click="moveRule(i, 1)"
                        :aria-label="'Move rule ' + (i + 1) + ' down'"
                      >
                        Down</button
                      ><button
                        type="button"
                        @click="ruleDraft.splice(i, 1)"
                        :aria-label="'Remove rule ' + (i + 1)"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                  <div class="tracker-actions">
                    <button
                      type="button"
                      :disabled="ruleDraft.length >= 100"
                      @click="addRule"
                    >
                      Add rule</button
                    ><button type="submit" :disabled="busy">Save rules</button>
                  </div>
                </form>
              </section>
              <section
                v-if="showSettingsSection('privacy')"
                class="tracker-section tracker-panel dashboard-panel dashboard-inset"
              >
                <h2>Data &amp; privacy</h2>
                <form class="tracker-form" @submit.prevent="save">
                  <label
                    >Remote retention (days)<input
                      v-model.number="retention"
                      type="number"
                      min="7"
                      max="365"
                      required
                  /></label>
                  <button :disabled="busy">Save settings</button>
                </form>
                <p class="muted">
                  Retention and deletion affect PostgreSQL only. ActivityWatch
                  and local queues are independent. Remote deletion prevents
                  replay of deleted UTC hours. Revoke a device to stop future
                  uploads; pause from its local bridge.
                </p>
              </section>
            </div>
          </div>
        </template>
      </template>
    </div>
  </component>
</template>
<style scoped>
.digital-page {
  min-width: 0;
}
.digital-page :is(h2, p, dl, dd, dt) {
  margin: 0;
}
.digital-page h2 {
  font-size: 1rem;
  font-weight: 550;
  letter-spacing: -0.015em;
}
.digital-page small {
  color: var(--muted);
  font-size: 0.79rem;
}
.digital-page :is(strong, small, p, a) {
  overflow-wrap: anywhere;
}
.digital-page .tracker-history-stats dd {
  font-size: clamp(1rem, 4.5vw, 1.4rem);
  line-height: 1.25;
}
.digital-page .tracker-history-stats dt {
  font-size: 0.79rem;
}
.digital-page .tracker-metrics {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.digital-overview-layout,
.digital-history-layout,
.digital-settings-layout {
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
}
.digital-history-layout:has(> .tracker-column:only-child) {
  grid-template-columns: minmax(0, 1fr);
}
.digital-history-content {
  gap: 12px;
}
.digital-history-controls {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: center;
}
.digital-history-controls > :not(.tracker-date-nav, .tracker-period) {
  grid-column: 1/-1;
}
.digital-timeline {
  display: grid;
  gap: 7px;
  min-width: 0;
}
.digital-axis {
  display: flex;
  justify-content: space-between;
  font-size: 0.79rem;
  color: var(--muted);
}
.digital-lane {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.digital-track {
  position: relative;
  height: 19px;
  background: var(--line);
  border-radius: 30px;
  overflow: hidden;
}
.digital-segment {
  position: absolute;
  height: 100%;
  min-width: 1px;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: #79a98f;
}
.digital-segment[data-state="afk"] {
  background: #88919f;
}
.digital-segment[data-state="inferred"], .inferred-dot {
  background: #9ab7ad;
}
.digital-basis-row {
  display: flex;
  justify-content: flex-end;
  min-width: 0;
}
.digital-evidence {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.digital-evidence-track { height: 7px; }
.digital-confirmed-fill { background: #79a98f; }
.digital-inferred-fill { background: #9ab7ad; }
.digital-unresolved-fill { background: #b69156; }
.digital-evidence-values {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}
.digital-evidence-values dt { color: var(--muted); font-size: .75rem; }
.digital-evidence-values dd { margin: 4px 0 0; font-weight: 600; font-variant-numeric: tabular-nums; }
.digital-evidence-values i { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-inline-end: 4px; }
@media (max-width: 360px) {
  .digital-evidence-values { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.digital-segment[data-state="unknown"] {
  background: #b69156;
}
.digital-segment:focus-visible {
  outline: 2px solid var(--text);
  outline-offset: -2px;
  z-index: 2;
}
.digital-future {
  position: absolute;
  inset-block: 0;
  right: 0;
  background: var(--bg);
  box-shadow: inset 0 0 0 1px var(--line);
  border-radius: 0 30px 30px 0;
  pointer-events: none;
}
.digital-legend {
  display: flex;
  gap: 6px 12px;
  flex-wrap: wrap;
}
.digital-legend i,
.digital-rank-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  flex: 0 0 8px;
  border-radius: 50%;
  vertical-align: 1px;
  margin-inline-end: 4px;
}
.active-dot {
  background: #79a98f;
}
.afk-dot {
  background: #88919f;
}
.ambiguous-dot {
  background: #b69156;
}
.unknown-dot {
  background: var(--line);
}
.digital-detail,
.digital-issued {
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 9px;
  overflow-wrap: anywhere;
}
.digital-issued input {
  width: 100%;
  min-width: 0;
}
.digital-device {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  border-top: 1px solid var(--line);
  padding: 12px 0;
  flex-wrap: wrap;
}
.digital-device small {
  display: block;
}
.digital-disconnected {
  opacity: 0.7;
}
.digital-page .digital-disconnected-toggle {
  width: 100%;
  font-size: 0.84rem;
  color: var(--muted);
}
.digital-disconnected-toggle[aria-expanded="true"] .tracker-chevron {
  transform: rotate(90deg);
}
.digital-category-trigger {
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  padding: 0;
  min-height: 0;
  min-width: 0;
  overflow-wrap: anywhere;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.digital-timeline-filters summary {
  cursor: pointer;
  color: var(--muted);
  font-size: 0.84rem;
}
.digital-timeline-filters .tracker-form {
  padding-top: 10px;
}
.digital-hour {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.digital-hour > .tracker-entry {
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
  align-items: flex-start;
}
.digital-hour > .tracker-entry small {
  text-align: right;
}
.digital-rule {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 8px;
  align-items: end;
  border-top: 1px solid var(--line);
  padding: 10px 0;
}
.digital-rule :is(input, select) {
  width: 100%;
  min-width: 0;
}
.digital-download {
  justify-self: start;
  width: fit-content;
}
.pair-code {
  font-family: monospace;
  letter-spacing: 0.08em;
}
.digital-data-actions {
  justify-content: space-between;
}
@media (max-width: 999px) {
  .digital-overview-layout,
  .digital-history-layout,
  .digital-settings-layout,
  .digital-history-controls {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 359px) {
  .digital-page .tracker-history-stats dd {
    font-size: 0.95rem;
  }
  .digital-page .tracker-history-stats dt {
    font-size: 0.73rem;
  }
}
</style>
