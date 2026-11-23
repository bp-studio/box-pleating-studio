import { shallowRef, watch, watchEffect } from "vue";
import { Container } from "pixi.js";

import settings from "app/services/settingService";
import ProjectService from "client/services/projectService";
import { isTouch } from "app/shared/constants";
import { isDark } from "app/misc/isDark";
import { useViewport } from "./viewport";
import { ScrollBar } from "./scrollBar";
import { easeOut, progress, useFlash } from "./animation";

import type { Sheet } from "client/project/components/sheet";
import type { DesignMode } from "shared/json";
import type { Axis, BarHit } from "./scrollBar";
import type { Viewport } from "./viewport";
import type { ScrollController } from "client/controllers/scrollController";

/** Tolerance of floating errors when deciding whether to show a bar. */
const TOLERANCE = 2;

/** Scroll amount of a line, for arrow keys and line-based wheel events. */
const LINE = 40;

/** The fraction of the viewport to scroll by a page, same as Chromium. */
const PAGE = 0.875;

/** Duration of animated scrolling. */
const SMOOTH_DURATION = 150;

/**
 * Wheel events with pixel deltas at least this large are considered to be
 * from a notched mouse wheel and are animated. Touchpads produce smaller
 * deltas at a high rate, which should be applied immediately.
 */
const SMOOTH_THRESHOLD = 50;

/** Delay before repeating paging when holding on the track. */
const REPEAT_DELAY = 300;
const REPEAT_INTERVAL = 50;

const MODES: readonly DesignMode[] = ["tree", "layout"];

/** The sheets currently shown. */
function visibleSheets(): Sheet[] {
	return ProjectService.project.value?.design.$visibleSheets ?? [];
}

function shownBars(sheet: Sheet): Record<Axis, boolean> {
	const content = sheet.$imageDimension.value;
	const pane = sheet.$pane;
	return {
		x: content.width > pane.width + TOLERANCE,
		y: content.height > pane.height + TOLERANCE,
	};
}

