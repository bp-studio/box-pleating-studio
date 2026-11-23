import { shallowRef } from "vue";

/**
 * The screen needs to be wide enough for the split view (side by side), so
 * that each pane has a reasonable width. Otherwise the split view is not
 * offered (as on phones), and it is suspended if the window gets narrower.
 */
const mm = matchMedia("(width >= 1024px)");

/** Whether the screen is wide enough for the split view. */
export const canSplit = shallowRef(mm.matches);
mm.onchange = () => canSplit.value = mm.matches;
