<script setup lang="ts">
import {
  appearances,
  accents,
  densities,
  surfaces,
} from "../../shared/appearance-model";
import {
  appearance,
  appearancePreferences,
  setAppearance,
  setAppearancePreferences,
  resetAppearance,
} from "../../shared/theme";
import type { Accent, Density, Surface } from "../../shared/appearance-model";
const themeOptions = [appearances[1], appearances[2], appearances[0]] as const;
const accentLabels: Record<Accent, string> = {
  default: "Default",
  blue: "Blue",
  red: "Red",
  green: "Forest",
  amber: "Amber",
  mono: "Graphite",
};
const densityLabels: Record<Density, string> = {
  compact: "Compact",
  comfortable: "Comfortable",
  spacious: "Spacious",
};
const surfaceLabels: Record<Surface, string> = {
  default: "Default",
  contrast: "Contrast",
};
const titleCase = (value: string) => value[0].toUpperCase() + value.slice(1);
</script>
<template>
  <section class="dashboard-panel dashboard-inset appearance-settings">
    <div class="appearance-heading">
      <div>
        <h2>Make it yours</h2>
        <p>Personalize your workspace on this device.</p>
      </div>
      <button type="button" class="appearance-reset" @click="resetAppearance">
        Reset
      </button>
    </div>
    <fieldset>
      <legend>Theme</legend>
      <div class="appearance-themes">
        <button
          v-for="option in themeOptions"
          :key="option"
          type="button"
          :aria-pressed="appearance === option"
          @click="setAppearance(option)"
        >
          <span
            class="appearance-mini"
            :data-preview-theme="option"
            aria-hidden="true"
          >
            <span class="appearance-mini-bar"></span>
            <span class="appearance-mini-grid"
              ><i></i><i></i><i></i><i></i
            ></span>
          </span>
          <span
            >{{ titleCase(option) }}
            <span v-if="appearance === option" aria-hidden="true">✓</span></span
          >
        </button>
      </div>
    </fieldset>
    <fieldset>
      <legend>Accent color</legend>
      <p>Navigation, controls and highlights.</p>
      <div class="appearance-accents">
        <button
          v-for="option in accents"
          :key="option"
          type="button"
          class="appearance-swatch"
          :data-swatch="option"
          :aria-pressed="appearancePreferences.accent === option"
          @click="setAppearancePreferences({ accent: option })"
        >
          <span class="appearance-swatch-dot" aria-hidden="true">{{
            appearancePreferences.accent === option ? "✓" : ""
          }}</span>
          <span>{{ accentLabels[option] }}</span>
        </button>
      </div>
    </fieldset>
    <fieldset>
      <legend>Interface density</legend>
      <p>Adjust spacing without shrinking text or mobile touch targets.</p>
      <div class="app-segmented appearance-segments">
        <button
          v-for="option in densities"
          :key="option"
          type="button"
          :aria-pressed="appearancePreferences.density === option"
          @click="setAppearancePreferences({ density: option })"
        >
          {{ densityLabels[option] }}
        </button>
      </div>
    </fieldset>
    <fieldset>
      <legend>Surface style</legend>
      <p>Higher contrast borders and OLED black in dark mode.</p>
      <div class="app-segmented appearance-segments">
        <button
          v-for="option in surfaces"
          :key="option"
          type="button"
          :aria-pressed="appearancePreferences.surface === option"
          @click="setAppearancePreferences({ surface: option })"
        >
          {{ surfaceLabels[option] }}
        </button>
      </div>
    </fieldset>
    <div class="appearance-live">
      <div class="appearance-heading">
        <h2>Live preview</h2>
        <small>Example data</small>
      </div>
      <div class="appearance-preview" aria-label="Workspace appearance preview">
        <div class="appearance-preview-nav">
          <strong>dacho.me</strong><span>Home</span><span>Nutrition</span
          ><span>Activity</span>
        </div>
        <div class="appearance-preview-body">
          <h3>Home</h3>
          <div class="appearance-preview-grid">
            <div class="appearance-preview-card">
              <small>Nutrition</small><strong>3,640 kcal</strong
              ><span class="appearance-preview-progress"></span>
            </div>
            <div class="appearance-preview-card">
              <small>Body weight</small><strong>78.4 kg</strong
              ><svg viewBox="0 0 100 16" aria-hidden="true">
                <path
                  d="M1 14 15 11 30 12 45 7 62 9 80 4 99 1"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                />
              </svg>
            </div>
            <div class="appearance-preview-card">
              <small>Next workout</small><strong>Torso A</strong
              ><span class="appearance-preview-link">View workout</span>
            </div>
            <div class="appearance-preview-card">
              <small>Digital activity</small><strong>2h 48m</strong
              ><span class="appearance-preview-progress short"></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.appearance-settings {
  display: grid;
  gap: var(--space-lg);
}
.appearance-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-sm);
}
.appearance-heading h2 {
  margin: 0;
}
.appearance-heading p,
fieldset p {
  margin: 4px 0 var(--space-sm);
  font-size: 0.86rem;
}
.appearance-heading small {
  color: var(--muted);
}
.appearance-reset {
  flex: none;
}
.appearance-settings fieldset {
  display: grid;
  gap: var(--space-sm);
  min-inline-size: 0;
  padding: var(--space-lg) 0 0;
  border: 0;
  border-top: 1px solid var(--line);
}
.appearance-settings legend {
  color: var(--text);
  font-weight: 550;
  padding: 0 var(--space-sm) 0 0;
}
.appearance-settings fieldset p {
  margin: 0;
}
.appearance-themes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-sm);
}
.appearance-themes button {
  width: 100%;
  min-width: 0;
  display: grid;
  gap: var(--space-sm);
  padding: var(--space-sm);
  text-align: center;
  font-size: 0.85rem;
  border-color: var(--line);
}
.appearance-themes button[aria-pressed="true"] {
  border-color: var(--accent);
  background: var(--accent-surface);
  color: var(--accent);
}
.appearance-mini {
  --mini-bg: #fff;
  --mini-panel: #edf0f3;
  --mini-ink: #c43d32;
  display: grid;
  gap: 7px;
  padding: 8px;
  border: 1px solid #8885;
  border-radius: 6px;
  background: var(--mini-bg);
  aspect-ratio: 1.65;
}
.appearance-mini[data-preview-theme="dark"] {
  --mini-bg: #0f1011;
  --mini-panel: #242528;
  --mini-ink: #6f9fe7;
}
.appearance-mini[data-preview-theme="system"] {
  background: linear-gradient(90deg, #fff 50%, #0f1011 50%);
}
.appearance-mini-bar {
  display: block;
  width: 36%;
  height: 4px;
  border-radius: 2px;
  background: #888;
}
.appearance-mini-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}
.appearance-mini-grid i {
  display: grid;
  align-content: center;
  padding: 5px;
  background: var(--mini-panel);
  border-radius: 3px;
}
.appearance-mini-grid i::before {
  content: "";
  height: 3px;
  width: 65%;
  background: var(--mini-ink);
  border-radius: 2px;
}
.appearance-mini[data-preview-theme="system"] i:nth-child(even) {
  --mini-panel: #242528;
  --mini-ink: #6f9fe7;
}
.appearance-accents {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(66px, 1fr));
  gap: var(--space-xs);
}
button.appearance-swatch {
  display: grid;
  justify-items: center;
  gap: 4px;
  width: 100%;
  min-width: 0;
  padding: 4px 0;
  border: 0;
  font-size: 0.76rem;
}
.appearance-swatch-dot {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--selected-accent);
  color: var(--accent-on);
}
.appearance-swatch[aria-pressed="true"] .appearance-swatch-dot {
  outline: 1px solid var(--selected-accent);
  outline-offset: 3px;
}
.appearance-segments {
  display: flex;
}
.appearance-segments button {
  width: auto;
  min-width: 0;
  padding-inline: 4px;
  font-size: 0.84rem;
}
.appearance-live {
  display: grid;
  gap: var(--space-sm);
}
.appearance-preview {
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--panel-radius);
  overflow: hidden;
  min-width: 0;
}
.appearance-preview-nav {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-sm);
  border-bottom: 1px solid var(--line);
  padding: var(--space-sm) var(--workspace-panel-padding);
  font-size: 0.7rem;
  color: var(--muted);
}
.appearance-preview-nav strong {
  margin-right: auto;
  color: var(--text);
}
.appearance-preview-nav span:first-of-type,
.appearance-preview-link {
  color: var(--accent);
}
.appearance-preview-body {
  padding: var(--workspace-panel-padding);
}
.appearance-preview-body h3 {
  margin: 0 0 var(--space-md);
}
.appearance-preview-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--workspace-gap);
}
.appearance-preview-card {
  display: grid;
  align-content: start;
  gap: var(--space-xs);
  padding: var(--workspace-panel-padding);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  min-width: 0;
  overflow-wrap: anywhere;
}
.appearance-preview-card small {
  color: var(--muted);
  font-size: 0.72rem;
}
.appearance-preview-card strong {
  font-size: 1rem;
  font-variant-numeric: tabular-nums;
}
.appearance-preview-card svg {
  height: 16px;
  width: 100%;
  color: var(--accent);
}
.appearance-preview-progress {
  height: 5px;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--accent) 85%, var(--line) 85%);
  margin-top: 5px;
}
.appearance-preview-progress.short {
  background: linear-gradient(90deg, var(--accent) 55%, var(--line) 55%);
}
.appearance-preview-link {
  font-size: 0.72rem;
}
@media (max-width: 380px) {
  .appearance-themes button {
    padding: 4px;
  }
  .appearance-mini {
    padding: 5px;
  }
}
</style>
