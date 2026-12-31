<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { onBeforeUnmount, ref, watch } from "vue";
import { apiJson } from "../../shared/api";
import DecimalField from "../../shared/DecimalField.vue";
import type { Food, Macros } from "./types";
import { fmt, kcal } from "./types";

type ReferenceFood = {
  id: string;
  provider: "bls" | "off";
  name: string;
  brand: string;
  unit: "g" | null;
  macros: Macros;
  sourceUrl: string;
  release: string;
};

const props = defineProps<{
  query: string;
  day?: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  imported: [food: Food, amount: number | null, day: string | undefined];
  custom: [];
}>();
const bls = ref<ReferenceFood[]>([]);
const off = ref<ReferenceFood[]>([]);
const available = ref(true);
const loadingBls = ref(false);
const loadingOff = ref(false);
const searchedOff = ref(false);
const blsError = ref("");
const offError = ref("");
const importError = ref("");
const selected = ref<ReferenceFood>();
const basis = ref<"g" | "ml" | "">("");
const quantity = ref<number | null>(100);
const busy = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
let controller: AbortController | undefined;
let offController: AbortController | undefined;
let active = true;
const message = (error: unknown) =>
  errorMessage(error, "Food discovery failed.");
const complete = (food: ReferenceFood) =>
  Object.values(food.macros).every((value) => value !== null);
const same = (a: ReferenceFood, b?: ReferenceFood) =>
  a.provider === b?.provider && a.id === b?.id;
const queryUrl = (provider: "bls" | "off", q: string) =>
  "/nutrition/foods/discovery?" + new URLSearchParams({ provider, q });
const sourceName = (food: ReferenceFood) =>
  food.provider === "bls"
    ? "BLS 4.0 · Generic food"
    : "Open Food Facts · Branded product";

watch(
  () => props.query,
  (value) => {
    clearTimeout(timer);
    controller?.abort();
    offController?.abort();
    bls.value = [];
    off.value = [];
    selected.value = undefined;
    searchedOff.value = false;
    loadingBls.value = false;
    loadingOff.value = false;
    blsError.value = "";
    offError.value = "";
    importError.value = "";
    const q = value.trim();
    if (q.length < 2 || q.length > 120 || /^\d{8,14}$/.test(q)) return;
    loadingBls.value = true;
    const request = new AbortController();
    controller = request;
    timer = setTimeout(async () => {
      try {
        const response = await apiJson<{
          foods: ReferenceFood[];
          available: boolean;
        }>(queryUrl("bls", q), { signal: request.signal });
        if (!request.signal.aborted) {
          bls.value = response.foods;
          available.value = response.available;
        }
      } catch (error) {
        if (!request.signal.aborted) blsError.value = message(error);
      } finally {
        if (!request.signal.aborted) loadingBls.value = false;
      }
    }, 250);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  active = false;
  clearTimeout(timer);
  controller?.abort();
  offController?.abort();
});

async function searchBrands() {
  const q = props.query.trim();
  if (loadingOff.value || q.length < 2 || q.length > 120) return;
  offError.value = "";
  searchedOff.value = true;
  loadingOff.value = true;
  const request = new AbortController();
  offController = request;
  try {
    const response = await apiJson<{ foods: ReferenceFood[] }>(
      queryUrl("off", q),
      { signal: request.signal },
    );
    if (!request.signal.aborted) off.value = response.foods;
  } catch (error) {
    if (!request.signal.aborted) offError.value = message(error);
  } finally {
    if (!request.signal.aborted) loadingOff.value = false;
  }
}

