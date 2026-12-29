import type { PaletteModule } from "../../shared/palette.ts";

export const trainingPalette: PaletteModule = {
  title: "Activity",
  href: "/training",
  icon: "activity",
  keywords: ["Training", "Aktivität", "Sport", "Fitness"],
  sections: [
    {
      title: "Sessions",
      href: "/training#all-sessions",
      icon: "session",
      keywords: ["Einheiten", "Trainings", "Verlauf"],
    },
    {
      title: "Training",
      href: "/training#workouts",
      icon: "training",
      keywords: [
        "Workouts",
        "Krafttraining",
        "Strength training",
        "Trainingsplan",
        "Program",
        "Programm",
      ],
    },
    {
      title: "Sleep",
      href: "/training#sleep",
      icon: "sleep",
      keywords: ["Schlaf", "Schlafen", "Nacht", "Night", "Bett", "Bed"],
    },
    {
      title: "Movement",
      href: "/training#movement",
      keywords: ["Bewegung", "Schritte", "Steps", "Gehen", "Walking"],
    },
    {
      title: "Exercises",
      href: "/training#exercises",
      icon: "training",
      keywords: ["Übungen", "Lifts", "1RM", "Kraftwerte"],
    },
    {
      title: "Gym occupancy",
      href: "/training#occupancy",
      icon: "gymOccupancy",
      keywords: ["Auslastung", "Fitnessstudio", "Studio", "Crowd", "Voll"],
    },
    {
      title: "Media",
      href: "/training#media",
      keywords: ["Videos", "Medien", "Aufnahmen", "Fotos", "Photos"],
    },
  ],
  dayHref: (day) => "/training?date=" + day + "#all-sessions",
};
