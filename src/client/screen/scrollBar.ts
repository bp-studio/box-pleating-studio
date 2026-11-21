import { Rectangle, SmoothGraphics } from "pixi.js";

import { BLACK, WHITE } from "client/shared/constant";

export type Axis = "x" | "y";

/**
 * The result of hit-testing a {@link ScrollBar}:
 * `0` for the thumb, `-1` and `1` for the track before and after the thumb.
 */
export type BarHit = -1 | 0 | 1;

/** Thickness of the bar at rest. */
const THIN = 6;

/** Thickness of the bar when hovered or grabbed. */
const THICK = 10;

/** Thickness of the bar on touch devices, where it is only an indicator. */
const TOUCH = 4;

/** The gap between the bar and the edges of the viewport. */
const PAD = 2;

/**
 * Thickness of the area that responds to the pointer.
 * This is also the size of the corner left for the other bar.
 */
export const BAR_SIZE = THICK + 2 * PAD;

const MIN_THUMB = 30;

const TRACK_ALPHA = 0.08;
const THUMB_ALPHA = 0.3;
const HOVER_ALPHA = 0.45;
const ACTIVE_ALPHA = 0.6;

export interface BarParams {
	readonly viewport: Readonly<IDimension>;
	readonly content: Readonly<IDimension>;
	readonly scroll: Readonly<IPoint>;

	/** Whether the bar of the other axis is also shown. */
	readonly reserve: boolean;

	/** Hovered or grabbed. */
	readonly expanded: boolean;

	/** The thumb is being dragged. */
	readonly active: boolean;

	readonly dark: boolean;
	readonly touch: boolean;
}

//=================================================================
/**
 * {@link ScrollBar} is a scrollbar of one axis drawn by Pixi.
 * It overlays the content and doesn't take up space in the viewport.
 *
 * Internally the calculations are done in terms of the "main" coordinate
 * (along the axis) and the "cross" coordinate (perpendicular to the axis).
 */
//=================================================================
export class ScrollBar {

	public readonly $axis: Axis;
	public readonly $graphics: SmoothGraphics = new SmoothGraphics();

	/** Start of the track along the main axis. */
	private _start: number = 0;

	/** Length of the track. */
	private _length: number = 0;

	/** Length of the viewport along the main axis. */
	private _view: number = 0;

	/** Length of the content along the main axis. */
	private _content: number = 0;

	/** Length of the viewport along the cross axis. */
	private _edge: number = 0;

	private _shown: boolean = false;

	constructor(axis: Axis, touch: boolean) {
		this.$axis = axis;
		this.$graphics.visible = false;

		// We still make it interactive even though the pointer events are
		// handled elsewhere, so that the objects underneath won't change
		// the cursor.
		this.$graphics.eventMode = touch ? "none" : "static";
		this.$graphics.cursor = "default";
	}

	/** Draw the bar, or hide it if `params` is null. */
	public $draw(params: BarParams | null): void {
		const g = this.$graphics;
		g.clear();
		this._shown = g.visible = params != null;
		if(!params) return;

		const { viewport, content, scroll, reserve, expanded, active } = params;
		const isX = this.$axis == "x";
		this._view = isX ? viewport.width : viewport.height;
		this._content = isX ? content.width : content.height;
		this._edge = isX ? viewport.height : viewport.width;
		this._start = PAD;
		const end = this._view - (reserve ? BAR_SIZE : PAD);
		this._length = end - this._start;

		let thickness = expanded || active ? THICK : THIN;
		if(params.touch) thickness = TOUCH;
		const cross = this._edge - PAD - thickness / 2;
		const color = params.dark ? WHITE : BLACK;
		const style = { width: thickness, color, cap: "round" } as const;

		if(expanded || active) {
			this._capsule(this._start, this._length, cross, thickness);
			g.stroke({ ...style, alpha: TRACK_ALPHA });
		}

		const [start, length] = this.$getThumb(isX ? scroll.x : scroll.y);
		this._capsule(start, length, cross, thickness);
		let alpha = THUMB_ALPHA;
		if(active) alpha = ACTIVE_ALPHA;
		else if(expanded) alpha = HOVER_ALPHA;
		g.stroke({ ...style, alpha });

		const [x, y, w, h] = this._toRect(
			0, this._start + this._length + PAD, this._edge - BAR_SIZE, BAR_SIZE
		);
		g.hitArea = new Rectangle(x, y, w, h);
	}

	/** Get the coordinate along the axis. */
	public $main(p: IPoint): number {
		return this.$axis == "x" ? p.x : p.y;
	}

	/** Get the start and the length of the thumb at the given scroll value. */
	public $getThumb(scroll: number): [number, number] {
		const length = Math.min(
			Math.max(MIN_THUMB, this._length * this._view / this._content),
			this._length
		);
		const max = this._content - this._view;
		const ratio = max > 0 ? Math.min(Math.max(scroll / max, 0), 1) : 0;
		return [this._start + (this._length - length) * ratio, length];
	}

	/** Get the scroll value at which the thumb starts at the given position. */
	public $getScroll(thumbStart: number): number {
		const [, length] = this.$getThumb(0);
		const free = this._length - length;
		if(free <= 0) return 0;
		return (thumbStart - this._start) / free * (this._content - this._view);
	}

	/**
	 * Hit-test the bar with a point relative to the viewport.
	 * @param scroll The current scroll value along the axis.
	 */
	public $hitTest(p: IPoint, scroll: number): BarHit | null {
		if(!this._shown) return null;
		const main = this.$main(p);
		const cross = this.$axis == "x" ? p.y : p.x;
		if(cross < this._edge - BAR_SIZE || cross > this._edge) return null;
		if(main < 0 || main > this._start + this._length + PAD) return null;
		const [start, length] = this.$getThumb(scroll);
		if(main < start) return -1;
		if(main > start + length) return 1;
		return 0;
	}

	/**
	 * Draw the center line of a capsule given in main/cross coordinates,
	 * to be stroked with round caps. SmoothGraphics handles strokes better
	 * than fills of round shapes.
	 */
	private _capsule(
		main: number, length: number, cross: number, thickness: number
	): void {
		const r = thickness / 2;
		const from = main + r, to = Math.max(main + length - r, from);
		const g = this.$graphics;
		if(this.$axis == "x") g.moveTo(from, cross).lineTo(to, cross);
		else g.moveTo(cross, from).lineTo(cross, to);
	}

	private _toRect(
		main: number, length: number, cross: number, thickness: number
	): [number, number, number, number] {
		return this.$axis == "x" ?
			[main, cross, length, thickness] :
			[cross, main, thickness, length];
	}
}
