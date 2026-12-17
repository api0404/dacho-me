import type { ModuleName } from "../identity/modules.js";
export const widgetCatalog = {
  nutrition: { name: "Nutrition", file: "Nutrition.js", module: "nutrition" },
  "gym-occupancy": { name: "Gym Occupancy", file: "GymOccupancy.js", module: "boostcamp" },
  "next-workout": { name: "Next Workout", file: "NextWorkout.js", module: "boostcamp" },
  "body-weight": { name: "Body Weight", file: "BodyWeight.js", module: "weight" },
} as const satisfies Record<string, { name: string; file: string; module: ModuleName }>;
export type BuiltInWidget = keyof typeof widgetCatalog;
export const builtInWidgets = Object.keys(widgetCatalog) as BuiltInWidget[];
export const isBuiltIn = (id: string): id is BuiltInWidget => Object.hasOwn(widgetCatalog,id);
export const widgetScopes = ["widgets:nutrition","widgets:gym-occupancy","widgets:next-workout","widgets:body-weight"] as const;
export type WidgetScope = typeof widgetScopes[number];
export const scopeForWidget = (id: BuiltInWidget): WidgetScope => `widgets:${id}`;
export const moduleForScope = (scope: WidgetScope): ModuleName => widgetCatalog[scope.slice(8) as BuiltInWidget].module;
