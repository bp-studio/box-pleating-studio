import { pointsInConvex, squareOverlapsConvex } from "../grid/constrain";
import { SelectionController } from "client/controllers/selectionController";
import { Handles } from "../handles";

import type { Bounds, HandleDirection } from "../grid/constrain";

//=================================================================
/**
 * {@link FlapHandles} are the handles around the hinge rectangle of a selected
 * flap, which resize the flap when dragged.
 */
//=================================================================
export class FlapHandles extends Handles {

	/**
	 * Draw the handles, or hide them if `rect` is `null`. They are shown
	 * only when the flap is the only selection, and not during drag-selection.
	 * @param rect The rectangle of the flap itself.
	 * @param radius The radius of the flap.
	 * @param scale The scale of the sheet.
	 * @param border The border of the sheet, a convex polygon. The handles
	 * lying completely outside are not shown, unless they belong to a quadrant
	 * of the hinge rectangle that lies inside, so that a flap as large as the
	 * sheet still has handles.
	 */
	public $draw(
		rect: Bounds | null, radius: number, scale: number, color: number,
		border: readonly IPoint[]
	): void {
		this._toggle(
			rect !== null &&
			SelectionController.selections.length == 1 &&
			!SelectionController.$isDragSelecting.value
		);
		if(!rect) return;
		const r = radius;
		const bounds = {
			left: rect.left - r, right: rect.right + r,
			bottom: rect.bottom - r, top: rect.top + r,
		};
		const inside = getInsideQuadrants(rect, r, border);
		this._draw(bounds, scale, color, (h, center, half) =>
			inside.some(q => adjacent(h, q)) ||
			squareOverlapsConvex(center, half, border)
		);
	}
}

/**
 * The quadrants of the hinge rectangle that lie inside the sheet, given by
 * their diagonal directions. Each quadrant spans from a corner of the flap to
 * the corresponding corner of the hinge rectangle.
 */
function getInsideQuadrants(
	rect: Bounds, r: number, border: readonly IPoint[]
): HandleDirection[] {
	const result: HandleDirection[] = [];
	for(const x of [-1, 1]) {
		for(const y of [-1, 1]) {
			const tip = {
				x: x > 0 ? rect.right : rect.left,
				y: y > 0 ? rect.top : rect.bottom,
			};
			const corners = [0, 1].flatMap(i => [0, 1].map(j =>
				({ x: tip.x + i * x * r, y: tip.y + j * y * r })
			));
			if(pointsInConvex(corners, border)) result.push({ x, y });
		}
	}
	return result;
}

/** Whether the handle belongs to the quadrant of the given direction. */
function adjacent(h: HandleDirection, q: HandleDirection): boolean {
	return (h.x == 0 || h.x == q.x) && (h.y == 0 || h.y == q.y);
}
