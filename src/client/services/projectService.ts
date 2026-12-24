import { computed, shallowRef, watch } from "vue";

import type { Project } from "client/project/project";
import type { Sheet } from "client/project/components/sheet";

//=================================================================
/**
 * {@link ProjectService} manages reactivity related to "currently selected
 * {@link Project}".
 *
 * We made this a standalone service to eliminate cyclic importing of modules.
 */
//=================================================================
namespace ProjectService {

	/** Currently selected {@link Project}. */
	export const project = shallowRef<Project | null>(null);

	/**
	 * The active {@link Sheet}, which receives the commands and shows its
	 * properties in the panel. When the panes are split, it is the one that
	 * the user interacts with last.
	 */
	export const sheet = computed(() => project.value?.design.sheet);

	watch(project, (newProject, oldProject) => {
		newProject?.$toggle(true);
		oldProject?.$toggle(false);
	});

	/**
	 * Scale of the active sheet.
	 *
	 * Note that drawing should use the scale of the sheet being drawn
	 * ({@link Sheet.$scale}) instead, as the panes could be split.
	 */
	export const scale = computed(() => sheet.value?.$scale ?? 1);

	/** Shrink factor of the active sheet, see {@link Sheet.$shrink}. */
	export const shrink = computed(() => sheet.value?.$shrink ?? 1);

	/** Smooth shrink factor of the active sheet. */
	export function getSmoothShrinkFactor(): number {
		return sheet.value?.$smoothShrink ?? 1;
	}
}

export default ProjectService;
