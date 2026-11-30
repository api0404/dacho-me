<script setup lang="ts">
import AppIcon from "./mobile/AppIcon.vue";
import { computed, nextTick, ref } from "vue";
import { ApiError, apiJson } from "./api";
import LoadingSkeleton from "./LoadingSkeleton.vue";

type SourceKey = "entries" | "catalog" | "daily" | "goals" | "weight" | "body" | "log" | "plan" | "steps";
const props = defineProps<{
  mode: "nutrition" | "weight" | "body" | "training" | "activity";
}>();
const notionGuideUrl = "https://dacho.me/llms.txt";

const reference: Record<SourceKey, { name: string; purpose: string }> = {
  entries: { name: "Food Entries", purpose: "dated food log with quantities and macros" },
  catalog: { name: "Food Catalog", purpose: "nutrition values and units for foods" },
  daily: { name: "Daily Log", purpose: "dates and log completeness" },
  goals: { name: "Nutrition Goals", purpose: "calorie and macro targets" },
  weight: { name: "Weight", purpose: "dated body-weight measurements in kilograms" },
  body: { name: "Body Measurements", purpose: "dated body measurements with units in property names" },
  log: { name: "Training Log", purpose: "dated exercise sets, loads, reps and effort" },
  plan: { name: "Training Plan", purpose: "exercise schedule and programming targets" },
  steps: { name: "Daily Activity", purpose: "daily totals and hourly Apple Health steps with capture times and the sync time zone" },
};

const ideas = computed(() => {
  const tables = sources.value;
  return [
    tables.entries && "Nutrition — review logging coverage, calories and macros, or compare complete days with goals if available.",
    tables.weight && "Weight — look at weekly averages and longer-term trends, with dates, counts and outliers.",
    tables.body && "Body measurements — compare like-for-like measurements in their recorded units across sessions.",
    tables.log && "Training — review consistency and progress by exercise, with the training plan for context if available.",
    tables.steps && "Activity — compare complete step days and hourly patterns, or compare days with and without logged training when the Training Log is available.",
    tables.entries && tables.log && "Cross-tracker — compare nutrition and training on overlapping dates, and describe patterns without inferring causation.",
  ].filter(Boolean);
});

type Sources = Partial<Record<SourceKey, string | null>>;
interface Activity {
  sourceId: string;
  url: string;
  entries: { assistant: string; firstReported: string; tracker?: string }[];
}
interface AnalysisContext { sources: Sources; activity: Activity | null; activityError?: string }
const sources = ref<Sources>({});
const hasSources = computed(() => Object.values(sources.value).some(Boolean));
const activity = ref<Activity | null>();
const activityBusy = ref(false);
const activityError = ref("");
const destinationRequired = ref(false);
const destination = ref("");
const activityEndpoint = "/account/notion/ai-activity";
const reportedAt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

async function readActivity(enable = false) {
  if (activityBusy.value) return;
  activityBusy.value = true;
  activityError.value = "";
  try {
    const { tracker, page } = { tracker: props.mode, page: destination.value };
    const result = enable
      ? await apiJson<AnalysisContext>(activityEndpoint, {
        method: "POST", body: JSON.stringify({ tracker, ...(page && { page }) }),
      })
      : await apiJson<AnalysisContext>(activityEndpoint);
    sources.value = result.sources;
    activity.value = result.activity;
    activityError.value = result.activityError || "";
    if (result.activity) destinationRequired.value = false;
  } catch (cause) {
    if (enable && cause instanceof ApiError && cause.status === 422) destinationRequired.value = true;
    activityError.value = cause instanceof Error ? cause.message : "Could not load AI Activity.";
  } finally {
    activityBusy.value = false;
  }
}

