import ProjectService from "client/services/projectService";

import type { Container } from "pixi.js";
import type { Sheet } from "client/project/components/sheet";
import type { Axis, ScrollBar } from "./scrollBar";

/** Tolerance of floating errors when deciding whether to show a bar. */
const TOLERANCE = 2;

/** The scrollbars of a pane. */
export interface Slot {
	container: Container;
	bars: Record<Axis, ScrollBar>;
}

/** A bar of a pane. */
export interface Target {
	sheet: Sheet;
	axis: Axis;
}

export interface Grab extends Target {
	/** The offset of the pointer from the thumb start, if dragging it. */
	offset?: number;
}

export interface Animation {
	/** The sheet being scrolled; the animation stops if it is hidden. */
	sheet: Sheet;
	from: IPoint;
	to: IPoint;
	start: number;
}

/** The sheets currently shown. */
export function visibleSheets(): Sheet[] {
	return ProjectService.project.value?.design.$visibleSheets ?? [];
}

/** Whether the bars of each axis are shown for the sheet. */
export function shownBars(sheet: Sheet): Record<Axis, boolean> {
	const content = sheet.$imageDimension.value;
	const pane = sheet.$pane;
	return {
		x: content.width > pane.width + TOLERANCE,
		y: content.height > pane.height + TOLERANCE,
	};
}

/** Whether the active sheet is scrollable. */
export function isScrollable(): boolean {
	const sheet = ProjectService.sheet.value;
	if(!sheet) return false;
	const shown = shownBars(sheet);
	return shown.x || shown.y;
}

/** Clamp the scrolling position into the valid range of the sheet. */
export function clamp(sheet: Sheet, x: number, y: number): IPoint {
	const image = sheet.$imageDimension.value;
	const pane = sheet.$pane;
	const w = Math.max(image.width - pane.width, 0);
	const h = Math.max(image.height - pane.height, 0);
	return {
		x: Math.min(Math.max(x, 0), w),
		y: Math.min(Math.max(y, 0), h),
	};
}

/** Convert a point relative to the canvas into the pane of the sheet. */
export function local(sheet: Sheet, p: IPoint): IPoint {
	const pane = sheet.$pane;
	return { x: p.x - pane.x, y: p.y - pane.y };
}
