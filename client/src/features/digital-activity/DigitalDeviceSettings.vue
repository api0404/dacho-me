<script setup lang="ts">
import { computed, ref } from "vue";
import AppIcon from "../../shared/mobile/AppIcon.vue";
import { dateTime } from "./report-format";
import type { Device } from "./types";

const props = defineProps<{
  activeDevices: Device[];
  revokedDevices: Device[];
  downloadHref: string;
  busy: boolean;
}>();
const issued = defineModel<{ id: string; token: string } | undefined>("issued");
const emit = defineEmits<{
  copy: [];
  privacy: [device: Device];
  rotate: [device: Device];
  revoke: [device: Device];
}>();
const showRevoked = ref(false);
const devices = computed(() =>
  showRevoked.value
    ? [...props.activeDevices, ...props.revokedDevices]
    : props.activeDevices,
);
</script>

<template>
  <div class="dashboard-stack tracker-column">
    <section
      class="tracker-section tracker-panel dashboard-panel dashboard-inset"
    >
      <div class="tracker-entry">
        <h2>Connect a computer</h2>
        <AppIcon name="integrations" :size="19" />
      </div>
      <p>
        Install the Windows client to select local ActivityWatch sources and
        review a sanitized preview before pairing.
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
          Use Rotate token in the Windows client to apply it to the existing
          device.
        </p>
        <input
          :value="issued.token"
          readonly
          aria-label="Device token"
          autocomplete="off"
          spellcheck="false"
        />
        <div class="tracker-actions">
          <button @click="emit('copy')">Copy token</button
          ><button @click="issued = undefined">Hide token</button>
        </div>
      </div>
      <p v-if="!activeDevices.length" class="muted">No active devices.</p>
      <div
        v-for="d in devices"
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
            <strong>{{ d.label }}</strong><small
              >{{
                d.revokedAt
                  ? "Disconnected"
                  : d.lastSuccessAt
                    ? "Last sync · " + dateTime(d.lastSuccessAt)
                    : "Awaiting first sync"
              }}
              ·
              {{ d.browserEnabled ? "Domains allowed" : "Apps only" }}</small
            ><small>Last contact · {{ dateTime(d.lastContactAt) }}</small
            ><small v-if="d.agentVersion"
              >Bridge {{ d.agentVersion
              }}<template v-if="d.sourceVersion">
                · ActivityWatch {{ d.sourceVersion }}</template
              ></small
            >
          </div>
        </div>
        <div v-if="!d.revokedAt" class="tracker-actions">
          <button :disabled="busy" @click="emit('privacy', d)">
            {{
              d.browserEnabled ? "Disable domains" : "Allow domains"
            }}</button><button :disabled="busy" @click="emit('rotate', d)">
            Rotate</button
          ><button :disabled="busy" class="danger" @click="emit('revoke', d)">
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
        <AppIcon name="history" :size="18" class="tracker-row-icon" /><span
          class="tracker-row-label"
          >{{ showRevoked ? "Hide" : "Show" }} disconnected devices ({{
            revokedDevices.length
          }})</span
        ><AppIcon name="right" :size="16" class="tracker-chevron" />
      </button>
    </section>
  </div>
</template>

<style scoped src="./digital-page.css"></style>