function choose(food: ReferenceFood) {
  if (busy.value) return;
  selected.value = same(food, selected.value) ? undefined : food;
  basis.value = food.unit ?? "";
  quantity.value = 100;
  importError.value = "";
}
async function save() {
  const reference = selected.value,
    unit = basis.value,
    amount = quantity.value,
    day = props.day;
  if (
    !reference ||
    !complete(reference) ||
    !unit ||
    busy.value ||
    props.disabled
  )
    return;
  if (
    day &&
    (amount === null ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 100000)
  )
    return;
  busy.value = true;
  importError.value = "";
  try {
    const food = await apiJson<Food>("/nutrition/foods/discovery/import", {
      method: "POST",
      body: JSON.stringify({
        provider: reference.provider,
        id: reference.id,
        unit,
      }),
    });
    if (!active) return;
    // A concurrent import may return a previously edited personal profile.
    // Never log a quantity against a different basis or unseen nutrition values.
    const unchanged =
      food.unit === unit &&
      Object.entries(reference.macros).every(
        ([key, value]) => food.macros[key as keyof Macros] === value,
      );
    bls.value = bls.value.filter((item) => !same(item, reference));
    off.value = off.value.filter((item) => !same(item, reference));
    selected.value = undefined;
    emit("imported", food, day && unchanged ? amount : null, day);
  } catch (error) {
    if (active) importError.value = message(error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div
    v-if="query.trim().length >= 2 && query.trim().length <= 120"
    class="food-discovery"
  >
    <h3>Food database</h3>
    <p v-if="loadingBls" class="muted" role="status">
      Searching reference foods…
    </p>
    <p v-else-if="blsError" role="alert">{{ blsError }}</p>
    <p v-else-if="!available" class="muted">
      Reference database has not been imported yet.
    </p>
    <p
      v-else-if="!bls.length && !/^\d{8,14}$/.test(query.trim())"
      class="muted"
    >
      No new reference foods match.
    </p>
    <ul
      v-if="bls.length || off.length"
      class="nutrition-list discovery-results"
    >
      <li v-for="food in [...bls, ...off]" :key="food.provider + ':' + food.id">
        <button
          type="button"
          class="discovery-result"
          :aria-expanded="same(food, selected)"
          :disabled="busy"
          @click="choose(food)"
        >
          <span class="nutrition-food-label">
            <strong>{{ food.name }}</strong>
            <small>{{
              [food.brand, sourceName(food)].filter(Boolean).join(" · ")
            }}</small>
            <small
              >{{ kcal(food.macros.kcal) }} kcal / 100
              {{ food.unit ?? "g or ml" }}</small
            >
          </span>
          <span aria-hidden="true">{{ same(food, selected) ? "−" : "+" }}</span>
        </button>
        <form
          v-if="same(food, selected)"
          class="food-edit discovery-review"
          @submit.prevent="save"
        >
          <small>
            P {{ fmt(food.macros.protein) }} g · C
            {{ fmt(food.macros.carbs) }} g · F {{ fmt(food.macros.fat) }} g per
            100 {{ basis || "g or ml" }}
          </small>
          <p v-if="!complete(food)" class="muted">
            Some nutrition values are missing. Create a custom food using
            verified values.
          </p>
          <template v-else>
            <label v-if="food.provider === 'off'">
              Confirm package nutrition basis
              <select v-model="basis" required :disabled="busy">
                <option value="" disabled>Choose g or ml</option>
                <option value="g">Per 100 g</option>
                <option value="ml">Per 100 ml</option>
              </select>
            </label>
            <p v-if="food.provider === 'off'" class="muted">
              Community-provided values. Check the package label before using.
            </p>
            <label v-if="day">
              Quantity ({{ basis || "g or ml" }})
              <DecimalField
                v-model="quantity"
                min="0.01"
                max="100000"
                required
                :disabled="busy"
              />
            </label>
            <small v-if="day && quantity !== null && basis">
              {{
                kcal(
                  food.macros.kcal === null
                    ? null
                    : (food.macros.kcal * quantity) / 100,
                )
              }}
              kcal
            </small>
            <button
              type="submit"
              class="dashboard-primary"
              :disabled="
                busy ||
                disabled ||
                !basis ||
                (!!day && (!quantity || quantity <= 0))
              "
            >
              {{ busy ? "Saving…" : day ? "Add to day" : "Add to catalog" }}
            </button>
          </template>
          <a :href="food.sourceUrl" target="_blank" rel="noopener noreferrer">
            {{
              food.provider === "bls"
                ? "Max Rubner-Institut · CC BY 4.0"
                : "Open Food Facts · ODbL"
            }}
          </a>
          <p v-if="importError" role="alert">{{ importError }}</p>
        </form>
      </li>
    </ul>
    <button
      type="button"
      class="discovery-brand-search"
      :disabled="loadingOff || busy"
      @click="searchBrands"
    >
      {{
        loadingOff
          ? "Searching Open Food Facts…"
          : /^\d{8,14}$/.test(query.trim())
            ? "Look up barcode"
            : "Search branded products"
      }}
    </button>
    <p v-if="offError" role="alert">{{ offError }}</p>
    <p v-else-if="searchedOff && !loadingOff && !off.length" class="muted">
      No new branded products found.
    </p>
    <small class="muted"
      >Brand searches send only the entered food name or barcode to Open Food
      Facts.</small
    >
    <button
      type="button"
      class="discovery-brand-search"
      :disabled="busy"
      @click="emit('custom')"
    >
      Create custom food
    </button>
  </div>
</template>

<style scoped>
.food-discovery {
  display: grid;
  gap: 0.65rem;
  padding: 0.75rem;
  border-top: 1px solid var(--line);
}
.food-discovery h3,
.food-discovery p {
  margin: 0;
}
.discovery-results {
  max-height: 28rem;
  overflow-y: auto;
}
.discovery-result {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  text-align: left;
  gap: 0.75rem;
  padding: 0.6rem 0.25rem;
  border: 0;
  background: transparent;
  color: inherit;
}
.discovery-review {
  display: grid;
  gap: 0.6rem;
  padding: 0.75rem;
  margin-bottom: 0.5rem;
  border: 1px solid var(--line);
  border-radius: 0.65rem;
}
.discovery-review a {
  font-size: 0.8rem;
}
.discovery-brand-search {
  justify-self: start;
}
</style>
