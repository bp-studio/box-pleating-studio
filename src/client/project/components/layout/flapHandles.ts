import { Container, Graphics, Rectangle } from "pixi.js";
import { shallowRef } from "vue";

import { pointsInConvex, squareOverlapsConvex } from "../grid/constrain";
import { SelectionController } from "client/controllers/selectionController";

import type { HandleDirection } from "../grid/constrain";

/** The size of the handles, in pixels. */
const SIZE = 10;

/** The gap between the handles and the hinge rectangle, in pixels. */
const OFFSET = 3;

/** The extra margin around the handles that responds to the mouse. */
const MOUSE_PADDING = 2;

/** The extra margin around the handles that responds to touches. */
const TOUCH_PADDING = 8;

const ALPHA = 0.5;
const HOVER_ALPHA = 1;

export interface Handle extends HandleDirection {
	readonly cursor: string;
}

/** The handles, with y pointing upwards as in the sheet. */
const HANDLES: readonly Handle[] = [
	{ x: 1, y: 0, cursor: "ew-resize" },
	{ x: 1, y: 1, cursor: "nesw-resize" },
	{ x: 0, y: 1, cursor: "ns-resize" },
	{ x: -1, y: 1, cursor: "nwse-resize" },
	{ x: -1, y: 0, cursor: "ew-resize" },
	{ x: -1, y: -1, cursor: "nesw-resize" },
	{ x: 0, y: -1, cursor: "ns-resize" },
	{ x: 1, y: -1, cursor: "nwse-resize" },
];

/** A rectangle in the sheet coordinates. */
export interface Bounds {
	readonly left: number;
	readonly right: number;
	readonly bottom: number;
	readonly top: number;
}

//=================================================================
/**
 * {@link FlapHandles} are the handles around the hinge rectangle of a selected
 * flap, which resize the flap when dragged. The dragging itself is handled by
 * the {@link DragController}.
 */
//=================================================================
export class FlapHandles {

	/**
	 * The top-level container. Its visibility is managed by the owner, so the
	 * handles are shown or hidden by an inner container.
	 */
	public readonly $container: Container = new Container();

	private readonly _inner: Container = new Container();

	private readonly _graphics: Graphics[];

	/** The handle being dragged, which stays highlighted. */
	private _active: Handle | null = null;

	private _hovered: Handle | null = null;

	/**
	 * The handle that has the focus, which stays highlighted and can be moved
	 * by the arrow keys. It is obtained by tapping on touch devices.
	 */
	public readonly $focused = shallowRef<Handle | null>(null);

	private _bounds: Bounds = { left: 0, right: 0, bottom: 0, top: 0 };
	private _scale: number = 1;

	constructor() {
		this.$container.addChild(this._inner);
		this._inner.visible = false;
		this._graphics = HANDLES.map(h => {
			const g = new Graphics();
			g.eventMode = "static";
			g.cursor = h.cursor;
			g.alpha = ALPHA;
			g.on("mouseenter", () => this._setHovered(h));
			g.on("mouseleave", () => {
				if(this._hovered === h) this._setHovered(null);
			});
			this._inner.addChild(g);
			return g;
		});
	}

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
		this._inner.visible = rect !== null &&
			SelectionController.selections.length == 1 &&
			!SelectionController.$isDragSelecting.value;
		if(!this._inner.visible) this.$setFocused(null);
		if(!rect) return;
		const r = radius;
		this._bounds = {
			left: rect.left - r, right: rect.right + r,
			bottom: rect.bottom - r, top: rect.top + r,
		};
		this._scale = scale;
		const inside = getInsideQuadrants(rect, r, border);
		const half = SIZE / 2 / scale;
		const pad = (SIZE / 2 + MOUSE_PADDING) / scale;
		HANDLES.forEach((h, i) => {
			const { x, y } = this._center(h);
			const g = this._graphics[i];
			g.visible = inside.some(q => adjacent(h, q)) ||
				squareOverlapsConvex({ x, y }, half, border);
			g.clear()
				.rect(x - half, y - half, 2 * half, 2 * half)
				.fill(color);
			g.hitArea = new Rectangle(x - pad, y - pad, 2 * pad, 2 * pad);
		});
	}

	/**
	 * Find the handle at the given point in the sheet coordinates,
	 * the closest one if there are several.
	 */
	public $hitTest(p: IPoint, touch: boolean): Handle | null {
		if(!this.$container.visible || !this._inner.visible) return null;
		const s = this._scale;
		const reach = SIZE / 2 + (touch ? TOUCH_PADDING : MOUSE_PADDING);
		let result: Handle | null = null;
		let min = Number.POSITIVE_INFINITY;
		for(const [i, h] of HANDLES.entries()) {
			if(!this._graphics[i].visible) continue;
			const c = this._center(h);
			const dx = Math.abs(p.x - c.x) * s;
			const dy = Math.abs(p.y - c.y) * s;
			if(dx > reach || dy > reach) continue;
			const d = dx * dx + dy * dy;
			if(d < min) [result, min] = [h, d];
		}
		return result;
	}

	/** The visible handles and their centers. Used in testing. */
	public $getVisible(): { handle: HandleDirection, center: IPoint }[] {
		if(!this.$container.visible || !this._inner.visible) return [];
		return HANDLES
			.filter((_, i) => this._graphics[i].visible)
			.map(h => ({
				handle: { x: h.x, y: h.y },
				center: this._center(h),
			}));
	}

	/** Keep the given handle highlighted, or stop doing so if `null`. */
	public $setActive(handle: Handle | null): void {
		this._active = handle;
		this._updateAlpha();
	}

	/** Give the focus to the given handle, or remove it if `null`. */
	public $setFocused(handle: Handle | null): void {
		this.$focused.value = handle;
		this._updateAlpha();
	}

	private _setHovered(handle: Handle | null): void {
		this._hovered = handle;
		this._updateAlpha();
	}

	private _updateAlpha(): void {
		if(this.$container.destroyed) return;
		const lit = [this._active, this._hovered, this.$focused.value];
		HANDLES.forEach((h, i) => {
			this._graphics[i].alpha = lit.includes(h) ? HOVER_ALPHA : ALPHA;
		});
	}

	/** The center of the given handle in the sheet coordinates. */
	private _center(h: HandleDirection): IPoint {
		const { left, right, bottom, top } = this._bounds;
		const d = (OFFSET + SIZE / 2) / this._scale;
		const pick = (s: number, lo: number, hi: number): number => {
			if(s > 0) return hi + d;
			if(s < 0) return lo - d;
			return (lo + hi) / 2;
		};
		return { x: pick(h.x, left, right), y: pick(h.y, bottom, top) };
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
