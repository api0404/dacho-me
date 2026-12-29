import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { readPlaces } from "../places/analytics.js";
import { zonesFor } from "../places/store.js";
import {
  overview as digitalOverview,
  summarize,
  type Span,
} from "../digital-activity/analytics.js";
import {
  rules,
  settings as digitalSettings,
} from "../digital-activity/store.js";
import type { Scope } from "./oauth.js";
import {
  pageInput,
  pageOf,
  readHints,
  security,
  type RunTool,
} from "./tool-contract.js";

const range = { from: z.iso.date(), to: z.iso.date() };
const dayMs = 86_400_000;

function bounded(input: { from: string; to: string }, maxDays: number) {
  const days = (Date.parse(input.to) - Date.parse(input.from)) / dayMs;
  if (!Number.isFinite(days) || days < 0 || days >= maxDays)
    throw new HttpError(
      400,
      `Choose an inclusive date range of up to ${maxDays} days.`,
    );
}

const stamp = (value: number) => new Date(value).toISOString();
const interval = (value: { start: number; end: number }) => ({
  start: stamp(value.start),
  end: stamp(value.end),
  durationMilliseconds: value.end - value.start,
});
const reconstructed = (visit: {
  reconstructed: { start: number; end: number }[];
}) => visit.reconstructed.reduce((sum, item) => sum + item.end - item.start, 0);

// Union only identical activity labels. Different applications may overlap
// across devices; durations of these rows are not additive unique time.
export function activityTimeline(spans: Span[]) {
  const groups = new Map<string, Omit<Span, "device">[]>();
  for (const { start, end, state, app, domain, reason, inferred } of spans) {
    const safeApp =
      state !== "afk" && (state === "active" || reason) ? app : null;
    const safeDomain = safeApp ? domain : null;
    const key = JSON.stringify([state, safeApp, safeDomain, reason, inferred]);
    const items = groups.get(key) ?? [];
    items.push({
      start,
      end,
      state,
      app: safeApp,
      domain: safeDomain,
      ...(reason ? { reason } : {}),
      ...(inferred ? { inferred } : {}),
    });
    groups.set(key, items);
  }
  const merged: Omit<Span, "device">[] = [];
  for (const items of groups.values()) {
    let previous: Omit<Span, "device"> | undefined;
    for (const item of items.sort(
      (a, b) => a.start - b.start || a.end - b.end,
    )) {
      if (previous && item.start <= previous.end)
        previous.end = Math.max(previous.end, item.end);
      else {
        previous = { ...item };
        merged.push(previous);
      }
    }
  }
  return merged.sort(
    (a, b) =>
      a.start - b.start ||
      a.end - b.end ||
      a.state.localeCompare(b.state) ||
      (a.app ?? "").localeCompare(b.app ?? "") ||
      (a.domain ?? "").localeCompare(b.domain ?? ""),
  );
}

async function digital(user: string, input: { from: string; to: string }) {
  bounded(input, 7);
  let spans: Span[] = [];
  const data = await digitalOverview(
    user,
    { from: input.from, to: input.to },
    (await digitalSettings(user)).timezone,
    (value) => {
      spans = value;
    },
  );
  return { data, spans };
}

