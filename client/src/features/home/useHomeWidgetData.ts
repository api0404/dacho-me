import { shiftDay } from "../../shared/calendar.ts";
import { errorMessage } from "../../shared/errorMessage.ts";
import { reactive, ref, watch, type Ref } from "vue";
import { apiJson } from "../../shared/api";
import { appUser, loadAccess } from "../../shared/mobile/access";
import { signInUrl } from "../../shared/session";
import { useRecordRefresh } from "../../shared/useRecordRefresh";
import {
  readSaved,
  payload,
  type QueryResult,
  type DiscoveryResult,
} from "../analytics/model";
import type {
  Analysis as PlacesAnalysis,
  Config as PlacesConfig,
} from "../places/model";
import type { Entry as JournalEntry } from "../journal/model";
import type { Overview as GoalOverview } from "../goals/model";
import type { BodyRow } from "../weight/bodyModel";
import {
  today,
  type Day,
  type Food,
  type Goals,
  type Summary,
} from "../nutrition/types";
import type { Measurement, WeightSettings } from "../weight/model";
import type { ActivityHistory } from "../activity/model";
import type { SleepOverview } from "../activity/sleep";
import type { Analytics } from "../training/model";
import { homeDiscoveryRange } from "./model";
import { homeReadSourceKeys, type homeReadNeeds } from "./layout";
import type { HomeExtraData, DigitalReport } from "./widgetModels";

