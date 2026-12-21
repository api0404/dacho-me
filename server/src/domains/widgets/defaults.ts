import type { WidgetConfiguration } from "./bindings.js";
// Starter definitions are data, not separate endpoints. Custom widgets use the same path.
export const defaults: Record<
  string,
  { name: string; file: string; configuration: WidgetConfiguration }
> = {
  nutrition: {
    name: "Nutrition",
    file: "Nutrition.js",
    configuration: {
      refreshMinutes: 30,
      bindings: [
        {
          key: "nutrition",
          source: "get_nutrition",
          args: {
            includeEntries: false,
            includeFrequent: false,
            includeFoodTotals: false,
          },
          select: { day: "/days/0" },
        },
      ],
    },
  },
  "gym-occupancy": {
    name: "Gym Occupancy",
    file: "GymOccupancy.js",
    configuration: {
      refreshMinutes: 15,
      bindings: [
        {
          key: "gym",
          source: "get_gym_forecast",
          args: {},
          select: {
            studio: "/studio",
            state: "/state",
            capacity: "/display/capacity",
            people: "/experimental/estimatedPeople",
            latest: "/latest",
            forecasts: "/forecasts",
            recommendation: "/recommendation",
          },
        },
      ],
    },
  },
  "next-workout": {
    name: "Next Workout",
    file: "NextWorkout.js",
    configuration: {
      refreshMinutes: 60,
      bindings: [
        {
          key: "plan",
          source: "get_training_program",
          args: {},
          select: {
            source: "/source",
            days: "/days",
            nextDay: "/nextDay",
            checkedAt: "/checkedAt",
          },
        },
      ],
    },
  },
  "body-weight": {
    name: "Body Weight",
    file: "BodyWeight.js",
    configuration: {
      refreshMinutes: 60,
      bindings: [
        {
          key: "weight",
          source: "get_body",
          args: { includeRaw: false, limit: 1 },
          select: {
            daily: "/dailyWeight",
            trend: "/rollingWeight",
            summary: "/trendAtEnd",
            target: "/weightTargetKg",
          },
        },
      ],
    },
  },
};
export const defaultWidget = (id: string) =>
  Object.hasOwn(defaults, id) ? defaults[id] : undefined;
