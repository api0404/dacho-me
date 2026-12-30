import type { PaletteEntry } from "../../shared/palette.ts";
import {
  settingsAllowed,
  settingsEntries,
  settingsHref,
  settingsParent,
  settingsUrl,
  type SettingsId,
} from "../../shared/settings.ts";

// Titles, permissions and the hierarchy come from the settings themselves.
const keywords: Partial<Record<SettingsId, readonly string[]>> = {
  account: [
    "Konto",
    "Profil",
    "Profile",
    "Passwort",
    "Password",
    "Zeitzone",
    "Time zone",
    "Sicherheit",
    "Security",
    "Geburtsdatum",
    "Date of birth",
    "Geschlecht",
    "Sex",
  ],
  appearance: [
    "Aussehen",
    "Darstellung",
    "Theme",
    "Dark mode",
    "Dunkel",
    "Hell",
    "Farben",
    "Colors",
  ],
  workspace: ["Geräte"],
  preferences: [
    "Tagesziele",
    "Kalorienziel",
    "Calorie target",
    "Macro targets",
    "Nährstoffziele",
    "Nutrient targets",
    "Schlafenszeit",
    "Bedtime",
  ],
  places: ["Orte", "Standort", "Location"],
  "activity-rules": ["Aktivitätsregeln", "Kategorien", "Categories"],
  journal: ["Tagebuch", "Erinnerungen", "Reminders"],
  integrations: ["Integrationen", "Verbindungen", "Connections", "Dienste"],
  data: [
    "Daten",
    "Datenschutz",
    "Export",
    "Konto löschen",
    "Delete account",
    "Backup",
  ],
  boostcamp: ["Trainings importieren", "Workout import"],
  "apple-health": ["Schritte", "Steps", "Kurzbefehle", "Shortcuts"],
  sleep: ["Schlaf"],
  renpho: ["Waage", "Scale"],
  skiline: ["Ski", "Skifahren", "Skiing"],
  widgets: ["Homescreen", "Home Screen", "iPhone"],
  owntracks: ["Standort", "Location", "GPS"],
  activitywatch: ["Bildschirmzeit", "Screen time", "PC"],
  "assistant-guide": ["Assistent", "KI", "AI", "ChatGPT", "Claude"],
  mcp: ["KI", "Assistent", "ChatGPT", "Claude", "Connector"],
  school: ["Schule", "Stundenplan", "Timetable", "WebUntis", "Moodle"],
  "api-access": ["Schlüssel", "API keys"],
};
export const settingsPalette: readonly PaletteEntry[] = [
  {
    id: settingsUrl("all"),
    title: "Settings",
    parents: [],
    href: settingsUrl("all"),
    icon: "settings",
    keywords: ["Einstellungen", "Optionen", "Preferences"],
    visible: () => true,
  },
  ...settingsEntries.map((entry) => ({
    id: settingsUrl(entry.key),
    title: entry.title,
    parents:
      settingsParent(entry.key) === "integrations"
        ? ["Settings", "Integrations"]
        : ["Settings"],
    href: settingsHref(entry),
    icon: entry.icon,
    keywords: keywords[entry.key] ?? [],
    visible: (allowed: Parameters<PaletteEntry["visible"]>[0]) =>
      settingsAllowed(entry, allowed),
  })),
];