export function useHomeWidgetData(
  day: Ref<string>,
  options: {
    readNeeds: () => ReturnType<typeof homeReadNeeds>;
    showScreenTime: () => boolean;
    isActive: () => boolean;
    beforeRefresh: () => void;
  },
) {
  const nutrition = ref<Day>();
  const nutritionHistory = ref<Summary[]>([]);
  const goals = ref<Goals>();
  const measurements = ref<Measurement[]>();
  const weightSettings = ref<WeightSettings>();
  const activity = ref<ActivityHistory>();
  const training = ref<Analytics>();
  const extras = ref<HomeExtraData>({});
  const savedQueries = ref<ReturnType<typeof readSaved>>([]);
  const loading = reactive<Record<string, boolean>>({});
  // Keep a valid snapshot during refresh; a failed refresh invalidates the rule source.
  const sourceReady = reactive<Record<string, boolean>>({});
  let insightCacheKey = "",
    insightLoadedAt = 0;
  const errors = reactive<Record<string, string>>({});
  let revision = 0,
    reading = false;
  const refresh = useRecordRefresh({
    domains: [
      "nutrition",
      "weight",
      "training",
      "activity",
      "goals",
      "journal",
    ],
    isActive: options.isActive,
    canRefresh: () => !reading,
    load,
    beforeRefresh: options.beforeRefresh,
  });

  let readSignature = "";

  function readPlanChanged(signature: string) {
    if (
      readSignature &&
      signature !== readSignature &&
      options.isActive() &&
      !reading
    )
      void load();
  }

  function retrySources(keys: readonly string[]) {
    return reading ? load() : loadSources(keys);
  }

  watch(
    () => appUser.value?.id,
    () => {
      extras.value = {};
      for (const key of Object.keys(errors)) errors[key] = "";
      for (const key of Object.keys(sourceReady)) sourceReady[key] = false;
      insightCacheKey = "";
      insightLoadedAt = 0;
      savedQueries.value = [];
      nutrition.value = undefined;
      nutritionHistory.value = [];
      goals.value = undefined;
      measurements.value = undefined;
      weightSettings.value = undefined;
      training.value = undefined;
      activity.value = undefined;
    },
  );
  async function load() {
    return loadSources();
  }
  async function loadSources(only?: readonly string[]) {
    reading = true;
    const version = ++revision,
      selectedDay = day.value,
      freshnessVersion = refresh.freshness.capture();
    try {
      await loadAccess();
    } catch {
      if (version === revision) {
        errors.connection =
          "Could not check your session. Reconnect and retry.";
        reading = false;
      }
      return;
    }
    if (version !== revision) return;
    errors.connection = "";
    if (!appUser.value) {
      location.replace(signInUrl(true));
      return;
    }
    savedQueries.value = readSaved(localStorage, appUser.value.id);
    const needs = options.readNeeds();
    const signature = JSON.stringify(needs);
    // A changed layout needs a full read even when the user requested a scoped retry.
    if (only && signature !== readSignature) only = undefined;
    readSignature = signature;
    const planned = new Set(homeReadSourceKeys(needs));
    for (const key of Object.keys(loading)) loading[key] = false;
    for (const key of Object.keys(errors))
      if (key !== "connection" && !planned.has(key)) errors[key] = "";
    if (!planned.has("insight")) {
      insightCacheKey = "";
      insightLoadedAt = 0;
    }
    async function card(key: string, read: () => Promise<() => void>) {
      if (only && !only.includes(key)) return;
      loading[key] = true;
      errors[key] = "";
      try {
        const apply = await read();
        if (version === revision) {
          apply();
          sourceReady[key] = true;
        }
      } catch (cause) {
        if (version === revision) {
          sourceReady[key] = false;
          errors[key] = errorMessage(cause, "Could not refresh this summary.");
        }
      } finally {
        if (version === revision) {
          loading[key] = false;
          if (key === "insight") {
            insightCacheKey = selectedDay;
            insightLoadedAt = Date.now();
          }
        }
      }
    }
    await Promise.all([
      needs.nutritionDay
        ? card("nutrition", async () => {
            const [log, targets] = await Promise.all([
              apiJson<Day>("/nutrition/day?date=" + selectedDay),
              apiJson<Goals>("/nutrition/goals"),
            ]);
            return () => {
              nutrition.value = log;
              goals.value = targets;
            };
          })
        : Promise.resolve(),
      needs.nutritionSettings && !needs.nutritionDay
        ? card("nutritionSettings", async () => {
            const targets = await apiJson<Goals>("/nutrition/goals");
            return () => {
              goals.value = targets;
            };
          })
        : Promise.resolve(),
      needs.sync
        ? card("sync", async () => {
            const data = await apiJson<NonNullable<HomeExtraData["sync"]>>(
              "/digital-activity/config",
              { cache: "no-store" },
            );
            return () => {
              extras.value.sync = data;
            };
          })
        : Promise.resolve(),
      needs.placesCoverage
        ? card("placesCoverage", async () => {
            const report = await apiJson<PlacesAnalysis>(
              "/places/history?from=" +
                shiftDay(selectedDay, -6) +
                "&to=" +
                selectedDay,
              { cache: "no-store" },
            );
            const days = report.periods.daily
              .filter((d) => d.known + d.movement + (d.unclassified ?? 0) > 0)
              .map((d) => d.day);
            return () => {
              extras.value.placesCoverage = days;
            };
          })
        : Promise.resolve(),
      needs.digitalCoverage
        ? card("digitalCoverage", async () => {
            const report = await apiJson<DigitalReport>(
              "/digital-activity/overview?from=" +
                shiftDay(selectedDay, -6) +
                "&to=" +
                selectedDay,
              { cache: "no-store" },
            );
            const days = (report.daily ?? [])
              .filter((d) => (d.estimatedUnique ?? d.unique) > 0 || d.afk > 0)
              .map((d) => d.day);
            return () => {
              extras.value.digitalCoverage = days;
            };
          })
        : Promise.resolve(),
      needs.journalCoverage
        ? card("journalCoverage", async () => {
            const data = await apiJson<{ items: JournalEntry[] }>(
              "/journal/entries?start=" +
                shiftDay(selectedDay, -6) +
                "&end=" +
                selectedDay +
                "&limit=30",
              { cache: "no-store" },
            );
            return () => {
              extras.value.journalCoverage = data.items.map(
                (e) => e.effectiveDay,
              );
            };
          })
        : Promise.resolve(),
      needs.sleep
        ? card("sleep", async () => {
            const data = await apiJson<SleepOverview>("/activity/sleep", {
              cache: "no-store",
            });
            return () => {
              extras.value.sleep = data;
            };
          })
        : Promise.resolve(),
      needs.body
        ? card("body", async () => {
            const data = await apiJson<{ fields: string[]; rows: BodyRow[] }>(
              "/weight/body/readings",
            );
            return () => {
              extras.value.body = data;
            };
          })
        : Promise.resolve(),
      needs.foods
        ? card("foods", async () => {
            const data = await apiJson<{ foods: Food[] }>("/nutrition/foods");
            return () => {
              extras.value.foods = data.foods;
            };
          })
        : Promise.resolve(),
      needs.places
        ? card("places", async () => {
            const [report, config] = await Promise.all([
              apiJson<PlacesAnalysis>(
                "/places/history?from=" + selectedDay + "&to=" + selectedDay,
                { cache: "no-store" },
              ),
              apiJson<PlacesConfig>("/places/config", { cache: "no-store" }),
            ]);
            return () => {
              extras.value.places = { report, zones: config.zones };
            };
          })
        : Promise.resolve(),
      needs.digital
        ? card("digital", async () => {
            const [data, previous] = await Promise.all([
              apiJson<DigitalReport>(
                "/digital-activity/overview?from=" +
                  selectedDay +
                  "&to=" +
                  selectedDay,
                { cache: "no-store" },
              ),
              options.showScreenTime()
                ? apiJson<DigitalReport>(
                    "/digital-activity/overview?from=" +
                      shiftDay(selectedDay, -7) +
                      "&to=" +
                      shiftDay(selectedDay, -1),
                    { cache: "no-store" },
                  ).catch(() => undefined)
                : Promise.resolve(undefined),
            ]);
            return () => {
              extras.value.digital = {
                ...data,
                previousDaily: previous?.daily,
              };
            };
          })
        : Promise.resolve(),
      needs.journal
        ? card("journal", async () => {
            const data = await apiJson<{ items: JournalEntry[] }>(
              "/journal/entries?end=" + selectedDay + "&limit=10",
              { cache: "no-store" },
            );
            return () => {
              extras.value.journal = data.items;
            };
          })
        : Promise.resolve(),
      needs.milestones
        ? card("milestones", async () => {
            const data = await apiJson<GoalOverview>("/goals/overview", {
              cache: "no-store",
            });
            return () => {
              extras.value.milestones = data;
            };
          })
        : Promise.resolve(),
      needs.insight &&
      (only?.includes("insight") ||
        insightCacheKey !== selectedDay ||
        Date.now() - insightLoadedAt >= 300000)
        ? card("insight", async () => {
            const data = await apiJson<DiscoveryResult>("/analytics/discover", {
              method: "POST",
              body: JSON.stringify({
                range: homeDiscoveryRange(selectedDay, today()),
                limit: 3,
              }),
              cache: "no-store",
            });
            return () => {
              extras.value.insight = data;
            };
          })
        : Promise.resolve(),
      needs.savedMetricIds.length
        ? card("savedMetrics", async () => {
            const definitions = savedQueries.value.filter(
              (q) =>
                needs.savedMetricIds.includes(q.id) &&
                q.draft.mode === "query" &&
                !q.draft.second &&
                !q.draft.groupBy,
            );
            const results = await Promise.all(
              definitions.map(async (q) => {
                try {
                  const first = await apiJson<QueryResult>("/analytics/query", {
                    method: "POST",
                    body: JSON.stringify(payload(q.draft)),
                    cache: "no-store",
                  });
                  // Fetch the final page for the latest observed point of the saved range.
                  const offset = Math.max(0, first.total - 50);
                  const data =
                    offset > 0
                      ? await apiJson<QueryResult>("/analytics/query", {
                          method: "POST",
                          body: JSON.stringify(payload(q.draft, offset)),
                          cache: "no-store",
                        })
                      : first;
                  return [q.id, data] as const;
                } catch {
                  return [q.id, null] as const;
                }
              }),
            );
            return () => {
              extras.value.savedMetrics = Object.fromEntries(results);
            };
          })
        : Promise.resolve(),
      needs.nutritionHistory
        ? card("weeks", async () => {
            const data = await apiJson<{ days: Summary[] }>(
              "/nutrition/history?days=98",
            );
            return () => {
              nutritionHistory.value = data.days ?? [];
            };
          })
        : Promise.resolve(),
      needs.weightSettings
        ? card("weight", async () => {
            const config = await apiJson<WeightSettings>("/weight/settings");
            if (!needs.weightHistory)
              return () => {
                weightSettings.value = config;
                measurements.value = undefined;
              };
            const log = await apiJson<{ measurements: Measurement[] }>(
              "/weight/measurements",
            );
            return () => {
              weightSettings.value = config;
              measurements.value = log.measurements;
            };
          })
        : Promise.resolve(),
      needs.training
        ? card("training", async () => {
            const data = await apiJson<Analytics>("/training/analytics");
            return () => {
              training.value = data;
            };
          })
        : Promise.resolve(),
      needs.activityHistory
        ? card("activity", async () => {
            const days = Math.min(
              365,
              Math.max(
                98,
                Math.ceil(
                  (Date.parse(today()) - Date.parse(selectedDay)) / 86400000,
                ) + 8,
              ),
            );
            const data = await apiJson<ActivityHistory>(
              "/activity/history?days=" + days,
            );
            return () => {
              activity.value = data;
            };
          })
        : Promise.resolve(),
    ]);
    if (version === revision) {
      reading = false;
      if (
        options.isActive() &&
        JSON.stringify(options.readNeeds()) !== readSignature
      ) {
        void load();
        return;
      }
      if (!only) refresh.freshness.markFresh(freshnessVersion);
    }
  }

  watch(day, (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today()) return;
    nutrition.value = undefined;
    insightCacheKey = "";
    insightLoadedAt = 0;
    errors.insight = "";
    for (const key of [
      "nutrition",
      "places",
      "digital",
      "journal",
      "insight",
      "placesCoverage",
      "digitalCoverage",
      "journalCoverage",
    ])
      sourceReady[key] = false;
    extras.value = {
      ...extras.value,
      places: undefined,
      digital: undefined,
      journal: undefined,
      insight: undefined,
      placesCoverage: undefined,
      digitalCoverage: undefined,
      journalCoverage: undefined,
    };
    void load();
  });

  return {
    nutrition,
    nutritionHistory,
    goals,
    measurements,
    weightSettings,
    activity,
    training,
    extras,
    savedQueries,
    loading,
    sourceReady,
    errors,
    load,
    readPlanChanged,
    retrySources,
  };
}
