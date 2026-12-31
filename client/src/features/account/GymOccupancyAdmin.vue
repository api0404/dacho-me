<script setup lang="ts">
import { formatDateTime } from "../../shared/format";
import { errorMessage } from "../../shared/errorMessage";
import { computed, onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";

type StudioForm = {
  tenant: string;
  externalId: string;
  name: string;
  timeZone: string;
  enabled: boolean;
  shared: boolean;
};
type DirectoryStudio = Pick<
  StudioForm,
  "tenant" | "externalId" | "name" | "timeZone"
> & { city: string };
type AdminOccupancy = {
  connection: {
    configured: boolean;
    status: string;
    lastSuccessfulSync: number | null;
    retryAt: number | null;
  };
  studios: (StudioForm & {
    id: number;
    lastSuccessfulSync: number | null;
    lastResult: string | null;
  })[];
};
const defaults = (): StudioForm => ({
  tenant: "",
  externalId: "",
  name: "",
  timeZone: "Europe/Vienna",
  enabled: false,
  shared: false,
});
const form = ref(defaults());
const data = ref<AdminOccupancy>();
const status = ref("");
const busy = ref(false);
const editing = ref(false);
const adding = ref(false);
const manualEntry = ref(false);
const directory = ref<DirectoryStudio[]>([]);
const directoryError = ref("");
const loadingDirectory = ref(false);
const selectedStudio = ref("");
const candidates = computed(() =>
  directory.value.filter(
    (candidate) =>
      !data.value?.studios.some(
        (studio) =>
          studio.tenant === candidate.tenant &&
          studio.externalId === candidate.externalId,
      ),
  ),
);
const studioLabel = (studio: DirectoryStudio) =>
  studio.city && !studio.name.toLowerCase().includes(studio.city.toLowerCase())
    ? studio.name + " · " + studio.city
    : studio.name;
const editingCredentials = ref(false);
const credentials = ref({ username: "", password: "" });
const when = (value: number | null) =>
  value === null ? "Never" : formatDateTime(value);
const human = (value: string) => value.replaceAll("-", " ");

async function run(
  path: string,
  method: string,
  body?: StudioForm | { username: string; password: string },
) {
  busy.value = true;
  status.value = "";
  try {
    data.value = await apiJson<AdminOccupancy>(path, {
      method,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (path.endsWith("/credentials")) {
      credentials.value = { username: "", password: "" };
      editingCredentials.value = false;
      status.value =
        method === "DELETE"
          ? "GYMPOD credentials removed."
          : "GYMPOD credentials saved.";
    } else if (method === "PUT") {
      status.value = "Studio settings saved.";
      adding.value = false;
      editing.value = false;
    }
  } catch (error) {
    status.value = errorMessage(error, "Could not update gym occupancy.");
  } finally {
    busy.value = false;
  }
}

async function addStudio() {
  form.value = defaults();
  editing.value = false;
  adding.value = true;
  manualEntry.value = false;
  selectedStudio.value = "";
  directoryError.value = "";
  if (directory.value.length || loadingDirectory.value) return;
  loadingDirectory.value = true;
  try {
    directory.value = (
      await apiJson<{ studios: DirectoryStudio[] }>(
        "/admin/occupancy/directory",
      )
    ).studios;
  } catch (error) {
    directoryError.value = errorMessage(
      error,
      "Could not load the studio directory.",
    );
  } finally {
    loadingDirectory.value = false;
  }
}

function chooseStudio(event: Event) {
  selectedStudio.value = (event.target as HTMLSelectElement).value;
  const studio = candidates.value.find(
    (item) => item.externalId === selectedStudio.value,
  );
  if (!studio) return;
  form.value = {
    ...defaults(),
    tenant: studio.tenant,
    externalId: studio.externalId,
    name: studio.name,
    timeZone: studio.timeZone,
    enabled: true,
  };
}

function edit(studio: StudioForm) {
  adding.value = false;
  manualEntry.value = true;
  const { tenant, externalId, name, timeZone, enabled, shared } = studio;
  form.value = { tenant, externalId, name, timeZone, enabled, shared };
  editing.value = true;
}

onMounted(() => {
  void run("/admin/occupancy", "GET");
});
</script>

<template>
  <section
    class="dashboard-panel dashboard-inset"
    aria-labelledby="gym-integration-heading"
  >
    <h2 id="gym-integration-heading">Gym Occupancy</h2>
    <p v-if="data" class="muted">
      GYMPOD {{ human(data.connection.status) }} · Last successful sync
      {{ when(data.connection.lastSuccessfulSync) }}
    </p>
    <p
      v-if="data?.connection.retryAt && data.connection.retryAt > Date.now()"
      class="muted"
    >
      Retry after {{ when(data.connection.retryAt) }}
    </p>
    <div v-if="data" class="actions">
      <button type="button" :disabled="busy" @click="editingCredentials = true">
        {{
          data.connection.configured
            ? "Replace GYMPOD credentials"
            : "Set GYMPOD credentials"
        }}
      </button>
      <button
        type="button"
        :disabled="
          busy ||
          !data.connection.configured ||
          !data.studios.some((s) => s.enabled)
        "
        @click="run('/admin/occupancy/reauthenticate', 'POST')"
      >
        Reauthenticate
      </button>
      <button
        type="button"
        :disabled="busy"
        @click="run('/admin/occupancy', 'GET')"
      >
        Refresh status
      </button>
      <button
        type="button"
        :disabled="busy || loadingDirectory"
        @click="addStudio"
      >
        Add studio
      </button>
    </div>
    <form
      v-if="editingCredentials"
      @submit.prevent="run('/admin/occupancy/credentials', 'PUT', credentials)"
    >
      <label
        >GYMPOD email<input
          v-model="credentials.username"
          type="email"
          autocomplete="off"
          required
          maxlength="254"
      /></label>
      <label
        >GYMPOD password<input
          v-model="credentials.password"
          type="password"
          autocomplete="new-password"
          required
          maxlength="1024"
      /></label>
      <button type="submit" :disabled="busy">Save credentials</button>
      <button
        v-if="data?.connection.configured"
        type="button"
        :disabled="busy"
        @click="run('/admin/occupancy/credentials', 'DELETE')"
      >
        Remove credentials
      </button>
      <button
        type="button"
        :disabled="busy"
        @click="
          editingCredentials = false;
          credentials = { username: '', password: '' };
        "
      >
        Cancel
      </button>
    </form>
    <div v-for="studio in data?.studios" :key="studio.id" class="row">
      <span
        >{{ studio.name
        }}<small
          >{{
            studio.lastResult ? human(studio.lastResult) : "Awaiting sync"
          }}
          · {{ when(studio.lastSuccessfulSync) }}</small
        ></span
      >
      <button type="button" @click="edit(studio)">Edit</button>
    </div>
    <div v-if="adding">
      <p v-if="loadingDirectory" role="status">Loading GYMPOD studios…</p>
      <p v-else-if="directoryError" role="status">{{ directoryError }}</p>
      <label v-else-if="candidates.length && !manualEntry"
        >Choose a GYMPOD studio
        <select :value="selectedStudio" @change="chooseStudio">
          <option value="">Select a studio</option>
          <option
            v-for="studio in candidates"
            :key="studio.externalId"
            :value="studio.externalId"
          >
            {{ studioLabel(studio) }}
          </option>
        </select>
      </label>
      <p v-else-if="!manualEntry" class="muted">
        {{
          directory.length
            ? "All listed studios have been added."
            : "No studios are listed."
        }}
      </p>
      <button
        v-if="!manualEntry && !loadingDirectory"
        type="button"
        @click="
          manualEntry = true;
          editing = true;
          form = defaults();
        "
      >
        Enter studio details manually
      </button>
    </div>
    <form
      v-if="editing || (adding && selectedStudio)"
      @submit.prevent="run('/admin/occupancy/studio', 'PUT', form)"
    >
      <template v-if="manualEntry">
        <label
          >Studio name<input v-model="form.name" required maxlength="100"
        /></label>
        <label
          >Tenant<input
            v-model="form.tenant"
            required
            pattern="[a-z0-9\-]{1,60}"
        /></label>
        <label
          >Studio ID<input
            v-model="form.externalId"
            required
            inputmode="numeric"
            pattern="[0-9]{1,20}"
        /></label>
        <label
          >Time zone<input v-model="form.timeZone" required maxlength="80"
        /></label>
      </template>
      <label class="check"
        ><input
          v-model="form.enabled"
          type="checkbox"
          @change="!form.enabled && (form.shared = false)"
        />Collect occupancy</label
      >
      <label class="check"
        ><input
          v-model="form.shared"
          type="checkbox"
          :disabled="!form.enabled"
        />Share with Training users where the studio permits it</label
      >
      <button type="submit" :disabled="busy">Save studio</button>
    </form>
    <p v-if="status" role="status">{{ status }}</p>
  </section>
</template>