const panelId = "notion-analysis-" + props.mode;
const status = ref("");
const fallback = ref(false);
const promptField = ref<HTMLTextAreaElement>();
const prompt = computed(() => {
  const tables = Object.entries(sources.value).flatMap(([key, id]) => {
    if (!id) return [];
    const { name, purpose } = reference[key as SourceKey];
    return [`- ${name} (Notion data source ID ${id}) — ${purpose}.`];
  });
  return [
    "I copied this guide from dacho.me because I want help exploring my nutrition, weight, body measurements, training and daily activity. dacho.me stores the tracking data in my Notion workspace.",
    `Read ${notionGuideUrl} for the website overview, Notion table reference, and analysis conventions. If you cannot open it, continue using the directions and sources below.`,
    "",
    "Be an interactive analysis guide. If I haven't asked a specific question yet, briefly suggest two or three useful directions from the ideas below and ask one focused question about what I want to learn or which period to use. Wait for my choice before reading records. If I already asked a specific question, start there and clarify only what you need.",
    "",
    "Use the connected Notion tools and only the applicable sources from this list:",
    ...tables,
    "",
    "Analysis ideas for my connected tables:",
    ...ideas.value.map(idea => "- " + idea),
    "",
    "Match tables by data source ID. If you cannot resolve an ID, ask me for that table’s Notion link instead of guessing which similarly named table to use.",
    "When you report results, give the date range, number of records or days covered, key numbers and links to relevant records if available. Treat missing entries as unknown, and distinguish incomplete logs or estimates before drawing conclusions.",
    ...(sources.value.steps ? ["For Daily Activity, interpret Hourly Steps keys as absolute UTC bucket starts in the table’s Timezone. Missing buckets are unknown, and 0 is an observed count. Use Capture Times to identify partial hours. Keep repeated daylight-saving hours separate and use complete days for daily comparisons."] : []),
    ...(activity.value ? [
      "",
      "Keep all tracking tables read-only. The only permitted write is an optional first-access receipt.",
      `After your first successful read of a tracking record, use AI Activity (Notion data source ID ${activity.value.sourceId}) if your connector supports reading and creating entries. Check for an existing row for your app name.`,
      "If none exists, create one row with Assistant set to your app name (for example, ChatGPT or Claude) and Tracker set to the type of the first record you read (Nutrition, Weight, Body Measurements, Training, or Activity). Notion sets First reported automatically. Include no tracking records or other personal data in this row.",
      "If a matching row exists, leave it alone. If you cannot confirm your app name, check for an existing row or create a row, skip the receipt and say so. Continue the analysis either way.",
    ] : ["Keep this read-only and make no changes in Notion."]),
  ].join("\n");
});

async function copyPrompt() {
  status.value = "";
  try {
    await navigator.clipboard.writeText(prompt.value);
    fallback.value = false;
    status.value = "Prompt copied.";
  } catch {
    fallback.value = true;
    status.value = "Select and copy the prompt below.";
    await nextTick();
    promptField.value?.select();
  }
}

function onToggle(event: Event) {
  if ((event as ToggleEvent).newState === "open") {
    void readActivity();
  } else {
    status.value = "";
    fallback.value = false;
  }
}
</script>

