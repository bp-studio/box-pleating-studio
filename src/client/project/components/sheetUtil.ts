import { $round } from "client/controllers/share";
import { FULL_ZOOM, MARGIN } from "client/shared/constant";
import { applyTransform } from "shared/types/geometry";
import { getDots } from "./grid/constrain";

import type { TransformationMatrix } from "shared/types/geometry";
import type { Grid } from "./grid/grid";
import type { Camera } from "./grid/resize";
import type { Sheet } from "./sheet";

/** The region of the canvas in which a {@link Sheet} is shown. */
export type Pane = IPoint & IDimension;

/** Below this scale, the stroke widths etc. are shrunk. */
const MIN_SCALE = 10;

/**
 * An object that can be rotated or flipped, given by its bounding rectangle
 * (degenerated for a point).
 */
export interface TransformTarget extends IPoint, IDimension { }

/** The linear parts of the matrices of rotations and flips. */
export type LinearPart = [number, number, number, number];

/** {@link IEditor} is the associated editing logic for a {@link Sheet}. */
export interface IEditor {
	/**
	 * Transform all the objects, or only the selected ones (see
	 * {@link $getSelectedTargets}).
	 */
	$transform(matrix: TransformationMatrix, selectedOnly?: boolean): void;

	/** The selected objects that can be rotated or flipped. */
	$getSelectedTargets(): TransformTarget[];
}

/**
 * Map a point on one sheet to the corresponding point on another sheet,
 * scaling it by the ratios of the dimensions of the two grids, and then
 * rounding and constraining it to the grid of the target sheet.
 *
 * This is used for placing the flap of a new leaf vertex in the layout,
 * at the position relative to the sheet that the vertex has in the tree.
 */
export function getRelativePoint(
	point: IPoint, fromSheet: Sheet, toSheet: Sheet
): IPoint {
	const fromGrid = fromSheet.grid, toGrid = toSheet.grid;
	const xFactor = toGrid.$renderWidth / fromGrid.$renderWidth;
	const yFactor = toGrid.$renderHeight / fromGrid.$renderHeight;
	const p: IPoint = $round({ x: point.x * xFactor, y: point.y * yFactor });
	return toGrid.$constrain(p);
}

/**
 * Get the affine transformation that applies the given linear part (a
 * rotation or a flip) to the targets, keeping them in the grid.
 *
 * The transformation is about the center of the targets, which is the center
 * of the bounding box of the centers of the targets, rounded to the grid. That
 * is, it maps a point `p` to `L(p - c) + c`, where `L` is the linear part and
 * `c` is the center. If some of the targets go beyond the grid after that,
 * they are all shifted back by the shortest distance.
 *
 * Returns `null` if the targets cannot fit into the grid.
 */
export function getFittedTransform(
	targets: readonly TransformTarget[], [a, b, c, d]: LinearPart, grid: Grid
): TransformationMatrix | null {
	const xs = targets.map(t => t.x + t.width / 2);
	const ys = targets.map(t => t.y + t.height / 2);
	const cx = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
	const cy = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
	const matrix: TransformationMatrix =
		[a, b, c, d, cx - a * cx - b * cy, cy - c * cx - d * cy];

	const corners = targets.flatMap(t =>
		getDots(t, t.width, t.height).map(p => applyTransform(p, matrix))
	);
	const shift = grid.$getFitShift(corners);
	if(!shift) return null;
	matrix[4] += shift.x;
	matrix[5] += shift.y;
	return matrix;
}

/**
 * The scale (in pixels per grid unit) at which the grid fits in the pane at
 * the given zoom (in percentage), leaving {@link MARGIN} on both sides.
 */
export function getScale(pane: IDimension, zoom: number, grid: Grid): number {
	const factor = zoom / FULL_ZOOM;
	const horizontalScale =
		(pane.width - 2 * MARGIN) * factor / grid.$renderWidth;
	const verticalScale =
		(pane.height * factor - MARGIN * 2) / grid.$renderHeight;
	return Math.min(horizontalScale, verticalScale);
}

/**
 * The factor for shrinking the stroke widths etc. when the scale is too small,
 * so that the drawing doesn't get too crowded.
 */
export function getShrink(scale: number): number {
	return scale < MIN_SCALE ? scale / MIN_SCALE : 1;
}

/** Whether the given point on the canvas is inside the pane. */
export function paneContains(pane: Pane, p: IPoint): boolean {
	const { x, y, width, height } = pane;
	return x <= p.x && p.x < x + width && y <= p.y && p.y < y + height;
}

/** The nearest point in the pane to the given point on the canvas. */
export function clampToPane(pane: Pane, p: IPoint): IPoint {
	const { x, y, width, height } = pane;
	return {
		x: Math.min(Math.max(p.x, x), x + width),
		y: Math.min(Math.max(p.y, y), y + height),
	};
}

/**
 * The position of the container of a sheet (in canvas coordinates), given the
 * size of its rasterized image and its scrolling position. The image is
 * centered in the pane if it is smaller than the pane. Since the y-axis of the
 * sheet points up, the origin is at the bottom of the image instead of the top.
 */
export function getViewPosition(
	pane: Pane, image: IDimension, scroll: IPoint
): IPoint {
	return {
		x: pane.x + Math.max((pane.width - image.width) / 2, 0) -
			scroll.x + MARGIN,
		y: pane.y + Math.max((pane.height + image.height) / 2, image.height) -
			scroll.y - MARGIN,
	};
}

/** The {@link Camera} of the sheet, regardless of the ongoing transition. */
export function getCamera(sheet: Sheet): Camera {
	const image = sheet.$imageDimension.value;
	return {
		...getViewPosition(sheet.$pane, image, sheet.$scroll),
		scale: sheet.$getScale(),
	};
}