function clamp(sheet: Sheet, x: number, y: number): IPoint {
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
function local(sheet: Sheet, p: IPoint): IPoint {
	const pane = sheet.$pane;
	return { x: p.x - pane.x, y: p.y - pane.y };
}

/** The scrollbars of a pane. */
interface Slot {
	container: Container;
	bars: Record<Axis, ScrollBar>;
}

/** A bar of a pane. */
interface Target {
	sheet: Sheet;
	axis: Axis;
}

interface Grab extends Target {
	/** The offset of the pointer from the thumb start, if dragging it. */
	offset?: number;
}

interface Animation {
	/** The sheet being scrolled; the animation stops if it is hidden. */
	sheet: Sheet;
	from: IPoint;
	to: IPoint;
	start: number;
}

//=================================================================
/**
 * {@link ScrollView} manages the scrollable areas, including the scrollbars
 * (drawn by Pixi as overlays), and the low-level operations upon scrolling.
 * The scrolling positions are stored in the sheets.
 *
 * Each visible sheet is shown in its own pane (see {@link Sheet.$pane}), with
 * its own scrollbars. Scrolling with the wheel, the touchpad and the
 * scrollbars applies to the pane under the pointer, while the keyboard
 * scrolls the active sheet. These mimic the native behaviors. Panning by
 * dragging the workspace is handled by {@link ScrollController}.
 *
 * Events:
 * - `scroll`: the user scrolls by the means handled here.
 * - `grab` and `release`: the user starts and stops interacting with a bar.
 */
//=================================================================

export class ScrollView extends EventTarget {

	public readonly $viewport: Viewport;
	public readonly $img: HTMLImageElement;

	/** The container of the scrollbars, to be placed on top of everything. */
	public readonly $view: Container = new Container();

	private readonly _el: HTMLElement;
	private readonly _slots: Record<DesignMode, Slot>;
	/** The divider between the panes, as a DOM element styled by CSS. */
	private readonly _divider: HTMLElement;

	private readonly _hover = shallowRef<Target | null>(null);
	private readonly _grab = shallowRef<Grab | null>(null);

	/** The last known pointer position (relative to the canvas). */
	private _pointer: IPoint = { x: 0, y: 0 };
	private _repeatTimer: number | undefined;

	private _animation: Animation | undefined;
	private _frame: number = 0;

	/**
	 * Whether the last pointer down happened inside the workspace,
	 * which makes the keyboard scroll the workspace.
	 */
	private _keyboardTarget: boolean = false;

	constructor(el: HTMLElement) {
		super();
		this._el = el;
		this.$viewport = useViewport(el);

		// Image for rasterizer
		const holder = document.createElement("div");
		el.appendChild(holder);
		holder.style.zIndex = "-10"; // Fix issue in iPhone 6
		this.$img = document.createElement("img");
		this.$img.alt = ""; // To silence LightHouse warnings
		holder.appendChild(this.$img);

		const createSlot = (): Slot => {
			const container = new Container();
			const bars = {
				x: new ScrollBar("x", isTouch),
				y: new ScrollBar("y", isTouch),
			};
			container.addChild(bars.x.$graphics, bars.y.$graphics);
			this.$view.addChild(container);
			return { container, bars };
		};
		this._slots = { tree: createSlot(), layout: createSlot() };
		this._divider = document.createElement("div");
		this._divider.className = "pane-divider";
		el.appendChild(this._divider);
		watchEffect(() => this._draw());

		document.addEventListener("mousemove", e => this._pointerMove(e));
		document.addEventListener("mouseup", () => this._release());
		el.addEventListener("mouseleave", () => this._hover.value = null);
		window.addEventListener("blur", () => this._release());

		const setTarget = (e: Event): void => {
			this._keyboardTarget = el.contains(e.target as Node);
		};
		document.addEventListener("mousedown", setTarget, { capture: true });
		document.addEventListener("touchstart", setTarget, { capture: true, passive: true });

		// Use the bubbling phase of the window,
		// so that handlers on the document and the body go first.
		window.addEventListener("keydown", e => this._keyDown(e));

		// Scroll area size change
		window.addEventListener("resize", () => this.$updateScrollbar());
		watch(() => settings.showStatus, () => this.$updateScrollbar());

		if(isTouch) {
			// On touch devices, the bars only indicate the position while
			// scrolling, as the native ones do.
			this.$view.alpha = 0;
			watch(() => visibleSheets().map(s => s.$scroll), useFlash(this.$view));
		}
	}

	/** Whether the active sheet is scrollable. */
	public get $isScrollable(): boolean {
		const sheet = ProjectService.sheet.value;
		if(!sheet) return false;
		const shown = shownBars(sheet);
		return shown.x || shown.y;
	}

	/** Register a handler for scrolling made by the user. */
	public $onScroll(handler: Action): void {
		this.addEventListener("scroll", () => handler());
	}

	/**
	 * Update the size of the viewport, and clamp the scrolling positions of
	 * the visible sheets accordingly.
	 */
	public $updateScrollbar(): void {
		this.$viewport.$update();
		for(const sheet of visibleSheets()) {
			const { x, y } = sheet.$scroll;
			const p = clamp(sheet, x, y);
			if(p.x != x || p.y != y) sheet.$scroll = p;
		}
	}

	/**
	 * Check the given scroll coordinates of the sheet (the active one by
	 * default), and returns the scroll coordinates after fixing. This also
	 * stops any ongoing animated scrolling.
	 */
	public $scrollTo(x: number, y: number, sheet?: Sheet): IPoint {
		this._stopAnimation();
		sheet ??= ProjectService.sheet.value;
		if(!sheet) return { x, y };
		return clamp(sheet, x, y);
	}

	/** Handle a {@link WheelEvent} that is not for zooming. */
	public $wheel(event: WheelEvent, sheet: Sheet): void {
		let dx = event.deltaX, dy = event.deltaY;

		// Some browsers don't convert the vertical wheel by themselves.
		if(event.shiftKey && !dx) [dx, dy] = [dy, 0];

		let smooth = Math.max(Math.abs(dx), Math.abs(dy)) >= SMOOTH_THRESHOLD;
		if(event.deltaMode == WheelEvent.DOM_DELTA_LINE) {
			dx *= LINE;
			dy *= LINE;
			smooth = true;
		} else if(event.deltaMode == WheelEvent.DOM_DELTA_PAGE) {
			dx *= sheet.$pane.width * PAGE;
			dy *= sheet.$pane.height * PAGE;
			smooth = true;
		}
		this._scrollBy(sheet, dx, dy, smooth);
	}

	/**
	 * Process the pressing of the left mouse button.
	 * Returns `true` if the event hits one of the bars and is taken care of.
	 */
	public $pointerDown(event: MouseEvent): boolean {
		if(isTouch || event.button != 0) return false;
		const p = this._getPoint(event);
		const target = this._hitTest(p);
		if(!target) return false;

		const { sheet, axis, hit } = target;
		const bar = this._slots[sheet.$tag].bars[axis];
		event.preventDefault();
		this._stopAnimation();
		this._pointer = p;
		if(hit == 0) {
			const [start] = bar.$getThumb(bar.$main(sheet.$scroll));
			const offset = bar.$main(local(sheet, p)) - start;
			this._grab.value = { sheet, axis, offset };
		} else {
			this._grab.value = { sheet, axis };
			this._page(sheet, axis, hit);
			this._repeatTimer = setTimeout(
				() => this._repeatPage(sheet, axis, hit), REPEAT_DELAY
			);
		}
		this.dispatchEvent(new Event("grab"));
		return true;
	}

	////////////////////////////////////////////////////////////////////////////
	// Private methods
	////////////////////////////////////////////////////////////////////////////

	/** Apply a scrolling made by the user. */
	private _apply(sheet: Sheet, p: IPoint): void {
		const { x, y } = clamp(sheet, p.x, p.y);
		if(x == sheet.$scroll.x && y == sheet.$scroll.y) return;
		sheet.$scroll = { x, y };
		this.dispatchEvent(new Event("scroll"));
	}

	private _scrollBy(
		sheet: Sheet, dx: number, dy: number, smooth: boolean
	): void {
		// Consecutive scrolling accumulates on the target of the animation.
		const animation = this._animation;
		const base = animation?.sheet == sheet ? animation.to : sheet.$scroll;
		const to = clamp(sheet, base.x + dx, base.y + dy);
		if(!smooth) {
			this._stopAnimation();
			this._apply(sheet, to);
			return;
		}
		this._animation = {
			sheet, from: sheet.$scroll, to, start: performance.now(),
		};
		if(!this._frame) this._frame = requestAnimationFrame(this._step);
	}

	private readonly _step = (now: number): void => {
		this._frame = 0;
		const animation = this._animation;
		if(!animation || !visibleSheets().includes(animation.sheet)) {
			this._animation = undefined;
			return;
		}
		const { sheet, from, to, start } = animation;
		const t = progress(now, start, SMOOTH_DURATION);
		const e = easeOut(t);
		this._apply(sheet, {
			x: from.x + (to.x - from.x) * e,
			y: from.y + (to.y - from.y) * e,
		});
		if(t < 1) this._frame = requestAnimationFrame(this._step);
		else this._animation = undefined;
	};

	private _stopAnimation(): void {
		this._animation = undefined;
		if(this._frame) cancelAnimationFrame(this._frame);
		this._frame = 0;
	}

	/** The point of the event relative to the canvas. */
	private _getPoint(event: MouseEvent): IPoint {
		const rect = this._el.getBoundingClientRect();
		return { x: event.clientX - rect.left, y: event.clientY - rect.top };
	}

	private _hitTest(p: IPoint): (Target & { hit: BarHit }) | null {
		for(const sheet of visibleSheets()) {
			if(!sheet.$paneContains(p)) continue;
			const q = local(sheet, p);
			const { bars } = this._slots[sheet.$tag];
			for(const axis of ["x", "y"] as const) {
				const bar = bars[axis];
				const hit = bar.$hitTest(q, bar.$main(sheet.$scroll));
				if(hit !== null) return { sheet, axis, hit };
			}
		}
		return null;
	}

	private _pointerMove(event: MouseEvent): void {
		if(isTouch) return;
		const p = this._getPoint(event);
		const grab = this._grab.value;
		if(!grab) {
			const inside = this._el.contains(event.target as Node);
			this._hover.value = inside ? this._hitTest(p) : null;
			return;
		}

		this._pointer = p;
		if(grab.offset === undefined) return;
		const { sheet, axis, offset } = grab;
		const bar = this._slots[sheet.$tag].bars[axis];
		const value = bar.$getScroll(bar.$main(local(sheet, p)) - offset);
		const scroll = sheet.$scroll;
		this._apply(sheet, axis == "x" ?
			{ x: value, y: scroll.y } : { x: scroll.x, y: value });
	}

	private _release(): void {
		clearTimeout(this._repeatTimer);
		this._repeatTimer = undefined;
		if(!this._grab.value) return;
		this._grab.value = null;
		this._hover.value = this._hitTest(this._pointer);
		this.dispatchEvent(new Event("release"));
	}

	/** Scroll by a page in the given direction. */
	private _page(sheet: Sheet, axis: Axis, dir: number): void {
		const pane = sheet.$pane;
		if(axis == "x") this._scrollBy(sheet, dir * pane.width * PAGE, 0, true);
		else this._scrollBy(sheet, 0, dir * pane.height * PAGE, true);
	}

	/** Keep paging until the thumb reaches the pointer. */
	private _repeatPage(sheet: Sheet, axis: Axis, dir: BarHit): void {
		const bar = this._slots[sheet.$tag].bars[axis];
		const animation = this._animation;
		const target = animation?.sheet == sheet ? animation.to : sheet.$scroll;
		const [start, length] = bar.$getThumb(bar.$main(target));
		const pointer = bar.$main(local(sheet, this._pointer));
		if(dir < 0 ? pointer >= start : pointer <= start + length) return;
		this._page(sheet, axis, dir);
		this._repeatTimer = setTimeout(
			() => this._repeatPage(sheet, axis, dir), REPEAT_INTERVAL
		);
	}

	private _keyDown(event: KeyboardEvent): void {
		const sheet = ProjectService.sheet.value;
		if(
			!sheet || event.defaultPrevented || !this._keyboardTarget ||
			document.activeElement != document.body ||
			event.altKey || event.ctrlKey || event.metaKey
		) return;

		const pane = sheet.$pane;
		let dx = 0, dy = 0;
		switch(event.key) {
			case "ArrowUp": dy = -LINE; break;
			case "ArrowDown": dy = LINE; break;
			case "ArrowLeft": dx = -LINE; break;
			case "ArrowRight": dx = LINE; break;
			case "PageUp": dy = -pane.height * PAGE; break;
			case "PageDown": dy = pane.height * PAGE; break;
			case "Home": dy = -Infinity; break;
			case "End": dy = Infinity; break;
			default: return;
		}
		event.preventDefault();
		this._scrollBy(sheet, dx, dy, true);
	}

	private _draw(): void {
		const sheets = visibleSheets();
		const hover = this._hover.value;
		const grab = this._grab.value;
		const dark = isDark.value;

		for(const mode of MODES) {
			const { container, bars } = this._slots[mode];
			const sheet = sheets.find(s => s.$tag == mode);
			const shown = sheet ? shownBars(sheet) : { x: false, y: false };
			if(sheet) container.position.set(sheet.$pane.x, sheet.$pane.y);
			for(const axis of ["x", "y"] as const) {
				const on = (t: Target | null): boolean =>
					t?.sheet == sheet && t?.axis == axis;
				bars[axis].$draw(sheet && shown[axis] ? {
					viewport: sheet.$pane,
					content: sheet.$imageDimension.value,
					scroll: sheet.$scroll,
					dark,
					reserve: shown[axis == "x" ? "y" : "x"],
					expanded: on(hover) || on(grab),
					active: on(grab) && grab!.offset !== undefined,
					touch: isTouch,
				} : null);
			}
		}

		// The divider fills the gap between the panes
		const style = this._divider.style;
		style.display = sheets.length > 1 ? "block" : "none";
		if(sheets.length > 1) {
			const left = sheets[0].$pane, right = sheets[1].$pane;
			const x = left.x + left.width;
			style.left = x + "px";
			style.width = right.x - x + "px";
		}
	}
}
