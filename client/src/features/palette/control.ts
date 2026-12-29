import { shallowRef } from "vue";

export const paletteOpen = shallowRef(false);
let show: (() => void) | undefined;
export function registerPalette(open?: () => void) {
  show = open;
}
/**
 * Call this directly in the tap or key handler. iPhone Safari only opens the
 * keyboard when the input is focused before the handler returns.
 */
export const openPalette = () => show?.();
