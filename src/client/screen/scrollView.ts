import { computed, shallowRef, watch, watchEffect } from "vue";
import { Container } from "pixi.js";

import settings from "app/services/settingService";
import ProjectService from "client/services/projectService";
import { isTouch } from "app/shared/constants";
import { isDark } from "app/misc/isDark";
import { useViewport } from "./viewport";
import { ScrollBar } from "./scrollBar";
import { easeOut, progress, useFlash } from "./animation";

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

const ORIGIN: Readonly<IPoint> = { x: 0, y: 0 };

/**
 * The global image size.
 *
 * The bars are redrawn reactively as this changes, but the scroll position is
 * clamped only in {@link ScrollView.$updateScrollbar}, because as long as the
 * label calculation logic is correct, the size of the image is not supposed to
 * have significant changes except for the case of zooming.
 */
const imageDimension = computed<IDimension>(() => {
	const sheet = ProjectService.sheet.value;
	if(!sheet) return { width: 0, height: 0 };
	return sheet.$imageDimension.value;
});

/** The scrolling position of the current sheet. */
function currentScroll(): IPoint {
	return ProjectService.sheet.value?.$scroll ?? ORIGIN;
}

interface Grab {
	axis: Axis;
	/** The offset of the pointer from the thumb start, if dragging it. */
	offset?: number;
}

interface Animation {
	/** The sheet being scrolled; the animation stops if the view switches. */
	sheet: unknown;
	from: IPoint;
	to: IPoint;
	start: number;
}

