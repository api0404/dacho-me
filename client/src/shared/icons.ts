import { h, render } from "vue";
import { House, Utensils, Scale, Footprints, Dumbbell, Ellipsis, CalendarDays, Clock,
  ChevronLeft, ChevronRight, Menu, X, Copy, Check, ArrowUpRight, Sun, Moon, RefreshCw,
  Shield, Palette, Database, HeartPulse, Plug, Settings, Download, UserRound, ChartNoAxesCombined, Plus, Minus, LoaderCircle, Pencil, File, GripVertical, Target, CircleAlert, MoveHorizontal, MapPin, GraduationCap, BriefcaseBusiness, ShoppingBag, Compass, TrainFront, ListFilter, Smartphone, History, Trash2, Folder, LogOut, Users } from "@lucide/vue";

// One Lucide set for Vue views and the existing imperative Files controller.
export const icons = {
  warning: CircleAlert, goals: Target, home: House, nutrition: Utensils, weight: Scale, activity: Footprints,
  training: Dumbbell, social: Users, more: Ellipsis, calendar: CalendarDays, clock: Clock, back: ChevronLeft,
  right: ChevronRight, menu: Menu, close: X, copy: Copy, check: Check,
  resize: MoveHorizontal,
  external: ArrowUpRight, sun: Sun, moon: Moon, account: UserRound,
  analysis: ChartNoAxesCombined, add: Plus, minus: Minus, loading: LoaderCircle,
  security: Shield, appearance: Palette, notion: Database, health: HeartPulse, integrations: Plug, settings: Settings, data: Download,
  pin: MapPin, education: GraduationCap, work: BriefcaseBusiness, shopping: ShoppingBag, leisure: Compass, travel: TrainFront,
  filter: ListFilter, phone: Smartphone, history: History, trash: Trash2,
  edit: Pencil, file: File, folder: Folder, logout: LogOut, grip: GripVertical, sync: RefreshCw,
};
export type IconName = keyof typeof icons;
const markup = new Map<string, string>();
export function iconMarkup(name: IconName, size = 18) {
  const key = name + ":" + size;
  if (!markup.has(key)) {
    const host = document.createElement("div");
    render(h(icons[name], { size, strokeWidth: 1.8, class: "app-icon", "aria-hidden": "true", focusable: "false" }), host);
    markup.set(key, host.innerHTML);
    render(null, host);
  }
  return markup.get(key)!;
}