export function registerContextDetailTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  if (has("places:detail")) {
    const scope = "places:detail";
    const read = { annotations: readHints, _meta: security(scope) };
    server.registerTool(
      "get_places_timeline",
      {
        ...read,
        inputSchema: { ...range, ...pageInput },
        description:
          "Chronological private Places timeline with named zones, municipalities, timestamps, movement, unknown periods and reconstruction evidence. likelyZone names the place that weak locations fit: say probably, and do not count it as a visit. Up to 7 days; no GPS or device IDs.",
      },
      (input) =>
        run(scope, async () => {
          bounded(input, 7);
          const data = await readPlaces(user, input);
          const names = new Map((await zonesFor(user)).map((z) => [z.id, z]));
          const items = data.spans.map((s) => ({
            ...interval(s),
            type: s.type,
            zone: s.zoneId ? (names.get(s.zoneId)?.name ?? null) : null,
            category: s.zoneId ? (names.get(s.zoneId)?.category ?? null) : null,
            likelyZone: s.likelyZoneId
              ? (names.get(s.likelyZoneId)?.name ?? null)
              : null,
            municipality: s.area?.name ?? null,
            destination: s.destination?.name ?? null,
            method: s.method ?? null,
            sampleCount: s.sampleCount ?? null,
            reconstructedMilliseconds:
              s.reconstructedMilliseconds ??
              (s.reconstructed ? s.end - s.start : 0),
          }));
          return {
            from: data.from,
            to: data.to,
            timezone: data.timezone,
            totalsMilliseconds: data.totals,
            ...pageOf(items, input),
          };
        }),
    );
    server.registerTool(
      "list_place_visits",
      {
        ...read,
        inputSchema: {
          ...range,
          zone: z.string().min(1).max(200).optional(),
          category: z.string().min(1).max(120).optional(),
          ...pageInput,
        },
        description:
          "List individual named-zone visits with start/end, duration and confirmed versus inferred evidence. Filter by exact zone ID or category; up to 31 days.",
      },
      (input) =>
        run(scope, async () => {
          bounded(input, 31);
          const data = await readPlaces(user, input);
          const names = new Map((await zonesFor(user)).map((z) => [z.id, z]));
          const items = data.visits.map((v) => ({
            ...interval(v),
            zoneId: v.zoneId,
            zone: names.get(v.zoneId)?.name ?? null,
            category: names.get(v.zoneId)?.category ?? null,
            method: v.method,
            open: v.open,
            reconstructedMilliseconds: reconstructed(v),
          }));
          return {
            from: data.from,
            to: data.to,
            timezone: data.timezone,
            ...pageOf(items, input),
          };
        }),
    );
    server.registerTool(
      "get_place_routines",
      {
        ...read,
        inputSchema: range,
        description:
          "Summarize recurring named places, typical confirmed arrival/departure times and common travel routes. Up to 31 days; times may be unavailable when observations are sparse.",
      },
      (input) =>
        run(scope, async () => {
          bounded(input, 31);
          const data = await readPlaces(user, input);
          return {
            from: data.from,
            to: data.to,
            timezone: data.timezone,
            zones: data.byZone.slice(0, 50),
            commonRoutes: data.mobility.pairs,
            zoneCount: data.byZone.length,
          };
        }),
    );
    server.registerTool(
      "list_place_journeys",
      {
        ...read,
        inputSchema: { ...range, ...pageInput },
        description:
          "List reconstructed journeys between named zones, with departure, arrival, duration and commute flag. Up to 31 days; times may be inferred. mayIncludeStop marks a journey much slower than its distance explains: do not treat its duration as travel time.",
      },
      (input) =>
        run(scope, async () => {
          bounded(input, 31);
          const data = await readPlaces(user, input);
          const names = new Map(
            (await zonesFor(user)).map((z) => [z.id, z.name]),
          );
          const items = data.trips.map((t) => ({
            ...interval(t),
            from: names.get(t.from) ?? null,
            to: names.get(t.to) ?? null,
            commute: t.commute,
            reconstructed: true,
            // Departure and arrival are known, but not that all of it was travel.
            mayIncludeStop: !!t.doubtful,
          }));
          return {
            from: data.from,
            to: data.to,
            timezone: data.timezone,
            commonRoutes: data.mobility.pairs,
            ...pageOf(items, input),
          };
        }),
    );
  }
  if (has("digital:detail")) {
    const scope = "digital:detail";
    server.registerTool(
      "get_digital_activity_timeline",
      {
        annotations: readHints,
        _meta: security(scope),
        inputSchema: {
          ...range,
          state: z.enum(["active", "afk", "unknown"]).optional(),
          ...pageInput,
        },
        description:
          "Chronological AFK-aware app and hostname activity intervals with timestamps, deduplicated for identical labels. Unknown intervals may include observed foreground and bounded inferred activity; inferred is not confirmed. Up to 7 days, no raw device IDs, window titles, URLs or content. Different labels may overlap.",
      },
      (input) =>
        run(scope, async () => {
          const { data, spans } = await digital(user, input);
          const items = activityTimeline(spans)
            .filter((s) => !input.state || s.state === input.state)
            .map((s) => ({
              ...interval(s),
              state: s.state,
              app: s.app,
              domain: s.domain,
              ...(s.reason ? { reason: s.reason } : {}),
              ...(s.inferred ? { inferred: true } : {}),
            }));
          return {
            from: data.from,
            to: data.to,
            timezone: data.timezone,
            uniqueActiveMilliseconds: data.unique,
            estimatedUniqueMilliseconds: data.estimatedUnique,
            inferredDeviceMilliseconds: data.inferredDeviceTime,
            hasObservations: data.hasObservations,
            overlappingLabels: true,
            ...pageOf(items, input),
          };
        }),
    );
    server.registerTool(
      "get_digital_focus_blocks",
      {
        annotations: readHints,
        _meta: security(scope),
        inputSchema: {
          day: z.iso.date(),
          gapMinutes: z.number().int().min(0).max(15).default(5),
          ...pageInput,
        },
        description:
          "Group observed active device intervals into chronological work or leisure blocks, allowing short gaps. Includes unique active time, app/domain/category rankings and switches. Not a measurement of concentration.",
      },
      (input) =>
        run(scope, async () => {
          const { data, spans } = await digital(user, {
            from: input.day,
            to: input.day,
          });
          const groups: { start: number; end: number; spans: Span[] }[] = [];
          for (const span of spans.filter((s) => s.state === "active")) {
            const last = groups.at(-1);
            if (last && span.start <= last.end + input.gapMinutes * 60_000) {
              last.end = Math.max(last.end, span.end);
              last.spans.push(span);
            } else
              groups.push({ start: span.start, end: span.end, spans: [span] });
          }
          const categoryRules = await rules(user);
          const page = pageOf(groups, input);
          const items = page.items.map((block) => {
            const s = summarize(
              block.spans,
              block.start,
              block.end,
              categoryRules,
            );
            return {
              ...interval(block),
              uniqueActiveMilliseconds: s.unique,
              deviceActiveMilliseconds: s.deviceTime,
              switches: s.switches,
              gapMilliseconds: block.end - block.start - s.unique,
              topApps: s.apps.slice(0, 5),
              topDomains: s.domains.slice(0, 5),
              topCategories: s.categories.slice(0, 5),
            };
          });
          return {
            day: input.day,
            timezone: data.timezone,
            gapMinutes: input.gapMinutes,
            hasObservations: data.hasObservations,
            rankingBasis: "device-time",
            ...page,
            items,
          };
        }),
    );
  }
  if (has("digital:detail") && has("places:detail")) {
    const scopes: Scope[] = ["digital:detail", "places:detail"];
    server.registerTool(
      "get_digital_activity_by_visit",
      {
        annotations: readHints,
        _meta: security(...scopes),
        inputSchema: { day: z.iso.date(), ...pageInput },
        description:
          "Join named Places visits with overlapping digital activity on one local Places day. Returns unique active time, device-time app/domain/category rankings and switches. Requires both detail grants.",
      },
      (input) =>
        run(scopes, async () => {
          const places = await readPlaces(user, {
            from: input.day,
            to: input.day,
          });
          const { data, spans } = await digital(user, {
            from: input.day,
            to: input.day,
          });
          if (places.timezone !== data.timezone)
            throw new HttpError(
              400,
              "Places and Digital Activity must use the same timezone for this query.",
            );
          const names = new Map((await zonesFor(user)).map((z) => [z.id, z]));
          const categoryRules = await rules(user);
          const page = pageOf(places.visits, input);
          const items = page.items.map((v) => {
            const overlapping = spans.filter(
              (s) => s.start < v.end && s.end > v.start,
            );
            const s = summarize(overlapping, v.start, v.end, categoryRules);
            return {
              ...interval(v),
              zone: names.get(v.zoneId)?.name ?? null,
              category: names.get(v.zoneId)?.category ?? null,
              method: v.method,
              reconstructedMilliseconds: reconstructed(v),
              hasDigitalObservations: overlapping.length > 0,
              uniqueActiveMilliseconds: overlapping.length ? s.unique : null,
              deviceActiveMilliseconds: overlapping.length
                ? s.deviceTime
                : null,
              afkDeviceMilliseconds: s.afk,
              unknownDeviceMilliseconds: s.unknown,
              estimatedUniqueMilliseconds: overlapping.length
                ? s.estimatedUnique
                : null,
              inferredDeviceMilliseconds: s.inferredDeviceTime,
              foregroundDeviceMilliseconds: s.foregroundDeviceTime,
              inferredTopApps: s.inferredApps.slice(0, 5),
              sessions: s.sessions,
              switches: s.switches,
              topApps: s.apps.slice(0, 5),
              topDomains: s.domains.slice(0, 5),
              topCategories: s.categories.slice(0, 5),
            };
          });
          return {
            day: input.day,
            timezone: places.timezone,
            hasDigitalObservations: data.hasObservations,
            rankingBasis:
              "device-time; overlapping devices may increase totals",
            ...page,
            items,
          };
        }),
    );
  }
}