//=================================================================
/**
 * {@link ScrollView} manages the scrollable area, including the scrollbars
 * (drawn by Pixi as overlays), and the low-level operations upon scrolling.
 * The scrolling position itself is stored in the current Sheet.
 *
 * Scrolling with the wheel, the touchpad, the keyboard and the scrollbars is
 * handled here, mimicking the native behaviors. Panning by dragging the
 * workspace is handled by {@link ScrollController}.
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
	private readonly _bars: Record<Axis, ScrollBar>;

	private readonly _hover = shallowRef<Axis | null>(null);
	private readonly _grab = shallowRef<Grab | null>(null);

	/** The last known pointer position when grabbing a bar. */
	private _pointer: IPoint = ORIGIN;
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

		this._bars = {
			x: new ScrollBar("x", isTouch),
			y: new ScrollBar("y", isTouch),
		};
		this.$view.addChild(this._bars.x.$graphics, this._bars.y.$graphics);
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
			watch(currentScroll, useFlash(this.$view));
		}
	}

	public get $isScrollable(): boolean {
		const image = imageDimension.value;
		const vp = this.$viewport;
		return image.width > vp.width + TOLERANCE ||
			image.height > vp.height + TOLERANCE;
	}

	/** Register a handler for scrolling made by the user. */
	public $onScroll(handler: Action): void {
		this.addEventListener("scroll", () => handler());
	}

	/**
	 * Update the size of the viewport, and clamp the scrolling position of
	 * the current sheet accordingly.
	 */
	public $updateScrollbar(): void {
		this.$viewport.$update();
		const sheet = ProjectService.sheet.value;
		if(!sheet) return;
		const { x, y } = sheet.$scroll;
		const p = this._clamp(x, y);
		if(p.x != x || p.y != y) sheet.$scroll = p;
	}

	/**
	 * Check the given scroll coordinates, and returns the scroll coordinates
	 * after fixing. This also stops any ongoing animated scrolling.
	 */
	public $scrollTo(x: number, y: number): IPoint {
		this._stopAnimation();
		return this._clamp(x, y);
	}

	/** Handle a {@link WheelEvent} that is not for zooming. */
	public $wheel(event: WheelEvent): void {
		let dx = event.deltaX, dy = event.deltaY;

		// Some browsers don't convert the vertical wheel by themselves.
		if(event.shiftKey && !dx) [dx, dy] = [dy, 0];

		let smooth = Math.max(Math.abs(dx), Math.abs(dy)) >= SMOOTH_THRESHOLD;
		if(event.deltaMode == WheelEvent.DOM_DELTA_LINE) {
			dx *= LINE;
			dy *= LINE;
			smooth = true;
		} else if(event.deltaMode == WheelEvent.DOM_DELTA_PAGE) {
			dx *= this.$viewport.width * PAGE;
			dy *= this.$viewport.height * PAGE;
			smooth = true;
		}
		this._scrollBy(dx, dy, smooth);
	}

	/**
	 * Process the pressing of the left mouse button.
	 * Returns `true` if the event hits one of the bars and is taken care of.
	 */
	public $pointerDown(event: MouseEvent): boolean {
		if(isTouch || event.button != 0) return false;
		const p = this._getPoint(event);
		const scroll = currentScroll();
		for(const bar of [this._bars.x, this._bars.y]) {
			const hit = bar.$hitTest(p, bar.$main(scroll));
			if(hit === null) continue;

			event.preventDefault();
			this._stopAnimation();
			this._pointer = p;
			if(hit == 0) {
				const [start] = bar.$getThumb(bar.$main(scroll));
				const offset = bar.$main(p) - start;
				this._grab.value = { axis: bar.$axis, offset };
			} else {
				this._grab.value = { axis: bar.$axis };
				this._page(bar, hit);
				this._repeatTimer = setTimeout(
					() => this._repeatPage(bar, hit), REPEAT_DELAY
				);
			}
			this.dispatchEvent(new Event("grab"));
			return true;
		}
		return false;
	}

	////////////////////////////////////////////////////////////////////////////
	// Private methods
	////////////////////////////////////////////////////////////////////////////

	private _clamp(x: number, y: number): IPoint {
		const image = imageDimension.value;
		const vp = this.$viewport;
		const w = Math.max(image.width - vp.width, 0);
		const h = Math.max(image.height - vp.height, 0);
		return {
			x: Math.min(Math.max(x, 0), w),
			y: Math.min(Math.max(y, 0), h),
		};
	}

	/** Apply a scrolling made by the user. */
	private _apply(p: IPoint): void {
		const sheet = ProjectService.sheet.value;
		if(!sheet) return;
		const { x, y } = this._clamp(p.x, p.y);
		if(x == sheet.$scroll.x && y == sheet.$scroll.y) return;
		sheet.$scroll = { x, y };
		this.dispatchEvent(new Event("scroll"));
	}

	private _scrollBy(dx: number, dy: number, smooth: boolean): void {
		const sheet = ProjectService.sheet.value;
		if(!sheet) return;

		// Consecutive scrolling accumulates on the target of the animation.
		const base = this._animation?.to ?? sheet.$scroll;
		const to = this._clamp(base.x + dx, base.y + dy);
		if(!smooth) {
			this._stopAnimation();
			this._apply(to);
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
		if(!animation || animation.sheet !== ProjectService.sheet.value) {
			this._animation = undefined;
			return;
		}
		const { from, to, start } = animation;
		const t = progress(now, start, SMOOTH_DURATION);
		const e = easeOut(t);
		this._apply({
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

	private _getPoint(event: MouseEvent): IPoint {
		const rect = this._el.getBoundingClientRect();
		return { x: event.clientX - rect.left, y: event.clientY - rect.top };
	}

	private _hitAxis(p: IPoint): Axis | null {
		const scroll = currentScroll();
		for(const bar of [this._bars.x, this._bars.y]) {
			if(bar.$hitTest(p, bar.$main(scroll)) !== null) return bar.$axis;
		}
		return null;
	}

	private _pointerMove(event: MouseEvent): void {
		if(isTouch) return;
		const p = this._getPoint(event);
		const grab = this._grab.value;
		if(!grab) {
			const inside = this._el.contains(event.target as Node);
			this._hover.value = inside ? this._hitAxis(p) : null;
			return;
		}

		this._pointer = p;
		if(grab.offset === undefined) return;
		const bar = this._bars[grab.axis];
		const value = bar.$getScroll(bar.$main(p) - grab.offset);
		const scroll = currentScroll();
		this._apply(grab.axis == "x" ?
			{ x: value, y: scroll.y } : { x: scroll.x, y: value });
	}

	private _release(): void {
		clearTimeout(this._repeatTimer);
		this._repeatTimer = undefined;
		if(!this._grab.value) return;
		this._grab.value = null;
		this._hover.value = this._hitAxis(this._pointer);
		this.dispatchEvent(new Event("release"));
	}

	/** Scroll by a page in the given direction. */
	private _page(bar: ScrollBar, dir: number): void {
		const vp = this.$viewport;
		if(bar.$axis == "x") this._scrollBy(dir * vp.width * PAGE, 0, true);
		else this._scrollBy(0, dir * vp.height * PAGE, true);
	}

	/** Keep paging until the thumb reaches the pointer. */
	private _repeatPage(bar: ScrollBar, dir: BarHit): void {
		const target = this._animation?.to ?? currentScroll();
		const [start, length] = bar.$getThumb(bar.$main(target));
		const pointer = bar.$main(this._pointer);
		if(dir < 0 ? pointer >= start : pointer <= start + length) return;
		this._page(bar, dir);
		this._repeatTimer = setTimeout(
			() => this._repeatPage(bar, dir), REPEAT_INTERVAL
		);
	}

	private _keyDown(event: KeyboardEvent): void {
		if(
			event.defaultPrevented || !this._keyboardTarget ||
			document.activeElement != document.body ||
			event.altKey || event.ctrlKey || event.metaKey
		) return;

		const vp = this.$viewport;
		let dx = 0, dy = 0;
		switch(event.key) {
			case "ArrowUp": dy = -LINE; break;
			case "ArrowDown": dy = LINE; break;
			case "ArrowLeft": dx = -LINE; break;
			case "ArrowRight": dx = LINE; break;
			case "PageUp": dy = -vp.height * PAGE; break;
			case "PageDown": dy = vp.height * PAGE; break;
			case "Home": dy = -Infinity; break;
			case "End": dy = Infinity; break;
			default: return;
		}
		event.preventDefault();
		this._scrollBy(dx, dy, true);
	}

	private _draw(): void {
		const sheet = ProjectService.sheet.value;
		const vp = this.$viewport;
		const viewport: IDimension = { width: vp.width, height: vp.height };
		const content = imageDimension.value;
		const scroll = sheet ? sheet.$scroll : ORIGIN;
		const shown: Record<Axis, boolean> = {
			x: sheet != null && content.width > viewport.width + TOLERANCE,
			y: sheet != null && content.height > viewport.height + TOLERANCE,
		};
		const hover = this._hover.value;
		const grab = this._grab.value;
		const dark = isDark.value;

		for(const axis of ["x", "y"] as const) {
			this._bars[axis].$draw(shown[axis] ? {
				viewport, content, scroll, dark,
				reserve: shown[axis == "x" ? "y" : "x"],
				expanded: hover == axis || grab?.axis == axis,
				active: grab?.axis == axis && grab.offset !== undefined,
				touch: isTouch,
			} : null);
		}
	}
}
