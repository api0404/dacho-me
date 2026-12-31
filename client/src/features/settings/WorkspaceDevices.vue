<script setup lang="ts">
import { errorMessage } from "../../shared/errorMessage";
import { onMounted, ref } from "vue";
import { apiJson } from "../../shared/api";
import { appUser } from "../../shared/mobile/access";
import {
  currentWorkspaceDeviceId,
  type WorkspaceDevice,
} from "../home/deviceLayout";
type Device = Omit<WorkspaceDevice, "layout">;
const devices = ref<Device[]>([]),
  names = ref<Record<string, string>>({}),
  error = ref(""),
  loading = ref(true),
  busy = ref("");
const current = appUser.value
  ? currentWorkspaceDeviceId(appUser.value.id)
  : null;
async function load() {
  loading.value = true;
  error.value = "";
  try {
    devices.value = (
      await apiJson<{ devices: Device[] }>("/account/workspace-devices", {
        cache: "no-store",
      })
    ).devices;
    names.value = Object.fromEntries(devices.value.map((d) => [d.id, d.label]));
  } catch {
    error.value = "Could not load workspace devices.";
  } finally {
    loading.value = false;
  }
}
async function rename(device: Device) {
  busy.value = device.id;
  error.value = "";
  try {
    await apiJson("/account/workspace-devices/" + device.id, {
      method: "PUT",
      body: JSON.stringify({
        expectedRevision: device.revision,
        label: names.value[device.id].trim(),
      }),
    });
    await load();
  } catch (e) {
    error.value = errorMessage(e, "Could not rename device.");
  } finally {
    busy.value = "";
  }
}
onMounted(load);
</script>
<template>
  <section class="dashboard-panel dashboard-inset dashboard-stack">
    <h2>Workspace devices</h2>
    <p class="muted">
      Each browser installation has its own Home dashboard. Open Home on a new
      device to register it. Account data and tracking preferences remain
      shared.
    </p>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="loading">Loading devices…</p>
    <p v-else-if="!devices.length">No registered dashboards yet.</p>
    <form
      v-for="device in devices"
      :key="device.id"
      class="tracker-form"
      @submit.prevent="rename(device)"
    >
      <label
        >{{ device.kind === "mobile" ? "Mobile" : "Desktop"
        }}{{ current === device.id ? " · This device" : ""
        }}<input v-model="names[device.id]" maxlength="80" required
      /></label>
      <button
        type="submit"
        :disabled="
          !!busy ||
          !names[device.id]?.trim() ||
          names[device.id].trim() === device.label
        "
      >
        Save name
      </button>
    </form>
  </section>
</template>
