import { nextTick, shallowRef } from "vue";

import { easeOut, progress } from "client/screen/animation";
import { display } from "client/screen/display";
import { style } from "client/services/styleService";
import { SheetHandles } from "./sheetHandles";
import { getCamera, getViewPosition } from "./sheetUtil";
import { getCenteredScroll } from "./grid/resize";

import type { Handle, VisibleHandle } from "./handles";
import type { Bounds } from "./grid/constrain";
import type { Camera } from "./grid/resize";
import type { IEditor } from "./sheetUtil";
import type { Sheet } from "./sheet";

/** The duration of the camera animation after resizing. */
const DURATION = 300;

interface Transition {
	/** The camera at the beginning. */
	readonly from: Camera;

	/** The progress after easing, between 0 and 1. */
	readonly rate: number;
}

//=================================================================
/**
 * {@link SheetResizer} manages resizing the {@link Sheet} by dragging its
 * {@link SheetHandles}.
 *
 * The scale of the sheet depends on its size, so if the sheet were resized
 * during the dragging, the coordinates of the pointer would change as a
 * result. To avoid this, only a preview is drawn during the dragging, with
 * the sheet itself (and thus the camera) unchanged. The resizing takes place
 * when the dragging ends, and the camera then moves smoothly to its new place.
 */
//=================================================================
export class SheetResizer {

	public readonly $handles: SheetHandles = new SheetHandles();

	private readonly _sheet: Sheet;
	private readonly _editor: IEditor;

	/** The range of the sheet being previewed, in the current coordinates. */
	private readonly _preview = shallowRef<Bounds | null>(null);

	private readonly _transition = shallowRef<Transition | null>(null);

	private _committing: boolean = false;

	constructor(sheet: Sheet, editor: IEditor) {
		this._sheet = sheet;
		this._editor = editor;
	}

	/** The lower-left corner of the sheet as displayed. */
	public get $origin(): IPoint {
		const preview = this._preview.value;
		return { x: preview?.left ?? 0, y: preview?.bottom ?? 0 };
	}

	/** The size of the sheet as displayed. */
	public get $size(): IDimension {
		const p = this._preview.value;
		if(p) return { width: p.right - p.left, height: p.top - p.bottom };
		const { width, height } = this._sheet.grid.toJSON();
		return { width, height };
	}

	/**
	 * Draw the resize handles.
	 * @param active Whether the sheet is the active one.
	 */
	public $drawHandles(active: boolean): void {
		const { grid, $scale: scale } = this._sheet;
		const { x, y } = this.$origin;
		const path = grid.$getBorderPath(this.$size);
		const xs = path.map(p => p.x + x), ys = path.map(p => p.y + y);
		const bounds = {
			left: Math.min(...xs), right: Math.max(...xs),
			bottom: Math.min(...ys), top: Math.max(...ys),
		};
		this.$handles.$draw(active, bounds, scale, style.hinge.color,
			h => grid.$cornerResizable || !h.x || !h.y
		);
	}

	/** Find the handle at the given point in the sheet coordinates. */
	public $hitTest(p: IPoint, touch: boolean): Handle | null {
		return this._isBusy ? null : this.$handles.$hitTest(p, touch);
	}

	/** The handles that can be dragged at the moment. Used in testing. */
	public $getDraggable(): VisibleHandle[] {
		return this._isBusy ? [] : this.$handles.$getVisible();
	}

	/**
	 * Preview the result of dragging the given handle by the given vector, and
	 * return whether the preview changed.
	 */
	public $drag(handle: Handle, v: IPoint): boolean {
		const { x, y } = this.$origin;
		const { width, height } = this.$size;
		const b = this._sheet.grid.$getResized(handle, v);
		if(
			b.left == x && b.bottom == y &&
			b.right == x + width && b.top == y + height
		) return false;
		this._preview.value = b;
		return true;
	}

	/**
	 * Resize the sheet by moving the given handle by the given vector. Unlike
	 * dragging, this can be done during the transition, which then continues
	 * from the current camera, so that the keys can be repeated.
	 */
	public $moveHandle(handle: Handle, v: IPoint): void {
		if(!this._committing && this.$drag(handle, v)) this.$commit();
	}

	/** Discard the preview. */
	public $cancel(): void {
		this._preview.value = null;
	}

	/** Resize the sheet as previewed. */
	public async $commit(): Promise<void> {
		const preview = this._preview.value;
		if(!preview) return;
		const { x, y } = this.$origin;
		const { width, height } = this.$size;
		const sheet = this._sheet;
		const old = sheet.grid.toJSON();
		if(!x && !y && width == old.width && height == old.height) {
			this.$cancel();
			return;
		}

		this._committing = true;
		try {
			await display.shield(
				() => this._resize({ x, y }, { width, height })
			);
		} finally {
			this._committing = false;
			this._animate();
		}
	}

	/** Apply the ongoing transition to the camera. */
	public $applyTransition(camera: Camera): Camera {
		const transition = this._transition.value;
		if(!transition) return camera;
		const { from, rate } = transition;
		const mix = (a: number, b: number): number => a + (b - a) * rate;
		return {
			x: mix(from.x, camera.x),
			y: mix(from.y, camera.y),
			scale: mix(from.scale, camera.scale),
		};
	}

	////////////////////////////////////////////////////////////////////////////
	// Private methods
	////////////////////////////////////////////////////////////////////////////

	/** Dragging can't start yet, as it needs the camera to stay still. */
	private get _isBusy(): boolean {
		return this._committing || this._transition.value !== null;
	}

	/**
	 * Resize the sheet. All the objects stay where they are on the screen, so
	 * their coordinates change if the origin moves.
	 */
	private async _resize(origin: IPoint, size: IDimension): Promise<void> {
		const sheet = this._sheet;
		const shift = ({ x, y, scale }: Camera): Camera =>
			({ x: x + origin.x * scale, y: y - origin.y * scale, scale });
		const camera = getCamera(sheet);
		const target = shift(camera);
		const from = shift(this.$applyTransition(camera));
		this._transition.value = { from, rate: 0 };
		this._preview.value = null;
		sheet.grid.$setDimension(size.width, size.height);
		if(origin.x || origin.y) {
			this._editor.$transform([1, 0, 0, 1, -origin.x, -origin.y]);
		}

		// Keep what is at the center of the pane if possible, regardless of
		// the ongoing transition, or it will drift as the keys repeat
		const pane = sheet.$pane;
		const base = getViewPosition(
			pane, sheet.$imageDimension.value, { x: 0, y: 0 }
		);
		const center =
			{ x: pane.x + pane.width / 2, y: pane.y + pane.height / 2 };
		const scroll =
			getCenteredScroll(center, base, target, sheet.$getScale());
		sheet.$scroll =
			display.scrollView.$scrollTo(scroll.x, scroll.y, sheet);

		const project = sheet.$project;
		// The history is flushed by the objects if they are transformed
		if(!origin.x && !origin.y) project.history.$flush();
		// Moving new vertices triggers the update only after a while
		await nextTick();
		await project.design.$batchUpdateManager.$updateComplete;
		await nextTick();
	}

	private _animate(): void {
		const from = this._transition.value?.from;
		if(!from) return;
		const start = performance.now();
		const step = (now: number): void => {
			if(this._transition.value?.from !== from) return;
			const t = progress(now, start, DURATION);
			this._transition.value =
				t < 1 ? { from, rate: easeOut(t) } : null;
			if(t < 1) requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}
}
