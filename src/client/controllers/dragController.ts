import { computed, shallowRef } from "vue";

import { SelectionController } from "./selectionController";
import { $getEventCenter, $isTouch, $round } from "./share";
import { CursorController } from "./cursorController";
import ProjectService from "client/services/projectService";
import { display } from "client/screen/display";
import { isTypedArray } from "shared/utils/array";
import { Device } from "client/project/components/layout/device";
import { MoveCommand } from "client/project/changes/commands/moveCommand";
import Analytics from "app/services/analyticsService";
import { Flap } from "client/project/components/layout/flap";
import {
	countTipsOutside, resizeFlap
} from "client/project/components/grid/constrain";

import type { MTEvent } from "./share";
import type { Draggable } from "client/base/draggable";
import type { Ref, ShallowRef } from "vue";
import type { Handle } from "client/project/components/layout/flapHandles";
import type {
	FlapGeometry, ResizeLimits
} from "client/project/components/grid/constrain";

interface Resizing {
	readonly flap: Flap;
	readonly handle: Handle;
	readonly start: FlapGeometry;
	readonly limits: ResizeLimits;

	/** The pointer location when the dragging started, in sheet coordinates. */
	readonly down: IPoint;

	/** The last applied geometry. */
	last: FlapGeometry;
}

export interface IDragController {
	readonly isDragging: ShallowRef<boolean>;
	readonly resizingFlap: Readonly<Ref<Flap | null>>;
	dragByKey(key: string): string | null;
}

//=================================================================
/**
 * {@link DragController} manages the dragging behavior of {@link Draggable}s.
 */
//=================================================================

export namespace DragController {

	let dragged: boolean = false;

	/** The resizing in progress, if any. */
	let resizing: Resizing | null = null;

	/** This is reactive as the displaying of DPad depends on it. */
	export const isDragging = shallowRef(false);

	const draggedFlap = shallowRef<Flap | null>(null);

	/**
	 * The flap being resized, either by dragging or by the arrow keys with a
	 * focused handle. The status bar shows its dimensions.
	 */
	export const resizingFlap = computed(
		() => draggedFlap.value ?? getFocused()?.flap ?? null
	);

	/**
	 * Drag by keyboard.
	 * @returns What is moved, such as "flap" or "handle" (for resizing), or
	 * `null` if nothing is moved. Used in analytics.
	 */
	export function dragByKey(key: string): string | null {
		let v: IPoint;
		key = key.toLowerCase().replace(/^arrow/, "");
		switch(key) {
			case "up": v = { x: 0, y: 1 }; break;
			case "down": v = { x: 0, y: -1 }; break;
			case "left": v = { x: -1, y: 0 }; break;
			case "right": v = { x: 1, y: 0 }; break;
			default: return null;
		}

		const focused = getFocused();
		if(focused) {
			resizeByKey(focused.flap, focused.handle, v);
			return "handle";
		}

		const selections = SelectionController.draggables.value;

		// For devices, the vector needs to be doubled.
		if(isTypedArray(selections, Device)) v = { x: 2 * v.x, y: 2 * v.y };

		for(const d of selections) v = d.$constrainBy(v);
		for(const d of selections) d.$moveBy(v);

		return selections.length ? selections[0].type.toLowerCase() : null;
	}

	/** Initialize dragging on clicking. */
	export function $init(event: MTEvent): void {
		const selections = SelectionController.draggables.value;
		if(selections.length) {
			const pt = getCoordinate(event);
			CursorController.$tryUpdate(pt);
			for(const o of selections) o.$dragStart(CursorController.$offset);
			isDragging.value = true;
			MoveCommand.$onDragStart();
			display.$setInteractive(false, selections[0].$selectedCursor);
		}
	}

	/**
	 * Initialize resizing if the event hits a resize handle of a selected
	 * {@link Flap}, and return whether it does.
	 */
	export function $tryInitResize(event: MTEvent): boolean {
		const sheet = ProjectService.sheet.value;
		if(!sheet) return false;
		const pt = getLocal(event);
		const touch = $isTouch(event);
		const focused = getFocused();
		for(const c of SelectionController.selections) {
			if(!Flap.$isFlap(c) || c.$sheet !== sheet) continue;
			const handle = c.$handles.$hitTest(pt, touch);
			if(!handle) continue;
			const start = getGeometry(c);
			resizing = {
				flap: c,
				handle,
				start,
				limits: getLimits(c),
				down: pt,
				last: start,
			};
			c.$handles.$setActive(handle);

			// Touching a handle gives it the focus.
			if(focused?.flap !== c) focused?.flap.$handles.$setFocused(null);
			c.$handles.$setFocused(touch ? handle : null);

			draggedFlap.value = c;
			isDragging.value = true;
			MoveCommand.$onDragStart();
			display.$setInteractive(false, handle.cursor);
			return true;
		}
		focused?.flap.$handles.$setFocused(null);
		return false;
	}