<template>
  <button class="notion-ai-trigger" type="button" :popovertarget="panelId"
    aria-label="Analyze entries with AI" title="Analyze entries with AI">
    <AppIcon name="analysis" />
  </button>
  <section :id="panelId" popover="auto" class="notion-ai-panel" :aria-labelledby="panelId + '-title'" @toggle="onToggle">
    <div class="notion-ai-header">
      <h2 :id="panelId + '-title'">Want AI to help analyze your entries?</h2>
      <button type="button" :popovertarget="panelId" popovertargetaction="hide" aria-label="Close AI help"><AppIcon name="close" /></button>
    </div>
    <p>Connect the Notion workspace that holds your tables using the official integration for your AI app.</p>
    <ul class="notion-ai-links">
      <li><a href="https://help.openai.com/en/articles/12532955-notion-app-and-setup-in-chatgpt" target="_blank" rel="noopener noreferrer">ChatGPT</a></li>
      <li><a href="https://claude.com/connectors/notion" target="_blank" rel="noopener noreferrer">Claude</a></li>
      <li><a href="https://www.notion.com/help/notion-mcp" target="_blank" rel="noopener noreferrer">Other AI apps</a></li>
    </ul>
    <p>Paste this guide into a new chat. It includes your connected tables and links to the
      <a :href="notionGuideUrl" target="_blank" rel="noopener noreferrer">public dacho.me Notion reference</a>.
      Keep asking follow-up questions in the same chat.</p>
    <button class="dashboard-primary" type="button" :disabled="!hasSources" @click="copyPrompt">Copy analysis guide</button>
    <p v-if="status" class="notion-ai-status" role="status">{{ status }}</p>
    <textarea v-if="fallback" ref="promptField" :value="prompt" aria-label="Analysis prompt" rows="6" readonly />
    <div class="notion-ai-activity">
      <h3>AI Activity</h3>
      <p>Assistants that can write to Notion can record their first successful read. These are reports from the assistant.</p>
      <p v-if="activityError" role="alert">{{ activityError }}</p>
      <template v-if="activity">
        <ul v-if="activity.entries.length">
          <li v-for="entry in activity.entries" :key="entry.assistant">
            <strong>{{ entry.assistant }}</strong>
            <span>First reported <time :datetime="entry.firstReported">{{ reportedAt.format(new Date(entry.firstReported)) }}</time><template v-if="entry.tracker"> · {{ entry.tracker }}</template></span>
          </li>
        </ul>
        <p v-else>No access reported yet.</p>
        <div class="notion-ai-activity-actions">
          <a :href="activity.url" target="_blank" rel="noopener noreferrer">Open activity in Notion</a>
          <button type="button" :disabled="activityBusy" @click="readActivity()">Refresh activity</button>
        </div>
      </template>
      <LoadingSkeleton v-else-if="activityBusy" :count="1" label="Loading AI activity…" />
      <form v-else-if="destinationRequired" @submit.prevent="readActivity(true)">
        <label>Shared Notion page link
          <input v-model.trim="destination" type="url" maxlength="2048" :disabled="activityBusy" required>
        </label>
        <button type="submit" :disabled="activityBusy">Create activity table</button>
      </form>
      <button v-else-if="activity === null && !activityError" type="button" :disabled="activityBusy" @click="readActivity(true)">
        Enable activity log
      </button>
      <button v-else-if="activityError" type="button" :disabled="activityBusy" @click="readActivity()">Retry activity</button>
    </div>
  </section>
</template>

<style scoped>
.notion-ai-trigger,
.notion-ai-panel {
  position: fixed;
  inset: auto max(16px, env(safe-area-inset-right, 0px)) max(16px, env(safe-area-inset-bottom, 0px)) auto;
  margin: 0;
}
.notion-ai-trigger {
  z-index: 12;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--panel);
  color: var(--text);
  font-size: 1.25rem;
  line-height: 1;
  box-shadow: 0 3px 14px rgb(0 0 0 / .22);
}
.notion-ai-panel {
  inset-block-end: calc(max(16px, env(safe-area-inset-bottom, 0px)) + 54px);
  box-sizing: border-box;
  width: min(23rem, calc(100vw - 32px));
  max-height: calc(100dvh - 90px);
  overflow: auto;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 8px 32px rgb(0 0 0 / .24);
}
.notion-ai-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.notion-ai-header h2 { margin: 0; font-size: 1rem; line-height: 1.4; }
.notion-ai-header button { padding: 0; min-width: 30px; min-height: 30px; border: 0; background: transparent; color: inherit; font-size: 1.25rem; }
.notion-ai-panel p { margin: 10px 0; font-size: .875rem; line-height: 1.45; }
.notion-ai-links { display: flex; flex-wrap: wrap; gap: 8px 18px; margin: 0; padding: 0; list-style: none; font-size: .875rem; }
.notion-ai-panel textarea { box-sizing: border-box; width: 100%; resize: vertical; }
.notion-ai-activity { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line); }
.notion-ai-activity h3 { margin: 0; font-size: .875rem; }
.notion-ai-activity ul { display: grid; gap: 6px; margin: 10px 0; padding: 0; list-style: none; font-size: .875rem; }
.notion-ai-activity li { display: grid; gap: 2px; overflow-wrap: anywhere; }
.notion-ai-activity li span { color: var(--muted); }
.notion-ai-activity-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; font-size: .875rem; }
</style>

