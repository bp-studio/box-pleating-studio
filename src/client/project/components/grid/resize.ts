import {
	MAX_SHEET_SIZE, MIN_DIAG_SIZE, MIN_RECT_SIZE
} from "shared/types/constants";

import type { Bounds, HandleDirection } from "./constrain";

/**
 * How a sheet is placed on the canvas: the position of its origin in canvas
 * coordinates, and its scale in pixels per grid unit.
 */
export interface Camera extends IPoint {
	readonly scale: number;
}

// The logics of resizing the sheets by dragging the handles.

/**
 * The new range of a rectangular sheet along one of the axes, in the original
 * coordinates, so the opposite side stays fixed.
 * @param size The original size, so the original range is `[0, size]`.
 * @param dir The direction of the handle; 0 if this axis is not affected.
 * @param v The movement of the pointer.
 * @param values The coordinates of the objects, which must stay in the range
 * (except for those already outside of the sheet).
 */
export function resizeRange(
	size: number, dir: number, v: number, values: readonly number[]
): [number, number] {
	if(!dir) return [0, size];
	if(dir > 0) {
		const objects = Math.min(size, Math.max(...values));
		const min = Math.max(MIN_RECT_SIZE, objects);
		return [0, clamp(size + Math.round(v), min, MAX_SHEET_SIZE)];
	}
	const objects = Math.max(0, Math.min(...values));
	const max = Math.min(size - MIN_RECT_SIZE, objects);
	return [clamp(Math.round(v), size - MAX_SHEET_SIZE, max), size];
}

/**
 * The new range of a rectangular sheet, in the original coordinates. On
 * dragging a corner, the width and the height change by the same amount, so if
 * one of them reaches its limit, the other stops as well.
 * @param v The movement of the pointer.
 * @param points The locations of the objects. See {@link resizeRange}.
 */
export function resizeRect(
	{ width, height }: IDimension, dir: HandleDirection, v: IPoint,
	points: readonly IPoint[]
): Bounds {
	const xs = points.map(p => p.x), ys = points.map(p => p.y);
	const resize = (x: number, y: number): Bounds => {
		const [left, right] = resizeRange(width, dir.x, x, xs);
		const [bottom, top] = resizeRange(height, dir.y, y, ys);
		return { left, right, bottom, top };
	};
	if(!dir.x || !dir.y) return resize(v.x, v.y);

	// Project the movement onto the diagonal direction
	const k = Math.round((dir.x * v.x + dir.y * v.y) / 2);
	const b = resize(dir.x * k, dir.y * k);
	const dw = b.right - b.left - width, dh = b.top - b.bottom - height;
	const d = Math.abs(dw) < Math.abs(dh) ? dw : dh;
	return resize(dir.x * d, dir.y * d);
}

/**
 * The number of units by which each corner of a diagonal sheet moves outwards.
 * The sheet is resized about its center, so the parity of the size remains.
 * @param points The locations of the objects, which must stay in the sheet
 * (except for those already outside of the sheet).
 */
export function resizeDiagonal(
	size: number, dir: HandleDirection, v: IPoint, points: readonly IPoint[]
): number {
	// The distances (in the taxicab metric) from the center of the sheet
	const distances = points.map(
		p => Math.max(Math.abs(p.x + p.y - size), Math.abs(p.x - p.y))
	);
	const reach = (size + size % 2) / 2;
	const min = Math.max(
		Math.min(0, Math.max(...distances) - reach),
		Math.ceil((MIN_DIAG_SIZE - size) / 2)
	);
	const max = Math.floor((MAX_SHEET_SIZE - size) / 2);
	return clamp(Math.round(dir.x * v.x + dir.y * v.y), min, max);
}

/**
 * The scrolling position (before clamping) under which the point of the sheet
 * at the given center (of the pane, in canvas coordinates) remains there, when
 * the scale is changed from that of the given camera.
 * @param base The position of the origin without scrolling after the change.
 */
export function getCenteredScroll(
	center: IPoint, base: IPoint, from: Camera, scale: number
): IPoint {
	const { x, y } = center;
	const ratio = scale / from.scale;
	return {
		x: base.x - (x + (from.x - x) * ratio),
		y: base.y - (y + (from.y - y) * ratio),
	};
}

function clamp(v: number, min: number, max: number): number {
	return Math.max(min, Math.min(v, max)) || 0; // Avoid negative zero
}
