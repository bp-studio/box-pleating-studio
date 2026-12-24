/* eslint-disable @typescript-eslint/no-magic-numbers */
import { computed, readonly } from "vue";

import { BLACK, BLUE, CHARCOAL, DANGER, DARK, GREEN, LIGHT, LIGHT_GREEN, LIGHT_YELLOW, RED, WHITE } from "client/shared/constant";
import settings from "app/services/settingService";
import { isDark } from "app/misc/isDark";
import { mixColor } from "shared/utils/color";

//=================================================================
/**
 * {@link Style} manages all graphic styles in one place.
 */
//=================================================================
namespace Style {

	export const border = {
		width: 3,
		color: computed(() =>
			settings.colorScheme.border ?? (isDark.value ? LIGHT : CHARCOAL)
		),
	};

	export const grid = {
		width: 0.25,
		color: computed(() =>
			settings.colorScheme.grid ?? (isDark.value ? LIGHT : CHARCOAL)
		),
	};

	export const hinge = {
		width: 2.5,
		color: computed(() => settings.colorScheme.hinge ?? BLUE),
	};

	export const ridge = {
		width: 1.25,
		color: computed(() => settings.colorScheme.ridge ?? DANGER),
	};

	export const shade = {
		alpha: 0.3,
		hover: 0.15,
	};

	export const dot = {
		size: 3,
		width: 1,
		color: computed(() => isDark.value ? LIGHT : BLACK),
		exp: 0.75,
		fill: computed(() => settings.colorScheme.dot ?? BLUE),
	};

	export const junction = {
		alpha: computed(() => isDark.value ? 0.6 : 0.4),
		color: computed(() => settings.colorScheme.junction ?? RED),
	};

	export const uncovered = {
		alpha: computed(() => isDark.value ? 0.3 : 0.5),
		color: computed(() => settings.colorScheme.uncovered ?? LIGHT_YELLOW),
	};

	/** The ends of the dangling ridges, using the color of the ridges. */
	export const danglingRidge = {
		/** The radius, in grid units. */
		radius: 1 / 3,
		/** The minimal radius, in pixels. */
		minRadius: 10,
		alpha: 0.5,
	};

	/** The marks of the unsolved quadrants. */
	export const unsolvedMark = {
		/** The font size relative to the radius of the quadrant. */
		size: 2 / 3,
	};

	/**
	 * The hovered color in the tree, mixing the selected color into the normal
	 * one. A light normal color (in the dark mode) mixes into a more vivid
	 * color, so less of the selected color is needed to stand out.
	 */
	function hovered(color: number): number {
		return mixColor(color, DANGER, isDark.value ? 0.5 : 0.75);
	}

	const edgeColor = computed(() =>
		settings.colorScheme.edge ?? (isDark.value ? LIGHT : BLACK)
	);

	export const edge = {
		width: 2,
		hover: 3,
		color: edgeColor,
		selected: DANGER,
		hovered: computed(() => hovered(edgeColor.value)),
	};

	const vertexColor = computed(() => isDark.value ? LIGHT : BLACK);

	export const vertex = {
		size: 4,
		fill: BLUE,
		color: vertexColor,
		selected: DANGER,
		hovered: computed(() => hovered(vertexColor.value)),
		width: 1,
		hover: 3,
	};

	export const label = {
		size: 14,
		glow: 3,
		weight: 0.2,
		color: computed(() =>
			settings.colorScheme.label ?? (isDark.value ? LIGHT : BLACK)
		),
		border: computed(() => isDark.value ? DARK : WHITE),
	};

	export const axisParallel = {
		color: computed(() =>
			settings.colorScheme.axialParallel ??
			(isDark.value ? LIGHT_GREEN : GREEN)
		),
		width: 1,
	};
}

export const style = readonly(Style);
