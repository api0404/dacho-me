export type Macros = Record<"kcal" | "protein" | "carbs" | "fat", number | null>;
export type Goals = Record<keyof Macros, number>;
export interface Food {
  id: string; name: string; brand: string; category: string; unit: "g" | "ml" | null;
  macros: Macros; source: string; notes: string; favorite: boolean; typical: number | null; suggested: number | null;
}
export interface Entry {
  id: string; foodId: string | null; name: string; quantity: number | null; unit: string;
  macros: Macros; quantityStatus: string; source: string; notes: string; revision: string;
}
export interface Summary { day: string; count: number; totals: Macros; completeness: string; confidence: string; partial: boolean }
export interface Day extends Summary { entries: Entry[]; duplicateDay: boolean }
export interface Sources { catalog: string; entries: string; daily: string; goals: string | null }
export interface Settings { connected: boolean; sources: Sources | null }
export const targets: Goals = { kcal: 3250, protein: 180, carbs: 408, fat: 100 };
const vienna = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" });
const dayFormat = new Intl.DateTimeFormat(undefined, { timeZone: "Europe/Vienna", year: "numeric", month: "short", day: "numeric" });
export const today = () => vienna.format(new Date());
export const formatDay = (day: string) => dayFormat.format(new Date(day + "T12:00:00Z"));
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
export const fmt = (value: number | null | undefined) => value == null ? "—" : number.format(value);
export const macroLabels = { protein: "Protein", carbs: "Carbs", fat: "Fat" } as const;
