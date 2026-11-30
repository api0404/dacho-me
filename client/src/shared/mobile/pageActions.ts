import { reactive } from "vue";
// Existing page-owned export buttons advertise availability; the shell reuses
// the same component only while its action menu is open.
export const exportActions = reactive(new Map<symbol, string>());
