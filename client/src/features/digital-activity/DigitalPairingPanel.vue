<script setup lang="ts">
defineProps<{
  pairCode: string;
  pairRequest?: { browserEnabled: boolean };
  busy: boolean;
}>();
const pairLabel = defineModel<string>("label", { required: true });
const pairConsent = defineModel<boolean>("consent", { required: true });
const emit = defineEmits<{ approve: []; close: [] }>();
</script>

<template>
  <section
    class="tracker-section tracker-panel dashboard-panel dashboard-inset"
  >
    <h2>Pair Windows client</h2>
    <form
      v-if="pairRequest"
      class="tracker-form"
      @submit.prevent="emit('approve')"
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
        <button type="button" :disabled="busy" @click="emit('close')">
          Cancel
        </button>
      </div>
    </form>
    <button v-else type="button" @click="emit('close')">
      Close pairing
    </button>
  </section>
</template>

<style scoped>
h2, p { margin: 0; }
h2 { font-size: 1rem; font-weight: 550; letter-spacing: -0.015em; }
p { overflow-wrap: anywhere; }
.pair-code {
  font-family: monospace;
  letter-spacing: 0.08em;
}
</style>