	/** The handle that has the focus, if any. */
	function getFocused(): { flap: Flap, handle: Handle } | null {
		const selections = SelectionController.selections;
		if(selections.length != 1) return null;
		const flap = selections[0];
		if(!Flap.$isFlap(flap)) return null;
		const handle = flap.$handles.$focused.value;
		return handle ? { flap, handle } : null;
	}

	/**
	 * Move the given handle by one unit with an arrow key. The diagonal
	 * handles move along the diagonal for all the arrow keys, towards the side
	 * of the key.
	 */
	function resizeByKey(flap: Flap, handle: Handle, key: IPoint): void {
		let v = key;
		if(handle.x && handle.y) {
			const k = key.x * handle.x + key.y * handle.y;
			v = { x: k * handle.x, y: k * handle.y };
		}
		const start = getGeometry(flap);
		const g = resizeFlap(start, handle, v, getLimits(flap),
			s => isValid(flap, s)
		);
		if(!sameGeometry(g, start)) flap.$resize(g);
	}

	function getGeometry(flap: Flap): FlapGeometry {
		const { width, height, radius } = flap;
		return { ...flap.$location, width, height, radius };
	}

	/** Same as the limits of the fields in the panel. */
	function getLimits(flap: Flap): ResizeLimits {
		const grid = flap.$sheet.grid;
		return {
			radius: Math.min(flap.$edge.maxLength, grid.diameter),
			size: grid.diameter,
		};
	}

	/** At most one tip may go beyond the range of the sheet. */
	function isValid(flap: Flap, g: FlapGeometry): boolean {
		const grid = flap.$sheet.grid;
		const contains = (p: IPoint): boolean => grid.$contains(p);
		return countTipsOutside(g, g.width, g.height, contains) <= 1;
	}

	/**
	 * Handles the dragging and returns whether the dragging actually happened.
	 *
	 * Since the dragging behavior is discrete, we always have to compare with
	 * the initial cursor location instead of comparing with the last cursor
	 * position.
	 */
	export function $process(event: MTEvent): boolean {
		if(resizing) return processResize(event, resizing);

		// Check if the mouse location changed.
		let pt = getCoordinate(event);
		if(!CursorController.$tryUpdate(pt)) return false;
		startDragging(event, "move");

		// Ask for those Draggables to check and fix the location
		const selections = SelectionController.draggables.value;
		for(const o of selections) pt = o.$constrainTo(pt);

		// After fixing, perform the dragging for real
		for(const o of selections) o.$moveTo(pt);

		// Notifies the Project that we're dragging.
		ProjectService.project.value!.$isDragging = true;

		return true;
	}

	function processResize(event: MTEvent, r: Resizing): boolean {
		const { flap, handle, start, down, last } = r;
		const pt = getLocal(event);
		const v = { x: pt.x - down.x, y: pt.y - down.y };
		const g = resizeFlap(start, handle, v, r.limits,
			s => isValid(flap, s)
		);
		if(sameGeometry(g, last)) return false;
		startDragging(event, "resize");
		r.last = g;
		ProjectService.project.value!.$isDragging = true;
		flap.$resize(g);
		return true;
	}

	function startDragging(event: MTEvent, task: string): void {
		if(!dragged) {
			Analytics.input(task, $isTouch(event) ? "touch" : "mouse");
			Analytics.dragStart();
		}
		dragged = true;
	}

	function sameGeometry(a: FlapGeometry, b: FlapGeometry): boolean {
		return a.x == b.x && a.y == b.y && a.width == b.width &&
			a.height == b.height && a.radius == b.radius;
	}

	/** Return the location of a {@link PointerEvent} relative to the sheet. */
	function getLocal(event: MTEvent): IPoint {
		const pt = $getEventCenter(event);
		const { x, y } = ProjectService.sheet.value!.$view.toLocal(pt);
		return { x, y };
	}

	/**
	 * Return the coordinate of a {@link PointerEvent} relative to the sheet,
	 * in rounded integers.
	 */
	function getCoordinate(event: MTEvent): IPoint {
		return $round(getLocal(event));
	}

	/** End dragging, and return if we were indeed dragging. */
	export function $dragEnd(): boolean {
		const wasDragging = dragged;
		isDragging.value = false;
		dragged = false;
		if(resizing) {
			resizing.flap.$handles.$setActive(null);
			resizing = null;
			draggedFlap.value = null;
		}
		Analytics.dragEnd();

		const project = ProjectService.project.value;
		if(wasDragging && project) {
			const draggable = SelectionController.draggables.value[0];
			const draggingDevice = draggable && draggable.type === "Device";
			const manager = project.design.$batchUpdateManager;
			project.$dragFinalized = manager.$updateComplete.then(() => {
				project.$isDragging = false;
				if(manager.$takeDraggedFlaps()) project.$core.layout.dragEnd();
				if(draggingDevice) project.design.layout.$endDeviceDrag();
			});
		}
		display.$setInteractive(true, "default");
		return wasDragging;
	}
}
