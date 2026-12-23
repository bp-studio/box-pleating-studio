import { SelectionController } from "client/controllers/selectionController";
import { Handles } from "./handles";

import type { Bounds, HandleDirection } from "./grid/constrain";
import type { Handle } from "./handles";

//=================================================================
/**
 * {@link SheetHandles} are the handles around the sheet, which resize the
 * sheet when dragged.
 */
//=================================================================
export class SheetHandles extends Handles {

	/**
	 * Draw the handles. They are shown only when nothing is selected, and not
	 * during drag-selection.
	 * @param active Whether the sheet is the active one.
	 * @param bounds The bounding box of the sheet.
	 * @param filter Whether the type of the sheet supports the handle.
	 */
	public $draw(
		active: boolean, bounds: Bounds, scale: number, color: number,
		filter: Predicate<HandleDirection>
	): void {
		this._toggle(
			active &&
			SelectionController.selections.length == 0 &&
			!SelectionController.$isDragSelecting.value
		);
		this._draw(bounds, scale, color, filter);

		// The focused handle could disappear as the type of the sheet changes
		const focused = this.$focused.value;
		if(focused && !filter(focused)) this.$setFocused(null);
	}

	/**
	 * The handles are always outside of the sheet, so a point inside is meant
	 * for the objects near the border, even if it is close to a handle.
	 */
	public override $hitTest(p: IPoint, touch: boolean): Handle | null {
		const { left, right, bottom, top } = this._bounds;
		const inside =
			left <= p.x && p.x <= right && bottom <= p.y && p.y <= top;
		return inside ? null : super.$hitTest(p, touch);
	}
}
